// Motor de generación por lotes.
// Por qué así: la plantilla se detecta SOLA (busca [[variable]]), así no hay
// celdas ni columnas escritas en el código como en el CLI anterior.
import PizZip from "pizzip";
import Docxtemplater from "docxtemplater";
import ExcelJS from "exceljs";
import { spawn } from "node:child_process";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

const VAR_RE = /\[\[\s*([^\[\]\s][^\[\]]*?)\s*\]\]/g;

/** "Apellido Paterno" -> "apellido_paterno" (sin tildes, minúsculas) */
export function normalizar(s) {
  return String(s ?? "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

export function tipoPlantilla(nombre) {
  const n = nombre.toLowerCase();
  if (n.endsWith(".docx")) return "docx";
  if (n.endsWith(".xlsx")) return "xlsx";
  throw new Error("La plantilla debe ser .docx o .xlsx");
}

// ---------- Detectar variables de la plantilla ----------

// [[#filas]] abre un bucle, [[/filas]] lo cierra: no son variables, son listas.
// `dentro` = variables que aparecen entre [[#lista]] y [[/lista]]; `fuera` = las que aparecen sueltas.
function variablesDeTexto(texto, set, bucles, dentro, fuera) {
  let profundidad = 0;
  for (const m of texto.matchAll(VAR_RE)) {
    const t = m[1].trim();
    if (t.startsWith("#")) { bucles.add(t.slice(1).trim()); profundidad++; }
    else if (t.startsWith("/")) profundidad = Math.max(0, profundidad - 1);
    else if (!t.startsWith("^")) {
      set.add(t);
      (profundidad > 0 ? dentro : fuera).add(t);
    }
  }
}

function crearDocx(buffer) {
  const zip = new PizZip(buffer);
  return new Docxtemplater(zip, {
    delimiters: { start: "[[", end: "]]" },
    paragraphLoop: true,
    linebreaks: true,
    nullGetter: () => "",
  });
}

export async function variablesDePlantilla(buffer, tipo) {
  const vars = new Set();
  const bucles = new Set();
  const dentro = new Set();
  const fuera = new Set();
  if (tipo === "docx") {
    const doc = crearDocx(buffer); // valida que la plantilla esté bien formada
    const zip = doc.getZip();
    const partes = Object.keys(zip.files).filter((f) =>
      /^word\/(document|header\d*|footer\d*)\.xml$/.test(f));
    for (const p of partes) variablesDeTexto(doc.getFullText(p), vars, bucles, dentro, fuera);
  } else {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    wb.eachSheet((ws) => ws.eachRow((row) => row.eachCell((cell) => {
      const t = textoCelda(cell);
      if (t) variablesDeTexto(t, vars, bucles, dentro, fuera);
    })));
  }
  // Solo cuentan como «de lista» las que nunca aparecen fuera de una lista
  return { variables: [...vars], bucles: [...bucles], enBucle: [...dentro].filter((v) => !fuera.has(v)) };
}

function textoCelda(cell) {
  const v = cell.value;
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && Array.isArray(v.richText))
    return v.richText.map((r) => r.text).join("");
  return null;
}

// ---------- Leer datos (xlsx o csv) ----------

function valorPlano(v) {
  if (v == null) return "";
  if (v instanceof Date) {
    const d = String(v.getUTCDate()).padStart(2, "0");
    const m = String(v.getUTCMonth() + 1).padStart(2, "0");
    return `${d}/${m}/${v.getUTCFullYear()}`;
  }
  if (typeof v === "object") {
    if (v.richText) return v.richText.map((r) => r.text).join("");
    if ("result" in v) return valorPlano(v.result);
    if ("text" in v) return String(v.text);
  }
  return String(v);
}

export async function leerDatos(buffer, nombreArchivo, hoja) {
  const wb = new ExcelJS.Workbook();
  if (nombreArchivo.toLowerCase().endsWith(".csv")) {
    const { Readable } = await import("node:stream");
    await wb.csv.read(Readable.from(buffer));
  } else {
    await wb.xlsx.load(buffer);
  }
  const hojas = wb.worksheets.map((w) => w.name);
  const ws = (hoja && wb.getWorksheet(hoja)) || wb.worksheets[0];
  if (!ws) throw new Error("El archivo de datos no tiene hojas");

  const cab = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (c, i) => { cab[i - 1] = valorPlano(c.value).trim(); });
  const columnas = cab.map((c, i) => c || `columna_${i + 1}`);

  const filas = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const obj = {};
    let vacia = true;
    columnas.forEach((c, i) => {
      const v = valorPlano(row.getCell(i + 1).value).trim();
      if (v) vacia = false;
      obj[c] = v;
    });
    if (!vacia) filas.push(obj);
  });
  return { hojas, hoja: ws.name, columnas, filas };
}

