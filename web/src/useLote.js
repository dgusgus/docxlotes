// Estado compartido de los 3 pasos. Un solo lugar = los componentes quedan simples
// y se puede reutilizar o probar sin tocar la pantalla.
import { reactive, computed, toRefs } from "vue";
import * as api from "./api.js";

const s = reactive({
  // paso 1
  fuente: "archivo", plantilla: null, datos: null, sheetUrl: "",
  pdf: false, cuentaServicio: null,
  // resultado de leer los archivos
  analizado: null,
  // paso 2 y 3
  mapa: {}, agruparPor: "", patron: "", formato: "original",
  qr: { activo: false, modo: "datos", texto: "", posicion: "inferior-derecha", tamanoCm: 3, pagina: "primera" },
  previaUrl: "", cargandoPrevia: false, errorPrevia: "",
  // estado de la interfaz
  leyendo: false, generando: false, errorLeer: "", errorGenerar: "",
  // trabajo en curso o terminado (null = ninguno): estado, contadores, y el registro de eventos (log)
  trabajo: null,
});

const tieneDatos = computed(() =>
  s.fuente === "archivo" ? !!s.datos : s.sheetUrl.length > 20);
const totalDocs = computed(() =>
  s.agruparPor ? s.analizado.unicos[s.agruparPor] : s.analizado.total);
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
  return {
    id: s.analizado.id, mapa: s.mapa, patron: s.patron,
    formato: s.formato, agruparPor: s.agruparPor,
    qr: s.formato !== "original" && s.qr.activo ? { ...s.qr } : undefined,
  };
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
    s.mapa = { ...j.mapa };
    // Con listas, sugerimos la primera columna que se repite (varias filas por valor)
    s.agruparPor = j.bucles.length
      ? j.columnas.find((c) => j.unicos[c] > 1 && j.unicos[c] < j.total) || "" : "";
    // Nombre de archivo por defecto: la columna agrupadora o, si no, la que menos se repite
    // (así «Documento» o «CI» gana a «Grupo», y los archivos no salen como G1_2, G1_3…)
    const masUnica = [...j.columnas].sort((a, b) => j.unicos[b] - j.unicos[a])[0];
    s.patron = s.agruparPor ? `{${s.agruparPor}}` : masUnica ? `{${masUnica}}` : "";
    s.formato = "original";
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

async function verPrevia() {
  s.cargandoPrevia = true; limpiarPrevia();
  try { s.previaUrl = URL.createObjectURL(await api.previa(cuerpo())); }
  catch (e) { s.errorPrevia = e.message; }
  s.cargandoPrevia = false;
}

export function useLote() {
  return { ...toRefs(s), tieneDatos, totalDocs, faltaAgrupar, reiniciar, cargarEstado, leer, generar, cancelar, verPrevia, limpiarPrevia };
}
