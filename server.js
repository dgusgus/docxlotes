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
  generarUno, convertirAPdf, libreOfficeDisponible, nombreArchivo,
  agruparFilas, valoresDeFila, contarUnicos,
} from "./src/engine.js";
import { leerGoogleSheet, emailCuentaServicio } from "./src/sheets.js";
import { opcionesQR, textoQR, estamparQR } from "./src/qr.js";
import { ErrorUsuario } from "./src/errores.js";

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
  res.json({ pdf: await libreOfficeDisponible(), cuentaServicio: emailCuentaServicio() });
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
      const { variables, bucles, enBucle } = await variablesDePlantilla(fp.buffer, tipo);
      if (!variables.length)
        return res.status(400).json({ error: "No encontré variables. Escribe los campos así: [[nombre]]" });

      const datos = enlace
        ? await leerGoogleSheet(enlace)
        : await leerDatos(fd.buffer, nombreReal(fd), req.body.hoja);
      if (!datos.filas.length) return res.status(400).json({ error: "Los datos no tienen filas" });
      if (datos.filas.length > MAX_FILAS)
        return res.status(400).json({ error: `Máximo ${MAX_FILAS} filas por lote` });

      const id = randomUUID();
      sesiones.set(id, { plantilla: fp.buffer, tipo, datos, bucles, enBucle, expira: Date.now() + 3600_000 });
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

/** Genera los documentos (Word/Excel) de los grupos indicados. Guarda la fila base de cada uno para el QR. */
async function construirArchivos(s, grupos, mapa, patron) {
  const usados = new Set();
  const archivos = [];
  for (const [i, filas] of grupos.entries()) {
    const valores = valoresDeFila(filas[0], mapa); // campos sueltos: salen de la primera fila del grupo
    for (const b of s.bucles) valores[b] = filas.map((f) => valoresDeFila(f, mapa));
    const buffer = await generarUno(s.plantilla, s.tipo, valores);
    archivos.push({ nombre: `${nombreArchivo(patron, filas[0], i, usados)}.${s.tipo}`, buffer, fila: filas[0] });
  }
  return archivos;
}

/** Convierte a PDF y, si se pidió, incrusta el QR en cada uno. */
async function aPdf(s, archivos, mapa, qr) {
  if (!(await libreOfficeDisponible()))
    throw new ErrorUsuario("El servidor no tiene LibreOffice instalado para generar PDF");
  const pdfs = await convertirAPdf(archivos);
  if (!qr) return pdfs;
  const cols = columnasQR(s, mapa);
  if (qr.modo === "datos" && !cols.length) throw new ErrorUsuario("No hay columnas conectadas para poner en el QR");
  for (const [i, pdf] of pdfs.entries())
    pdf.buffer = await estamparQR(pdf.buffer, textoQR(qr, archivos[i].fila, cols), qr);
  return pdfs;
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

app.post("/api/generar", async (req, res) => {
  try {
    const { id, mapa, patron = "", formato = "original", agruparPor = "" } = req.body;
    const s = sesionDe(id);
    const qr = qrDe(req.body, formato);
    const grupos = gruposDe(s, agruparPor);
    const archivos = await construirArchivos(s, grupos, mapa, patron);

    let salida = archivos;
    if (formato === "pdf" || formato === "ambos") {
      const pdfs = await aPdf(s, archivos, mapa, qr);
      salida = formato === "pdf" ? pdfs : [...archivos, ...pdfs];
    }

    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", 'attachment; filename="documentos.zip"');
    const zip = archiver("zip", { zlib: { level: 6 } });
    zip.on("error", () => res.destroy());
    zip.pipe(res);
    for (const a of salida) zip.append(a.buffer, { name: a.nombre });
    await zip.finalize();
  } catch (e) { responderError(res, e); }
});

// Vista previa: solo el PRIMER documento, en PDF y con QR, para revisar posición y tamaño antes del lote completo
app.post("/api/previa", async (req, res) => {
  try {
    const { id, mapa, patron = "", agruparPor = "" } = req.body;
    const s = sesionDe(id);
    const qr = qrDe(req.body, "pdf");
    const archivos = await construirArchivos(s, gruposDe(s, agruparPor).slice(0, 1), mapa, patron);
    const [pdf] = await aPdf(s, archivos, mapa, qr);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", 'inline; filename="previa.pdf"');
    res.end(pdf.buffer);
  } catch (e) { responderError(res, e); }
});

if (!existsSync(DIST))
  console.log("Aviso: no existe web/dist. Ejecuta «pnpm build» (producción) o «pnpm dev» (desarrollo).");

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Listo en http://localhost:${PORT}`));