/** Misma salida que leerDatos, pero desde una matriz de textos (fila 1 = encabezados) */
export function datosDesdeMatriz(matriz) {
  const cab = (matriz[0] ?? []).map((c) => String(c ?? "").trim());
  const columnas = cab.map((c, i) => c || `columna_${i + 1}`);
  const filas = [];
  for (const r of matriz.slice(1)) {
    const obj = {};
    let vacia = true;
    columnas.forEach((c, i) => {
      const v = String(r[i] ?? "").trim();
      if (v) vacia = false;
      obj[c] = v;
    });
    if (!vacia) filas.push(obj);
  }
  return { hojas: [], hoja: "", columnas, filas };
}

/** Sugiere qué columna corresponde a cada variable comparando nombres normalizados */
export function autoMapear(variables, columnas) {
  const porNorm = new Map(columnas.map((c) => [normalizar(c), c]));
  const mapa = {};
  for (const v of variables) mapa[v] = porNorm.get(normalizar(v)) ?? "";
  return mapa;
}

// ---------- Generar un documento ----------

/** valores: { variable: texto } ya resueltos con el mapeo */
export async function generarUno(plantilla, tipo, valores) {
  if (tipo === "docx") {
    const doc = crearDocx(plantilla);
    doc.render(valores);
    return doc.getZip().generate({ type: "nodebuffer", compression: "DEFLATE" });
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(plantilla);
  const reemplazar = (t) => t.replace(VAR_RE, (_, k) => valores[k.trim()] ?? "");
  wb.eachSheet((ws) => ws.eachRow((row) => row.eachCell((cell) => {
    const t = textoCelda(cell);
    if (!t) return;
    const r = reemplazar(t);
    if (r !== t) cell.value = r;
  })));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ---------- PDF (opcional, necesita LibreOffice) ----------

// En Windows el instalador de LibreOffice NO lo agrega al PATH, así que buscamos en las rutas
// habituales. También se puede indicar a mano con la variable SOFFICE_PATH.
function candidatosSoffice() {
  const lista = [];
  if (process.env.SOFFICE_PATH) lista.push(process.env.SOFFICE_PATH);
  if (process.platform === "win32") {
    for (const base of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], "C:\\Program Files", "C:\\Program Files (x86)"])
      if (base) lista.push(join(base, "LibreOffice", "program", "soffice.exe"));
  } else if (process.platform === "darwin") {
    lista.push("/Applications/LibreOffice.app/Contents/MacOS/soffice");
  }
  return [...new Set(lista)];
}

let sofficeCache; // undefined = aún no se buscó; null = no hay
export async function rutaSoffice() {
  if (sofficeCache !== undefined) return sofficeCache;
  for (const c of candidatosSoffice()) if (existsSync(c)) return (sofficeCache = c);
  // Último recurso: que esté en el PATH (Linux/Mac, o Windows si lo agregaron a mano)
  const enPath = await new Promise((res) => {
    const p = spawn("soffice", ["--version"], { stdio: "ignore" });
    p.on("error", () => res(false));
    p.on("close", (c) => res(c === 0));
  });
  return (sofficeCache = enPath ? "soffice" : null);
}

export async function libreOfficeDisponible() {
  return (await rutaSoffice()) !== null;
}

const TANDA = 40;            // archivos por cada arranque de LibreOffice
const TIEMPO_MAX_MS = 180_000; // si una tanda se cuelga, se corta

/**
 * Convierte varios archivos a PDF y avisa documento por documento.
 * Abrir LibreOffice cuesta, así que se hace por tandas (no 1 por 1), pero NO en una sola llamada gigante:
 * con cientos de archivos LibreOffice se salta algunos sin avisar (medido: 247 de 300, código de salida 0).
 * Por eso se verifica que cada PDF exista y se reintenta lo que falte.
 *
 * alListo(k, { buffer } | { error })  se llama apenas cada documento queda listo (o definitivamente fallido),
 *                                     y se espera a que termine (así se puede estampar el QR al vuelo).
 * cancelado()                         si devuelve true, se detiene entre tandas (lanza «cancelado»).
 */
