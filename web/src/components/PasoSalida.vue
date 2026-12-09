<script setup>
import { computed } from "vue";
import { useLote, FIJO } from "../useLote.js";
import PanelProgreso from "./PanelProgreso.vue";

const { analizado, mapa, revision, revisando, errorRevision, revisar, unir, previaNum, docsEnTotal, modoSeleccion, seleccion, infoSeleccion, seleccionInvalida, agruparPor, patron, formato, pdf, qr, totalDocs, faltaAgrupar, generando, errorGenerar, trabajo, generar,
  previaUrl, cargandoPrevia, errorPrevia, verPrevia, limpiarPrevia } = useLote();

// Columnas que irán en el QR: las del documento, sin las que cambian en cada fila de una lista
const columnasQR = computed(() => [...new Set(
  Object.entries(mapa.value)
    .filter(([variable, col]) => col && col !== FIJO && !analizado.value.enBucle.includes(variable))
    .map(([, col]) => col))]);

const ejemploPatron = computed(() =>
  analizado.value.columnas.slice(0, 2).map((c) => `{${c}}`).join("_") || "{nombre}");
</script>

<template>
  <section class="card">
    <h2><span class="step">3</span>Agrupación, nombre y formato</h2>

    <div v-if="analizado.bucles.length" class="hint">
      Tu plantilla tiene listas: <code v-for="b in analizado.bucles" :key="b" style="margin-right: 6px">[[#{{ b }}]]</code>
      Cada fila de la lista sale de una fila de tus datos.
    </div>
    <p class="hint" style="margin-bottom: 6px">¿Varias filas de tus datos van en un mismo documento (por ejemplo, las materias de un alumno)? Elige la columna que las junta.</p>
    <select v-model="agruparPor" :disabled="analizado.tipo === 'xlsx'" style="margin-bottom: 14px">
      <option value="">— No agrupar: 1 fila = 1 documento —</option>
      <option v-for="c in analizado.columnas" :key="c" :value="c">Agrupar por «{{ c }}» ({{ analizado.unicos[c] }} grupos)</option>
    </select>
    <div v-if="analizado.tipo === 'xlsx'" class="warn" style="margin: -8px 0 12px">Las listas solo funcionan con plantillas Word por ahora.</div>
    <div v-if="faltaAgrupar" class="warn" style="margin-bottom: 10px">Elige una columna: tu plantilla tiene listas y necesita saber qué filas juntar.</div>

    <p class="hint" style="margin-bottom: 6px"><b>¿Qué documentos generar?</b> Tu lote tiene <b>{{ docsEnTotal }}</b> {{ docsEnTotal === 1 ? "documento" : "documentos" }} en total.</p>
    <p class="radios">
      <label><input type="radio" value="todos" v-model="modoSeleccion"> Todos (1 al {{ docsEnTotal }})</label>
      <label><input type="radio" value="algunos" v-model="modoSeleccion"> Solo algunos</label>
    </p>
    <template v-if="modoSeleccion === 'algunos'">
      <p class="hint">Escribe el número de cada documento, contando desde el 1 (el primero) hasta el {{ docsEnTotal }}.
        Ejemplos: <code>50-150</code> · <code>99</code> · <code>1-10, 25, 99</code> · <code>500-</code> (hasta el final).</p>
      <input type="text" v-model="seleccion" placeholder="50-150">
      <div v-if="infoSeleccion?.error" class="err" style="margin: 6px 0 12px">{{ infoSeleccion.error }}</div>
      <p v-else-if="infoSeleccion?.total" class="hint">Se generarán <b>{{ infoSeleccion.total }}</b> de {{ infoSeleccion.de }} documentos.</p>
    </template>

    <p class="hint">Usa columnas entre llaves para nombrar cada archivo. Ejemplo: <code>{{ ejemploPatron }}</code>. Si dos filas dan el mismo nombre, se agrega un número.</p>
    <input type="text" v-model="patron" placeholder="{nombre}_{documento}">

    <p class="radios">
      <label><input type="radio" value="original" v-model="formato"> {{ analizado.tipo.toUpperCase() }}</label>
      <label><input type="radio" value="pdf" v-model="formato" :disabled="!pdf"> PDF</label>
      <label><input type="radio" value="ambos" v-model="formato" :disabled="!pdf"> Ambos</label>
      <span v-if="!pdf" class="warn">(PDF no disponible: el servidor no tiene LibreOffice)</span>
    </p>

    <div v-if="formato !== 'original'" class="qrbox">
      <label class="chk"><input type="checkbox" v-model="qr.activo" @change="limpiarPrevia"> Incrustar un código QR en cada PDF</label>

      <template v-if="qr.activo">
        <p class="radios">
          <label><input type="radio" value="datos" v-model="qr.modo" @change="limpiarPrevia"> Datos del documento</label>
          <label><input type="radio" value="texto" v-model="qr.modo" @change="limpiarPrevia"> Texto o enlace</label>
        </p>
        <p v-if="qr.modo === 'datos'" class="hint">
          El QR llevará: <b>{{ columnasQR.join(", ") || "(ninguna columna conectada)" }}</b>. Sale sin tildes para que cualquier lector lo muestre igual.
        </p>
        <template v-else>
          <p class="hint">Escribe el texto o enlace. Usa columnas entre llaves, por ejemplo <code>https://colegio.edu.bo/verificar/{{ "{" + (analizado.columnas[0] || "Documento") + "}" }}</code>. En enlaces, los valores se codifican solos.</p>
          <input type="text" v-model="qr.texto" placeholder="https://…/{Documento}" @input="limpiarPrevia">
        </template>

        <div class="grid3">
          <label>Posición
            <select v-model="qr.posicion" @change="limpiarPrevia">
              <option value="inferior-derecha">Abajo a la derecha</option>
              <option value="inferior-izquierda">Abajo a la izquierda</option>
              <option value="superior-derecha">Arriba a la derecha</option>
              <option value="superior-izquierda">Arriba a la izquierda</option>
            </select></label>
          <label>Tamaño (cm)
            <input type="number" min="1" max="10" step="0.5" v-model.number="qr.tamanoCm" @input="limpiarPrevia"></label>
          <label>Página
            <select v-model="qr.pagina" @change="limpiarPrevia">
              <option value="primera">Primera</option>
              <option value="ultima">Última</option>
            </select></label>
        </div>

      </template>
    </div>

    <div v-if="formato !== 'original'" class="qrbox">
      <p class="hint" style="margin-bottom: 6px"><b>¿Cómo quieres los PDF?</b></p>
      <select v-model="unir">
        <option value="no">Un PDF por cada documento</option>
        <option value="solo">Un solo PDF con todos (para imprimir de una vez)</option>
        <option value="ambos">Los dos: sueltos y un PDF con todos</option>
      </select>
      <p v-if="unir !== 'no'" class="hint" style="margin: 6px 0 0">Saldrá <code>TODOS_LOS_DOCUMENTOS.pdf</code> con los documentos en orden, uno tras otro.</p>
    </div>

    <div class="qrbox">
      <p class="hint" style="margin-bottom: 6px"><b>Vista previa</b> — revisa cualquier documento antes de generar el lote (siempre en PDF{{ qr.activo && formato !== 'original' ? ", con el QR" : "" }}).</p>
      <div v-if="pdf" class="previa-barra">
        <button class="sec mini" :disabled="cargandoPrevia || previaNum <= 1" title="Documento anterior" @click="verPrevia(previaNum - 1)">◀</button>
        <label>Documento
          <input type="number" min="1" :max="docsEnTotal" v-model.number="previaNum" style="width: 90px" @keyup.enter="verPrevia()"></label>
        <span class="hint" style="margin: 0">de {{ docsEnTotal }}</span>
        <button class="sec mini" :disabled="cargandoPrevia || previaNum >= docsEnTotal" title="Documento siguiente" @click="verPrevia(previaNum + 1)">▶</button>
        <button class="sec" :disabled="cargandoPrevia || faltaAgrupar" @click="verPrevia()">{{ cargandoPrevia ? "Preparando…" : "Ver vista previa" }}</button>
      </div>
      <p v-else class="warn">La vista previa necesita LibreOffice en el servidor.</p>
      <div v-if="errorPrevia" class="err">{{ errorPrevia }}</div>
      <p v-if="previaUrl" class="hint"><a :href="previaUrl" target="_blank" rel="noopener">Abrir la vista previa en otra pestaña</a> (útil si tu navegador no muestra PDF aquí).</p>
      <iframe v-if="previaUrl" :src="previaUrl" class="previa" title="Vista previa del documento"></iframe>
    </div>

    <div class="qrbox">
      <p class="hint" style="margin-bottom: 6px"><b>Revisión</b> — busca problemas en <i>todos</i> los documentos sin generar nada (campos vacíos, datos que no calzan con un formato, nombres repetidos, QR muy largo).</p>
      <button class="sec" :disabled="revisando || faltaAgrupar || seleccionInvalida" @click="revisar">{{ revisando ? "Revisando…" : "🔍 Revisar antes de generar" }}</button>
      <div v-if="errorRevision" class="err">{{ errorRevision }}</div>
      <div v-if="revision" class="revision">
        <p v-if="!revision.conError && !revision.conAviso && !revision.globales.length" class="ok-rev">✅ Todo en orden: los {{ revision.total }} documentos están listos para generar.</p>
        <p v-else class="hint" style="margin: 10px 0 4px">
          De {{ revision.total }} documentos:
          <b>{{ revision.listos }}</b> sin errores<span v-if="revision.conError"> · <b class="mal">❌ {{ revision.conError }} con error</b></span><span v-if="revision.conAviso"> · ⚠️ {{ revision.conAviso }} con avisos</span>.
        </p>
        <p v-for="g in revision.globales" :key="g" class="warn">⚠️ {{ g }}</p>
        <div v-if="revision.problemas.length" class="log" style="max-height: 220px">
          <div v-for="(p, k) in revision.problemas" :key="k" :class="['linea', p.nivel]">
            <span class="ico">{{ p.nivel === "error" ? "❌" : "⚠️" }}</span>
            <span>Documento {{ p.num }} (fila {{ p.fila }}) — {{ p.texto }}</span>
          </div>
          <p v-if="revision.ocultos" class="hint" style="margin: 6px 0 0">… y {{ revision.ocultos }} problemas más.</p>
        </div>
        <p v-if="revision.conError" class="hint" style="margin: 6px 0 0">Los documentos con error no se generarán. Corrige tu hoja y vuelve a subirla, o genera igual: el informe los listará.</p>
      </div>
    </div>

    <button :disabled="generando || faltaAgrupar || seleccionInvalida" @click="generar">
      {{ generando ? "Generando…" : `Generar ${totalDocs} ${totalDocs === 1 ? "documento" : "documentos"}` }}
    </button>
    <div v-if="errorGenerar" class="err">{{ errorGenerar }}</div>
    <PanelProgreso v-if="trabajo" />
  </section>
</template>

<style scoped>
.ok-rev { color: #166534; font-weight: 600; margin: 10px 0 0; }
.mal { color: #b91c1c; }
.previa-barra { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.previa-barra label { display: flex; align-items: center; gap: 6px; margin: 0; }
.mini { padding: 6px 10px; }
</style>
