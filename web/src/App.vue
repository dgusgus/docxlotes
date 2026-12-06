<script setup>
import { onMounted } from "vue";
import { useLote } from "./useLote.js";
import PasoArchivos from "./components/PasoArchivos.vue";
import PasoMapeo from "./components/PasoMapeo.vue";
import PasoSalida from "./components/PasoSalida.vue";

const { analizado, generando, nuevoLote, cargarEstado } = useLote();
onMounted(cargarEstado);
</script>

<template>
  <main>
    <h1>Documentos por Lotes</h1>
    <p class="sub">Sube tu plantilla con variables <code>[[nombre]]</code> y tu hoja de datos. Se genera un documento por cada fila.</p>
    <PasoArchivos />
    <template v-if="analizado">
      <PasoMapeo />
      <PasoSalida />
      <p class="limpiar">
        <button class="sec" :disabled="generando" :title="generando ? 'Espera a que termine o cancela el lote' : ''" @click="nuevoLote">🧹 Limpiar y empezar otro lote</button>
      </p>
    </template>
  </main>
</template>