export async function convertirAPdf(archivos /* [{nombre, buffer}] */, { alListo = async () => {}, cancelado = () => false } = {}) {
  const soffice = await rutaSoffice();
  if (!soffice) throw new Error("LibreOffice no está instalado");
  const dir = await mkdtemp(join(tmpdir(), "lo-"));
  const perfil = `-env:UserInstallation=${pathToFileURL(join(dir, "profile")).href}`;
  try {
    const entradas = [];
    for (const [i, a] of archivos.entries()) {
      const ext = a.nombre.slice(a.nombre.lastIndexOf("."));
      const f = join(dir, `f${i}${ext}`);
      await writeFile(f, a.buffer);
      entradas.push(f);
    }
    const pdfDe = (i) => join(dir, `f${i}.pdf`);
    const entregados = new Set();
    const entregar = async (i) => {
      if (entregados.has(i) || !existsSync(pdfDe(i))) return;
      entregados.add(i);
      await alListo(i, { buffer: await readFile(pdfDe(i)) });
    };

    const correr = (indices) => new Promise((resolve) => {
      // pathToFileURL arma una URL válida también con rutas de Windows (C:\\Users\\…)
      const p = spawn(soffice, ["--headless", "--convert-to", "pdf", "--outdir", dir, perfil,
        ...indices.map((i) => entradas[i])], { stdio: "ignore" });
      const t = setTimeout(() => p.kill(), TIEMPO_MAX_MS);
      p.on("error", () => { clearTimeout(t); resolve(); });
      p.on("close", () => { clearTimeout(t); resolve(); });
    });
    const enTandas = async (indices) => {
      for (let k = 0; k < indices.length; k += TANDA) {
        if (cancelado()) throw new Error("cancelado");
        const tanda = indices.slice(k, k + TANDA);
        await correr(tanda);
        for (const i of tanda) await entregar(i);
      }
    };

    let faltan = archivos.map((_, i) => i);
    for (let intento = 1; intento <= 3 && faltan.length; intento++) {
      await enTandas(faltan);
      faltan = faltan.filter((i) => !entregados.has(i));
      if (faltan.length && intento === 2) { // último recurso: uno por uno
        for (const i of faltan) { await correr([i]); await entregar(i); }
        faltan = faltan.filter((i) => !entregados.has(i));
      }
    }
    for (const i of faltan)
      await alListo(i, { error: "LibreOffice no generó el PDF de este documento" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ---------- Nombre de archivo ----------

export function limpiarNombre(s) {
  return String(s).normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^\w\- .]+/g, "").trim().replace(/\s+/g, "_").slice(0, 100) || "documento";
}

/** patron: "{nombre}_{documento}" usando columnas de los datos */
export function nombreArchivo(patron, fila, indice, usados) {
  let base = limpiarNombre(
    patron.replace(/\{([^}]+)\}/g, (_, c) => fila[c] ?? "")
  );
  if (!patron.trim() || base === "documento") base = `documento_${indice + 1}`;
  let nombre = base, n = 2;
  while (usados.has(nombre)) nombre = `${base}_${n++}`; // evita pisar archivos repetidos
  usados.add(nombre);
  return nombre;
}

// ---------- Agrupar filas (para bucles) ----------

/** Junta las filas que tienen el mismo valor en `columna`: 1 grupo = 1 documento. Mantiene el orden. */
export function agruparFilas(filas, columna) {
  const grupos = new Map();
  let vacias = 0;
  for (const f of filas) {
    const k = String(f[columna] ?? "").trim();
    if (!k) { vacias++; continue; }
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(f);
  }
  return { grupos: [...grupos.values()], vacias };
}

/** { variable: valor } de una fila, según el mapeo variable -> columna */
export function valoresDeFila(fila, mapa) {
  const v = {};
  for (const [variable, columna] of Object.entries(mapa)) v[variable] = columna ? fila[columna] ?? "" : "";
  return v;
}

export function contarUnicos(filas, columnas) {
  const r = {};
  for (const c of columnas) r[c] = new Set(filas.map((f) => f[c]).filter(Boolean)).size;
  return r;
}
