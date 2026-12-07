// Ejecuta un lote completo documento por documento y REPORTA cada resultado.
// Idea clave: un error en un documento no tira el lote. Se genera lo demás y el fallido queda
// marcado con su motivo y «qué pudo pasar». Los datos se leen una sola vez; esto solo orquesta.
import archiver from "archiver";
import { PassThrough } from "node:stream";
import { generarUno, convertirAPdf, nombreArchivo, valoresDeFila } from "./engine.js";
import { textoQR, estamparQR } from "./qr.js";
import { ErrorUsuario } from "./errores.js";
import { PDFDocument } from "pdf-lib";

export class LoteCancelado extends Error {
  constructor() { super("cancelado"); }
}

const FALLOS_SEGUIDOS_PARA_DETENER = 5;
// Peso de cada etapa en la barra de progreso. Rellenar la plantilla es casi instantáneo y convertir a PDF
// es lo lento (medido: ~0,006 s vs ~0,07 s por documento), así que la barra no debe saltar a 50 % de golpe.
const PESO_DOCX = 1, PESO_PDF = 9;
export const pasosTotales = (documentos, aPdf) => documentos * (PESO_DOCX + (aPdf ? PESO_PDF : 0));
const cederTurno = () => new Promise((r) => setImmediate(r)); // deja responder a las consultas de avance

/** Traduce un error técnico a algo que el usuario entienda: qué pasó y qué pudo causarlo. */
export function explicar(e, etapa) {
  // Un formato [[monto | letras]] que no pudo aplicarse (el dato no es un número, una fecha rara…)
  const raiz = e.esFormato ? e : e.properties?.errors?.map((x) => x.properties?.rootError).find((r) => r?.esFormato);
  if (raiz)
    return { mensaje: raiz.message, causa: "El dato de esta fila no tiene la forma que pide el formato de la plantilla. Corrige el dato en tu hoja y repite solo este documento." };
  const detalle = e.properties?.errors?.map((x) => x.message).join("; ");
  const msg = detalle || e.message || String(e);
  if (etapa === "pdf")
    return { mensaje: msg, causa: "LibreOffice no pudo convertir este documento. Suele pasar si el Word está dañado, si falta memoria en el equipo o si LibreOffice se cerró solo. Prueba generar solo esta fila de nuevo." };
  if (etapa === "qr")
    return { mensaje: msg, causa: e instanceof ErrorUsuario
      ? "Revisa las columnas que van en el QR (usa menos columnas o un enlace corto) y que esta fila tenga datos."
      : "No se pudo dibujar el QR en el PDF de este documento." };
  if (detalle)
    return { mensaje: msg, causa: "La plantilla tiene una etiqueta mal escrita (por ejemplo falta un «]]»). Corrígela en el Word y vuelve a subirla." };
  return { mensaje: msg, causa: "No se pudo rellenar la plantilla con los datos de esta fila. Revisa que la fila no tenga valores extraños." };
}

/**
 * @param s        sesión ({ plantilla, tipo, datos, bucles, enBucle })
 * @param grupos   arreglo de grupos de filas; 1 grupo = 1 documento
 * @param filaDe   (filaObjeto) => número de fila en la hoja (para mostrar «Fila 37»)
 * @param emitir   recibe cada evento: { tipo:"fase", texto } | { tipo:"doc", i, fila, nombre, estado, ... }
 * @param avanzar  se llama por cada paso terminado (para la barra de progreso)
 */
