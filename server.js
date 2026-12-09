// API: 1) /api/analizar  sube plantilla + datos y devuelve variables, columnas y mapeo sugerido
//      2) /api/generar   recibe el mapeo y devuelve un ZIP con todos los documentos
// Los archivos se guardan en memoria/temporal solo mientras dura la sesión (1 h).
import express from "express";
import multer from "multer";
import archiver from "archiver";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { existsSync } from "node:fs";
import {
  tipoPlantilla, variablesDePlantilla, leerDatos, autoMapear,
  libreOfficeDisponible, procesosLibreOffice, agruparFilas, contarUnicos,
} from "./src/engine.js";
import { leerGoogleSheet, emailCuentaServicio } from "./src/sheets.js";
import { opcionesQR } from "./src/qr.js";
import { fechaDe, marcasDeFecha, marcasDe, NOMBRES_MARCAS } from "./src/texto.js";
import { parsearSeleccion } from "./src/seleccion.js";
import { ErrorUsuario } from "./src/errores.js";
import { revisarLote } from "./src/revision.js";
import { ejecutarLote, armarZip, LoteCancelado, pasosTotales } from "./src/lote.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });
const MAX_FILAS = 2000;

const sesiones = new Map(); // id -> { plantilla, tipo, datos, expira }
setInterval(() => {
  const ahora = Date.now();
  for (const [id, s] of sesiones) if (s.expira < ahora) sesiones.delete(id);
}, 60_000).unref();

app.use(express.json({ limit: "2mb" }));
// Producción: sirve el frontend compilado (pnpm build -> web/dist). En desarrollo se usa Vite (pnpm dev).
const DIST = join(__dirname, "web", "dist");
app.use(express.static(DIST));

// multer entrega los nombres en latin1; los pasamos a UTF-8 (tildes, ñ)
const nombreReal = (f) => Buffer.from(f.originalname, "latin1").toString("utf8");

app.get("/api/estado", async (_req, res) => {
  res.json({ pdf: await libreOfficeDisponible(), cuentaServicio: emailCuentaServicio(), procesosPdf: procesosLibreOffice() });
});

