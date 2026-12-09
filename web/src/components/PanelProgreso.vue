<script setup>
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from "vue";
import { useLote } from "../useLote.js";
import { urlZip } from "../api.js";

const { trabajo: t, cancelar, numerosConError, reintentarFallidos } = useLote();

const copiado = ref(false);
async function copiarNumeros() {
  try { await navigator.clipboard.writeText(numerosConError.value); copiado.value = true; setTimeout(() => (copiado.value = false), 2000); }
  catch { /* sin permiso de portapapeles: los números ya se ven en pantalla */ }
}

// ---- Tiempo transcurrido y estimado (se refresca cada segundo mientras corre) ----
const ahora = ref(Date.now());
let reloj;
onMounted(() => { reloj = setInterval(() => (ahora.value = Date.now()), 1000); });
onBeforeUnmount(() => clearInterval(reloj));

const segundos = computed(() => Math.max(0, Math.round(((t.value.fin ?? ahora.value) - t.value.inicio) / 1000)));
const formato = (s) => (s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s` : `${s} s`);
const restante = computed(() => {
  const p = t.value.porcentaje;
  if (t.value.estado !== "en_curso" || p < 5) return "";
  return `Faltan unos ${formato(Math.max(1, Math.round((segundos.value * (100 - p)) / p)))}`;
});

// ---- Registro de eventos, con el estilo de la terminal (✅ ❌ ⚠️ 🔄) ----
const soloProblemas = ref(false);
const verTodo = ref(false);
const LIMITE = 300; // con lotes enormes solo se dibujan los últimos, para no frenar la página

const lineas = computed(() => t.value.log.map((e, k) => {
  if (e.tipo === "fase") return { k, icono: "🔄", texto: e.texto, nivel: "info" };
  const quien = `Documento ${e.num} (fila ${e.fila}) · ${e.nombre}`;
  if (e.estado === "error") return { k, icono: "❌", texto: `${quien} — ${e.mensaje}`, causa: e.causa, nivel: "error" };
  if (e.avisos?.length) return { k, icono: "⚠️", texto: `${quien} — ${e.avisos.join("; ")}`, nivel: "aviso" };
  return { k, icono: "✅", texto: e.nombre, nivel: "ok" };
}));
const filtradas = computed(() => lineas.value.filter((l) => !soloProblemas.value || l.nivel === "error" || l.nivel === "aviso"));
const visibles = computed(() => (verTodo.value ? filtradas.value : filtradas.value.slice(-LIMITE)));
const ocultas = computed(() => filtradas.value.length - visibles.value.length);

// Si la persona está mirando el final de la lista, se mantiene pegada al último mensaje
const caja = ref(null);
watch(() => visibles.value.length, async () => {
  const el = caja.value;
  if (!el) return;
  const alFinal = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  await nextTick();
  if (alFinal) el.scrollTop = el.scrollHeight;
});

// ---- Estado general ----
const cabecera = computed(() => ({
  en_curso: { icono: "🔄", texto: t.value.cancelando ? "Cancelando…" : t.value.fase },
  terminado: { icono: t.value.errores ? "⚠️" : "✅", texto: t.value.errores ? "Terminó con errores" : "Terminado" },
  cancelado: { icono: "⚠️", texto: "Cancelado" },
  fallido: { icono: "❌", texto: "Se detuvo" },
}[t.value.estado]));

const resumen = computed(() => {
  const x = t.value;
  if (x.estado === "terminado")
    return `Se generaron ${x.ok} de ${x.total} documentos` +
      (x.errores ? `; ${x.errores} no se pudieron generar` : "") +
      (x.avisos ? `; ${x.avisos} con avisos para revisar` : "") + ".";
  if (x.estado === "cancelado") return `Cancelado. Hasta ahora se habían terminado ${x.ok} documentos, pero no se armó el ZIP.`;
  return "";
});

// Informe descargable (el mismo contenido que va dentro del ZIP como INFORME.txt)
function descargarInforme() {
  const docs = t.value.log.filter((e) => e.tipo === "doc");
  const l = ["INFORME DE GENERACIÓN", `Documentos generados: ${t.value.ok} de ${t.value.total}`];
  const errores = docs.filter((e) => e.estado === "error");
  const avisos = docs.filter((e) => e.estado === "ok" && e.avisos?.length);
  if (errores.length) {
    l.push("", `ERRORES (${errores.length}) — estos documentos NO se generaron:`);
    for (const e of errores) l.push(`  - Documento ${e.num} (fila ${e.fila} de la hoja) ${e.nombre}: ${e.mensaje}`, `      Qué pudo pasar: ${e.causa}`);
  }
  if (avisos.length) {
    l.push("", `AVISOS (${avisos.length}) — se generaron, pero revísalos:`);
    for (const e of avisos) l.push(`  - Documento ${e.num} (fila ${e.fila} de la hoja) ${e.nombre}: ${e.avisos.join("; ")}`);
  }
  const url = URL.createObjectURL(new Blob([l.join("\n") + "\n"], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url; a.download = "INFORME.txt"; a.click();
  URL.revokeObjectURL(url);
}
</script>

<template>
  <div class="progreso">
    <div class="p-cab">
      <b>{{ cabecera.icono }} {{ cabecera.texto }}</b>
      <span class="p-tiempo">{{ formato(segundos) }}<template v-if="restante"> · {{ restante }}</template></span>
    </div>

    <div class="barra" role="progressbar" :aria-valuenow="t.porcentaje" aria-valuemin="0" aria-valuemax="100">
      <div :class="['barra-fill', t.estado]" :style="{ width: t.porcentaje + '%' }"></div>
    </div>
    <div class="p-num">{{ t.porcentaje }} %</div>

    <div class="chips">
      <span class="chip">✅ {{ t.ok }} listos</span>
      <span class="chip" :class="{ mal: t.avisos }">⚠️ {{ t.avisos }} avisos</span>
      <span class="chip" :class="{ rojo: t.errores }">❌ {{ t.errores }} errores</span>
      <span class="chip">de {{ t.total }}</span>
    </div>

    <div v-if="t.error" class="caja-error">❌ {{ t.error }}</div>
    <p v-if="resumen" class="p-resumen">{{ resumen }}</p>

    <div class="p-acciones">
      <button v-if="t.estado === 'en_curso'" class="sec" :disabled="t.cancelando" @click="cancelar">Cancelar</button>
      <a v-if="t.descarga" class="boton" :href="urlZip(t.id)" download>Descargar ZIP</a>
      <button v-if="t.estado !== 'en_curso' && (t.errores || t.avisos)" class="sec" @click="descargarInforme">Descargar informe (.txt)</button>
    </div>
    <div v-if="t.estado !== 'en_curso' && numerosConError" class="reintento">
      <p class="hint" style="margin: 0 0 6px">Documentos con error: <b>{{ numerosConError }}</b></p>
      <button @click="reintentarFallidos">🔁 Reintentar los {{ t.errores }} con error</button>
      <button class="sec" @click="copiarNumeros">{{ copiado ? "¡Copiado!" : "Copiar números" }}</button>
      <p class="hint" style="margin: 6px 0 0">«Reintentar» sirve si fue un fallo pasajero. Si el dato estaba mal, corrígelo en tu hoja, súbela otra vez y pega estos números en «Solo algunos».
        El nuevo ZIP trae solo esos documentos.</p>
    </div>
    <p v-if="t.descarga && (t.errores || t.avisos)" class="hint">El ZIP ya trae este informe dentro como <code>INFORME.txt</code>. Los documentos con error <b>no</b> están en el ZIP.</p>

    <div class="p-filtro">
      <label><input type="checkbox" v-model="soloProblemas"> Mostrar solo errores y avisos</label>
    </div>
    <div ref="caja" class="log" role="log" aria-live="polite">
      <p v-if="!visibles.length" class="hint" style="margin: 0">{{ soloProblemas ? "Sin errores ni avisos por ahora." : "Esperando al servidor…" }}</p>
      <button v-if="ocultas > 0" class="enlace" @click="verTodo = true">… {{ ocultas }} líneas anteriores (mostrar todo)</button>
      <div v-for="l in visibles" :key="l.k" :class="['linea', l.nivel]">
        <span class="ico">{{ l.icono }}</span>
        <span>
          {{ l.texto }}
          <span v-if="l.causa" class="causa">Qué pudo pasar: {{ l.causa }}</span>
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.reintento { margin: 10px 0; padding: 10px 12px; border: 1px dashed #d4a017; border-radius: 8px; background: rgba(212,160,23,.08); }
.reintento button { margin-right: 8px; }
</style>