export async function ejecutarLote({ s, grupos, numeros, filaDe, mapa, patron, formato, qr, colsQr, unir = "no", fijos = {}, marcasFecha = {},
  emitir = () => {}, avanzar = () => {}, cancelado = () => false }) {
  const aPdf = formato === "pdf" || formato === "ambos";
  const usados = new Set();
  const items = grupos.map((filas, i) => ({
    i, num: numeros?.[i] ?? i + 1, fila: filaDe(filas[0]), filas, nombre: "", mostrar: "", avisos: [], estado: "pendiente", buffer: null, pdf: null,
  }));
  let ok = 0, fallosSeguidos = 0;

  const chequear = () => { if (cancelado()) throw new LoteCancelado(); };

  const terminar = (it, estado, extra = {}) => {
    it.estado = estado;
    Object.assign(it, extra);
    emitir({ tipo: "doc", i: it.i, num: it.num, fila: it.fila, nombre: it.mostrar, estado,
      avisos: it.avisos, mensaje: it.mensaje, causa: it.causa });
    if (estado === "ok") { ok++; fallosSeguidos = 0; }
    else if (++fallosSeguidos >= FALLOS_SEGUIDOS_PARA_DETENER && ok === 0)
      // Si los primeros documentos fallan igual, seguir solo llenaría la pantalla de errores idénticos
      throw new ErrorUsuario(`Se detuvo: los primeros ${FALLOS_SEGUIDOS_PARA_DETENER} documentos fallaron. Último error: ${it.mensaje}. ${it.causa}`);
  };
  const fallar = (it, e, etapa) => {
    // la etapa que falló y las siguientes cuentan como hechas, para que la barra llegue a 100 %
    avanzar(etapa === "docx" ? PESO_DOCX + (aPdf ? PESO_PDF : 0) : PESO_PDF);
    terminar(it, "error", explicar(e, etapa));
  };

  // ---- 1) Rellenar las plantillas ----
  emitir({ tipo: "fase", texto: "Generando documentos" });
  for (const it of items) {
    chequear();
    const base = nombreArchivo(patron, it.filas[0], it.num - 1, usados);
    it.nombre = `${base}.${s.tipo}`;
    // Lo que ve la persona en pantalla e informe: el archivo que realmente va a recibir
    it.mostrar = formato === "pdf" ? `${base}.pdf` : formato === "ambos" ? `${base} (.${s.tipo} + .pdf)` : it.nombre;
    let error = null;
    try {
      const valores = valoresDeFila(it.filas[0], mapa, fijos, marcasFecha); // campos sueltos: de la primera fila del grupo
      for (const b of s.bucles) valores[b] = it.filas.map((f) => valoresDeFila(f, mapa, fijos, marcasFecha));
      it.buffer = await generarUno(s.plantilla, s.tipo, valores);
      // Aviso (no error) si hay campos conectados que quedaron vacíos
      const vacios = Object.entries(mapa)
        .filter(([v, col]) => (col || v in fijos) && !s.enBucle.includes(v) && !String(valores[v] ?? "").trim())
        .map(([v]) => v);
      if (vacios.length) it.avisos.push(`Campos vacíos: ${vacios.join(", ")}`);
    } catch (e) { error = e; }

    if (error) fallar(it, error, "docx");
    else {
      avanzar(PESO_DOCX);
      if (!aPdf) terminar(it, "ok");
    }
    await cederTurno();
  }

  // ---- 2) Convertir a PDF y estampar el QR, documento por documento ----
  if (aPdf) {
    const buenos = items.filter((it) => it.buffer);
    if (buenos.length) {
      emitir({ tipo: "fase", texto: qr ? "Convirtiendo a PDF y agregando QR" : "Convirtiendo a PDF" });
      try {
        await convertirAPdf(buenos.map((it) => ({ nombre: it.nombre, buffer: it.buffer })), {
          cancelado,
          alListo: async (k, r) => {
            const it = buenos[k];
            if (r.error) return fallar(it, new Error(r.error), "pdf");
            let pdf = r.buffer, errorQr = null;
            if (qr) {
              try { pdf = await estamparQR(pdf, textoQR(qr, it.filas[0], colsQr), qr); }
              catch (e) { errorQr = e; }
            }
            if (errorQr) return fallar(it, errorQr, "qr");
            it.pdf = pdf;
            if (formato === "pdf") it.buffer = null; // el Word intermedio ya no hace falta: libera memoria en lotes grandes
            avanzar(PESO_PDF);
            terminar(it, "ok");
            await cederTurno();
          },
        });
      } catch (e) {
        if (e.message === "cancelado") throw new LoteCancelado();
        throw e;
      }
    }
  }

  // ---- 3) Armar la lista de archivos de salida ----
  const salida = [];
  const buenos = items.filter((x) => x.estado === "ok");
  for (const it of buenos) {
    const pdfNombre = it.nombre.replace(/\.[^.]+$/, ".pdf");
    if (formato === "original" || formato === "ambos") salida.push({ nombre: it.nombre, buffer: it.buffer });
    if (aPdf && unir !== "solo") salida.push({ nombre: pdfNombre, buffer: it.pdf });
  }
  if (aPdf && unir !== "no" && buenos.length) {
    chequear();
    emitir({ tipo: "fase", texto: "Uniendo todo en un solo PDF" });
    salida.push({ nombre: "TODOS_LOS_DOCUMENTOS.pdf", buffer: await unirPdfs(buenos.map((it) => it.pdf), cancelado) });
  }
  const errores = items.filter((x) => x.estado === "error");
  const avisos = items.filter((x) => x.estado === "ok" && x.avisos.length);
  return { salida, ok, errores, avisos, informe: errores.length || avisos.length ? construirInforme(items, grupos.length) : null };
}

/** Junta varios PDF en uno solo, en orden (para imprimir todo de una vez). */
export async function unirPdfs(buffers, cancelado = () => false) {
  const unido = await PDFDocument.create();
  for (const b of buffers) {
    if (cancelado()) throw new LoteCancelado();
    const pdf = await PDFDocument.load(b);
    for (const p of await unido.copyPages(pdf, pdf.getPageIndices())) unido.addPage(p);
    await cederTurno(); // deja responder a las consultas de avance
  }
  return Buffer.from(await unido.save());
}

export function construirInforme(items, total) {
  const l = [];
  const ok = items.filter((x) => x.estado === "ok");
  const errores = items.filter((x) => x.estado === "error");
  const avisos = ok.filter((x) => x.avisos.length);
  l.push("INFORME DE GENERACIÓN", `Fecha: ${new Date().toLocaleString("es-BO")}`,
    `Documentos generados: ${ok.length} de ${total}`);
  if (errores.length) {
    l.push("", `ERRORES (${errores.length}) — estos documentos NO se generaron:`);
    for (const x of errores) l.push(`  - Documento ${x.num} (fila ${x.fila} de la hoja) ${x.mostrar}: ${x.mensaje}`, `      Qué pudo pasar: ${x.causa}`);
  }
  if (avisos.length) {
    l.push("", `AVISOS (${avisos.length}) — se generaron, pero revísalos:`);
    for (const x of avisos) l.push(`  - Documento ${x.num} (fila ${x.fila} de la hoja) ${x.mostrar}: ${x.avisos.join("; ")}`);
  }
  return l.join("\n") + "\n";
}

/** ZIP en memoria. Si hay informe de errores/avisos, va dentro como INFORME.txt */
export function armarZip(salida, informe) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const pass = new PassThrough();
    pass.on("data", (c) => chunks.push(c));
    pass.on("end", () => resolve(Buffer.concat(chunks)));
    const zip = archiver("zip", { zlib: { level: 6 } });
    zip.on("error", reject);
    zip.pipe(pass);
    for (const a of salida) zip.append(a.buffer, { name: a.nombre });
    if (informe) zip.append(Buffer.from(informe, "utf8"), { name: "INFORME.txt" });
    zip.finalize();
  });
}