app.post("/api/analizar", upload.fields([{ name: "plantilla", maxCount: 1 }, { name: "datos", maxCount: 1 }]),
  async (req, res) => {
    try {
      const fp = req.files?.plantilla?.[0];
      const fd = req.files?.datos?.[0];
      const enlace = (req.body.sheetUrl || "").trim();
      if (!fp || (!fd && !enlace))
        return res.status(400).json({ error: "Faltan la plantilla o la fuente de datos (archivo o enlace de Google Sheets)" });

      const tipo = tipoPlantilla(nombreReal(fp));
      const { variables, bucles, enBucle, formatos } = await variablesDePlantilla(fp.buffer, tipo);
      if (!variables.length)
        return res.status(400).json({ error: "No encontré variables. Escribe los campos así: [[nombre]]" });

      const datos = enlace
        ? await leerGoogleSheet(enlace)
        : await leerDatos(fd.buffer, nombreReal(fd), req.body.hoja);
      if (!datos.filas.length) return res.status(400).json({ error: "Los datos no tienen filas" });
      if (datos.filas.length > MAX_FILAS)
        return res.status(400).json({ error: `Máximo ${MAX_FILAS} filas por lote` });

      const id = randomUUID();
      sesiones.set(id, { plantilla: fp.buffer, tipo, datos, bucles, enBucle, formatos, expira: Date.now() + 3600_000 });
      res.json({
        id, tipo, variables, bucles, enBucle,
        unicos: contarUnicos(datos.filas, datos.columnas),
        columnas: datos.columnas, hojas: datos.hojas, hoja: datos.hoja,
        total: datos.filas.length,
                muestra: datos.filas.slice(0, 3),
        mapa: autoMapear(variables, datos.columnas),
      });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

function sesionDe(id) {
  const s = sesiones.get(id);
  if (!s) throw new ErrorUsuario("La sesión expiró, vuelve a subir los archivos", 404);
  return s;
}

/** Sin agrupar: 1 fila = 1 documento. Agrupando: 1 grupo de filas = 1 documento. */
function gruposDe(s, agruparPor) {
  if (s.bucles.length && !agruparPor)
    throw new ErrorUsuario(`Tu plantilla tiene listas (${s.bucles.map((b) => "[[#" + b + "]]").join(", ")}). Elige la columna por la que se agrupan las filas.`);
  if (agruparPor && s.tipo === "xlsx")
    throw new ErrorUsuario("Agrupar filas (listas) solo funciona con plantillas Word por ahora");
  if (agruparPor && !s.datos.columnas.includes(agruparPor))
    throw new ErrorUsuario("La columna de agrupación no existe");
  if (!agruparPor) return s.datos.filas.map((f) => [f]);
  const g = agruparFilas(s.datos.filas, agruparPor);
  if (g.vacias) throw new ErrorUsuario(`Hay ${g.vacias} fila(s) sin valor en «${agruparPor}». Complétalas o quítalas.`);
  return g.grupos;
}

/** Columnas que describen al documento (no las que cambian por cada fila de una lista) */
function columnasQR(s, mapa) {
  const cols = Object.entries(mapa)
    .filter(([variable, col]) => col && !s.enBucle.includes(variable))
    .map(([, col]) => col);
  return [...new Set(cols)];
}

/** Parámetros comunes para ejecutar un lote (el mismo camino para trabajos, descarga directa y vista previa). */
/** parsearSeleccion lanza Error simple (módulo puro); aquí pasa a ser un error para el usuario (400) */
function filtroSeleccion(texto, total) {
  try { return parsearSeleccion(texto, total); } catch (e) { throw new ErrorUsuario(e.message); }
}

function paramsLote(s, body, formato) {
  const { patron = "", agruparPor = "" } = body;
  const mapa = body.mapa ?? {};
  const qr = qrDe(body, formato);
  const fijos = fijosDe(s, body.fijos, mapa);
  let grupos = gruposDe(s, agruparPor);
  let numeros = grupos.map((_, i) => i + 1); // número de documento de cada grupo (en el lote completo)
  const filaDe = ((nums) => (f) => nums.get(f))(new Map(s.datos.filas.map((f, i) => [f, s.datos.numeros[i]])));
  if (String(body.seleccion ?? "").trim()) {
    const ok = filtroSeleccion(body.seleccion, grupos.length);
    numeros = grupos.map((_, i) => i + 1).filter(ok);
    grupos = numeros.map((n) => grupos[n - 1]);
  }
  const aPdf = formato === "pdf" || formato === "ambos";
  const unir = aPdf && ["solo", "ambos"].includes(body.unir) ? body.unir : "no"; // PDF único: solo con salida PDF
  return { aPdf, unir, qr, grupos, numeros, mapa, patron, formato, fijos, filaDe,
    marcasFecha: marcasDeFecha(fechaDe(body.zona)), // la fecha se calcula UNA vez por lote, en la zona de la persona
    colsQr: qr ? columnasQR(s, mapa) : [] };
}

/** Valida los textos fijos: solo variables de la plantilla y marcas que existan */
function fijosDe(s, fijos = {}, mapa) {
  const r = {};
  for (const [v, texto] of Object.entries(fijos ?? {})) {
    if (!String(texto).trim()) continue; // vacío = como no conectado
    if (!(v in mapa)) throw new ErrorUsuario(`«${v}» no es una variable de la plantilla`);
    const validas = [...NOMBRES_MARCAS, ...s.datos.columnas];
    const malas = marcasDe(texto).filter((m) => !validas.includes(m));
    if (malas.length)
      throw new ErrorUsuario(`En el texto de «${v}» hay marcas que no existen: ${malas.map((m) => "{" + m + "}").join(", ")}. Disponibles: ${NOMBRES_MARCAS.map((m) => "{" + m + "}").join(", ")} y las columnas de tus datos.`);
    r[v] = String(texto);
    mapa[v] = ""; // un texto fijo reemplaza a la columna
  }
  return r;
}

// Comprobación en vivo de «¿qué documentos generar?» (la pantalla la llama mientras escribes)
app.post("/api/seleccion", (req, res) => {
  try {
    const s = sesionDe(req.body.id);
    const de = gruposDe(s, req.body.agruparPor || "").length;
    const ok = filtroSeleccion(req.body.seleccion, de);
    res.json({ total: Array.from({ length: de }, (_, i) => i + 1).filter(ok).length, de });
  } catch (e) {
    res.status(e instanceof ErrorUsuario ? e.status : 400).json({ error: e.message });
  }
});

async function exigirLibreOffice(aPdf) {
  if (aPdf && !(await libreOfficeDisponible()))
    throw new ErrorUsuario("El servidor no tiene LibreOffice instalado para generar PDF");
}

function qrDe(body, formato) {
  if (!body.qr?.activo) return null;
  if (formato === "original") throw new ErrorUsuario("El QR solo se incrusta en PDF: elige PDF o Ambos");
  return opcionesQR(body.qr);
}

function responderError(res, e) {
  if (res.headersSent) return;
  if (e instanceof ErrorUsuario) return res.status(e.status).json({ error: e.message });
  // docxtemplater entrega errores detallados (qué etiqueta está mal escrita)
  const detalle = e.properties?.errors?.map((x) => x.message).join("; ");
  res.status(500).json({ error: "Error generando: " + (detalle || e.message) });
}

// Revisión previa: encuentra problemas SIN generar nada (vacíos, formatos inválidos, nombres repetidos, QR muy largo)
app.post("/api/revisar", (req, res) => {
  try {
    const s = sesionDe(req.body.id);
    const formato = req.body.formato ?? "original";
    res.json(revisarLote({ s, ...paramsLote(s, req.body, formato) }));
  } catch (e) { responderError(res, e); }
});

// ---------- Trabajos en segundo plano (con progreso) ----------
// El navegador inicia el trabajo y luego pregunta cada medio segundo cómo va. Así funciona con lotes
// de minutos, incluso detrás de un servidor web que corta las conexiones largas.
const trabajos = new Map(); // id -> trabajo
const MAX_ACTIVOS = 2;
setInterval(() => {
  for (const [id, t] of trabajos) if (t.expira < Date.now()) trabajos.delete(id);
}, 60_000).unref();

app.post("/api/trabajos", async (req, res) => {
  try {
    const { id, formato = "original" } = req.body;
    const s = sesionDe(id);
    const P = paramsLote(s, req.body, formato);
    await exigirLibreOffice(P.aPdf);
    if ([...trabajos.values()].filter((t) => t.estado === "en_curso").length >= MAX_ACTIVOS)
      throw new ErrorUsuario("Hay otros lotes en curso. Espera a que terminen e inténtalo de nuevo.", 429);

    const t = {
      id: randomUUID(), estado: "en_curso", fase: "Preparando", total: P.grupos.length,
      pasos: 0, pasosTotal: pasosTotales(P.grupos.length, P.aPdf),
      ok: 0, errores: 0, avisos: 0, eventos: [], inicio: Date.now(), fin: null,
      zip: null, error: null, cancelar: false, expira: Date.now() + 3600_000,
    };
    trabajos.set(t.id, t);
    res.status(202).json({ trabajo: t.id, total: t.total });

    ejecutarLote({
      s, ...P,
      cancelado: () => t.cancelar,
      avanzar: (n = 1) => { t.pasos += n; },
      emitir: (ev) => {
        if (ev.tipo === "fase") t.fase = ev.texto;
        else if (ev.estado === "ok") { t.ok++; if (ev.avisos?.length) t.avisos++; }
        else t.errores++;
        t.eventos.push(ev);
      },
    }).then(async (r) => {
      t.fase = "Armando el ZIP";
      t.zip = r.salida.length ? await armarZip(r.salida, r.informe) : null;
      t.estado = "terminado"; t.fase = "Terminado";
    }).catch((e) => {
      if (e instanceof LoteCancelado) { t.estado = "cancelado"; t.fase = "Cancelado"; }
      else { t.estado = "fallido"; t.fase = "Detenido"; t.error = e instanceof ErrorUsuario ? e.message : "Error inesperado: " + e.message; }
    }).finally(() => { t.fin = Date.now(); t.expira = Date.now() + 3600_000; });
  } catch (e) { responderError(res, e); }
});

app.get("/api/trabajos/:id", (req, res) => {
  const t = trabajos.get(req.params.id);
  if (!t) return res.status(404).json({ error: "El trabajo ya no existe (expiró o el servidor se reinició)" });
  const desde = Math.max(0, parseInt(req.query.desde) || 0);
  res.json({
    estado: t.estado, fase: t.fase, total: t.total, ok: t.ok, errores: t.errores, avisos: t.avisos,
    porcentaje: t.pasosTotal ? Math.min(100, Math.round((t.pasos / t.pasosTotal) * 100)) : 100,
    inicio: t.inicio, fin: t.fin, error: t.error, descarga: !!t.zip,
    eventos: t.eventos.slice(desde), siguiente: t.eventos.length,
  });
});

app.get("/api/trabajos/:id/zip", (req, res) => {
  const t = trabajos.get(req.params.id);
  if (!t?.zip) return res.status(404).json({ error: "No hay ZIP disponible para este trabajo" });
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", 'attachment; filename="documentos.zip"');
  res.end(t.zip);
});

app.delete("/api/trabajos/:id", (req, res) => {
  const t = trabajos.get(req.params.id);
  if (t) t.cancelar = true; // el ejecutor lo revisa entre documentos y entre tandas de PDF
  res.json({ ok: true });
});

// ---------- Descarga directa (sin pantalla de progreso): útil para pruebas y para usar la API desde otro programa ----------
app.post("/api/generar", async (req, res) => {
  try {
    const { id, formato = "original" } = req.body;
    const s = sesionDe(id);
    const P = paramsLote(s, req.body, formato);
    await exigirLibreOffice(P.aPdf);
    const r = await ejecutarLote({ s, ...P });
    if (!r.salida.length) {
      const e = r.errores[0];
      throw new ErrorUsuario(`No se pudo generar ningún documento. ${e.mensaje} ${e.causa}`);
    }
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", 'attachment; filename="documentos.zip"');
    res.setHeader("X-Documentos-Con-Error", String(r.errores.length));
    res.end(await armarZip(r.salida, r.informe));
  } catch (e) { responderError(res, e); }
});

// Vista previa de UN documento (el que pida la persona, por defecto el 1), en PDF y con QR, para revisar antes del lote completo
app.post("/api/previa", async (req, res) => {
  try {
    const s = sesionDe(req.body.id);
    const P = paramsLote(s, { ...req.body, seleccion: "" }, "pdf"); // la vista previa ve TODOS los documentos, no solo la selección
    await exigirLibreOffice(true);
    const n = Number(req.body.documento ?? 1);
    if (!Number.isInteger(n) || n < 1 || n > P.grupos.length)
      throw new ErrorUsuario(`El documento ${req.body.documento} no existe. Hay ${P.grupos.length} (del 1 al ${P.grupos.length}).`);
    const r = await ejecutarLote({ s, ...P, unir: "no", grupos: [P.grupos[n - 1]], numeros: [n] });
    if (r.errores.length) throw new ErrorUsuario(`${r.errores[0].mensaje} ${r.errores[0].causa}`);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", 'inline; filename="previa.pdf"');
    res.end(r.salida[0].buffer);
  } catch (e) { responderError(res, e); }
});

if (!existsSync(DIST))
  console.log("Aviso: no existe web/dist. Ejecuta «pnpm build» (producción) o «pnpm dev» (desarrollo).");

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Listo en http://localhost:${PORT}`));
