// Estado compartido de los 3 pasos. Un solo lugar = los componentes quedan simples
// y se puede reutilizar o probar sin tocar la pantalla.
import { reactive, computed, toRefs, watch } from "vue";
import * as api from "./api.js";
import { comprimirNumeros } from "../../src/seleccion.js";

const s = reactive({
  // paso 1
  fuente: "archivo", plantilla: null, datos: null, sheetUrl: "",
  pdf: false, cuentaServicio: null,
  // resultado de leer los archivos
  analizado: null,
  // paso 2 y 3
  mapa: {}, fijos: {}, // fijos[variable] = texto escrito a mano (cuando mapa[variable] === FIJO)
  modoSeleccion: "todos", seleccion: "", infoSeleccion: null, // infoSeleccion: { total } | { error } | null
  agruparPor: "", patron: "", formato: "original", unir: "no", // unir: "no" | "solo" | "ambos" (PDF único)
  previaNum: 1,
  revision: null, revisando: false, errorRevision: "", // revisión previa (sin generar)
  qr: { activo: false, modo: "datos", texto: "", posicion: "inferior-derecha", tamanoCm: 3, pagina: "primera" },
  previaUrl: "", cargandoPrevia: false, errorPrevia: "",
  // estado de la interfaz
  leyendo: false, generando: false, errorLeer: "", errorGenerar: "",
  // trabajo en curso o terminado (null = ninguno): estado, contadores, y el registro de eventos (log)
  trabajo: null,
  claveArchivos: 0, // cambia al limpiar: obliga a los <input type=file> a vaciarse (si no, no dejan elegir el mismo archivo otra vez)
});

export const FIJO = "__fijo__"; // opción especial del selector de columna: «escribir un texto fijo»
const zona = Intl.DateTimeFormat().resolvedOptions().timeZone; // la fecha de hoy se calcula en TU zona horaria

const tieneDatos = computed(() =>
  s.fuente === "archivo" ? !!s.datos : s.sheetUrl.length > 20);
const docsEnTotal = computed(() => s.agruparPor ? s.analizado.unicos[s.agruparPor] : s.analizado.total);
const totalDocs = computed(() =>
  s.modoSeleccion === "algunos" && s.infoSeleccion?.total ? s.infoSeleccion.total : docsEnTotal.value);
const seleccionInvalida = computed(() =>
  s.modoSeleccion === "algunos" && (!s.seleccion.trim() || !s.infoSeleccion || !!s.infoSeleccion.error));

// La revisión describe una configuración concreta: si algo cambia, ya no vale
watch(() => s.analizado && JSON.stringify([s.mapa, s.fijos, s.patron, s.formato, s.agruparPor, s.qr, s.modoSeleccion, s.seleccion]),
  () => { s.revision = null; s.errorRevision = ""; });

// Valida la selección en el servidor mientras se escribe (con una pequeña espera para no preguntar en cada tecla)
let espera = null, versionSel = 0;
watch(() => [s.modoSeleccion, s.seleccion, s.agruparPor, s.analizado?.id], () => {
  clearTimeout(espera); s.infoSeleccion = null;
  if (s.modoSeleccion !== "algunos" || !s.seleccion.trim() || !s.analizado) return;
  const mia = ++versionSel;
  espera = setTimeout(async () => {
    try {
      const r = await api.validarSeleccion({ id: s.analizado.id, agruparPor: s.agruparPor, seleccion: s.seleccion });
      if (mia === versionSel) s.infoSeleccion = r;
    } catch (e) { if (mia === versionSel) s.infoSeleccion = { error: e.message }; }
  }, 350);
});
const faltaAgrupar = computed(() => s.analizado.bucles.length > 0 && !s.agruparPor);

function limpiarPrevia() {
  if (s.previaUrl) URL.revokeObjectURL(s.previaUrl);
  s.previaUrl = ""; s.errorPrevia = "";
}
function reiniciar() { s.analizado = null; s.errorGenerar = ""; limpiarPrevia(); detener(); }

// ---- Progreso: se pregunta al servidor cada 0,5 s hasta que el trabajo termine ----
let temporizador = null, desde = 0, fallosDeRed = 0;
function detener() {
  clearTimeout(temporizador); temporizador = null; s.trabajo = null; s.generando = false;
}

async function sondear() {
  const t = s.trabajo;
  if (!t) return;
  try {
    const j = await api.consultarTrabajo(t.id, desde);
    if (s.trabajo !== t) return; // mientras tanto se reinició
    fallosDeRed = 0; desde = j.siguiente;
    Object.assign(t, { estado: j.estado, fase: j.fase, total: j.total, ok: j.ok, errores: j.errores,
      avisos: j.avisos, porcentaje: j.porcentaje, fin: j.fin, error: j.error, descarga: j.descarga });
    t.log.push(...j.eventos);
    if (j.estado !== "en_curso") { s.generando = false; return; }
  } catch (e) {
    if (s.trabajo !== t) return;
    if (++fallosDeRed >= 8) { // ~4 s sin respuesta
      Object.assign(t, { estado: "fallido", error: "Se perdió la conexión con el servidor. Revisa que siga encendido; los documentos que alcanzó a generar no se pudieron recuperar." });
      s.generando = false; return;
    }
  }
  temporizador = setTimeout(sondear, 500);
}

