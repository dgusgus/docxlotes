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
  leyendo: false, generando: false, errorLeer: "", errorGenerar: "", listo: false,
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
function reiniciar() { s.analizado = null; s.listo = false; s.errorGenerar = ""; limpiarPrevia(); }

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
    s.patron = j.columnas[0] ? `{${j.columnas[0]}}` : "";
    s.formato = "original";
    s.qr = { ...s.qr, activo: false, texto: "" };
  } catch (e) { s.errorLeer = e.message; }
  s.leyendo = false;
}

async function generar() {
  s.generando = true; s.errorGenerar = ""; s.listo = false;
  try {
    const blob = await api.generar(cuerpo());
    api.descargar(blob, "documentos.zip");
    s.listo = true;
  } catch (e) { s.errorGenerar = e.message; }
  s.generando = false;
}

async function verPrevia() {
  s.cargandoPrevia = true; limpiarPrevia();
  try { s.previaUrl = URL.createObjectURL(await api.previa(cuerpo())); }
  catch (e) { s.errorPrevia = e.message; }
  s.cargandoPrevia = false;
}

export function useLote() {
  return { ...toRefs(s), tieneDatos, totalDocs, faltaAgrupar, reiniciar, cargarEstado, leer, generar, verPrevia, limpiarPrevia };
}