/** Lo que se envía al servidor. El QR solo viaja si está activo y la salida incluye PDF. */
function cuerpo() {
  const mapa = {}, fijos = {};
  for (const [v, col] of Object.entries(s.mapa)) {
    if (col === FIJO) { mapa[v] = ""; fijos[v] = s.fijos[v] ?? ""; } else mapa[v] = col;
  }
  return {
    id: s.analizado.id, mapa, fijos, zona, patron: s.patron,
    seleccion: s.modoSeleccion === "algunos" ? s.seleccion : "",
    formato: s.formato, agruparPor: s.agruparPor, unir: s.formato === "original" ? "no" : s.unir,
    qr: s.formato !== "original" && s.qr.activo ? { ...s.qr } : undefined,
  };
}

/** Botón «Limpiar»: deja todo como recién abierto la página, para preparar otro lote sin recargar. */
function nuevoLote() {
  reiniciar();
  s.plantilla = null; s.datos = null; s.sheetUrl = ""; s.errorLeer = "";
  s.mapa = {}; s.fijos = {}; s.agruparPor = ""; s.patron = ""; s.formato = "original"; s.unir = "no"; s.previaNum = 1;
  s.modoSeleccion = "todos"; s.seleccion = ""; s.infoSeleccion = null;
  s.qr = { ...s.qr, activo: false, texto: "" };
  s.claveArchivos++;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function cargarEstado() {
  try { const e = await api.estado(); s.pdf = e.pdf; s.cuentaServicio = e.cuentaServicio; } catch { /* sin servidor: se ve al leer */ }
}

async function leer() {
  s.leyendo = true; s.errorLeer = ""; reiniciar();
  const fd = new FormData();
  fd.append("plantilla", s.plantilla);
  if (s.fuente === "archivo") fd.append("datos", s.datos); else fd.append("sheetUrl", s.sheetUrl);
  try {
    const j = await api.analizar(fd);
    s.analizado = j;
    s.mapa = { ...j.mapa }; s.fijos = {};
    s.modoSeleccion = "todos"; s.seleccion = ""; s.infoSeleccion = null;
    // Con listas, sugerimos la primera columna que se repite (varias filas por valor)
    s.agruparPor = j.bucles.length
      ? j.columnas.find((c) => j.unicos[c] > 1 && j.unicos[c] < j.total) || "" : "";
    // Nombre de archivo por defecto: la columna agrupadora o, si no, la que menos se repite
    // (así «Documento» o «CI» gana a «Grupo», y los archivos no salen como G1_2, G1_3…)
    const masUnica = [...j.columnas].sort((a, b) => j.unicos[b] - j.unicos[a])[0];
    s.patron = s.agruparPor ? `{${s.agruparPor}}` : masUnica ? `{${masUnica}}` : "";
    s.formato = "original"; s.unir = "no"; s.previaNum = 1;
    s.qr = { ...s.qr, activo: false, texto: "" };
  } catch (e) { s.errorLeer = e.message; }
  s.leyendo = false;
}

async function generar() {
  detener(); s.generando = true; s.errorGenerar = "";
  try {
    const { trabajo, total } = await api.iniciarTrabajo(cuerpo());
    desde = 0; fallosDeRed = 0;
    s.trabajo = { id: trabajo, estado: "en_curso", fase: "Preparando", total, ok: 0, errores: 0, avisos: 0,
      porcentaje: 0, inicio: Date.now(), fin: null, error: "", descarga: false, cancelando: false, log: [] };
    sondear();
  } catch (e) { s.errorGenerar = e.message; s.generando = false; }
}

async function cancelar() {
  if (!s.trabajo) return;
  s.trabajo.cancelando = true;
  try { await api.cancelarTrabajo(s.trabajo.id); } catch { /* el siguiente sondeo mostrará el estado real */ }
}

/** Revisa todo el lote sin generar nada: vacíos, formatos inválidos, nombres repetidos, QR demasiado largo. */
async function revisar() {
  s.revisando = true; s.errorRevision = ""; s.revision = null;
  try { s.revision = await api.revisar(cuerpo()); }
  catch (e) { s.errorRevision = e.message; }
  s.revisando = false;
}

/** Documentos que fallaron en el último trabajo, como «3, 7-9» */
const numerosConError = computed(() => comprimirNumeros(
  (s.trabajo?.log ?? []).filter((e) => e.tipo === "doc" && e.estado === "error").map((e) => e.num)));

/** Repite solo los que fallaron (útil si fue un fallo pasajero de LibreOffice; si era un dato malo, corrígelo y sube el archivo de nuevo). */
function reintentarFallidos() {
  if (!numerosConError.value) return;
  s.modoSeleccion = "algunos"; s.seleccion = numerosConError.value;
  return generar();
}

/** Vista previa de UN documento cualquiera (1 … total). Sirve también para ◀ ▶. */
async function verPrevia(n = s.previaNum) {
  n = Math.round(Number(n));
  if (!Number.isFinite(n)) { s.errorPrevia = "Escribe el número del documento"; return; }
  s.previaNum = Math.min(Math.max(1, n), docsEnTotal.value);
  s.cargandoPrevia = true; limpiarPrevia();
  try { s.previaUrl = URL.createObjectURL(await api.previa({ ...cuerpo(), documento: s.previaNum })); }
  catch (e) { s.errorPrevia = e.message; }
  s.cargandoPrevia = false;
}

export function useLote() {
  return { ...toRefs(s), tieneDatos, totalDocs, numerosConError, revisar, reintentarFallidos, docsEnTotal, nuevoLote, seleccionInvalida, faltaAgrupar, reiniciar, cargarEstado, leer, generar, cancelar, verPrevia, limpiarPrevia };
}
