<script setup>
import { useLote } from "../useLote.js";

const { analizado, mapa } = useLote();
</script>

<template>
  <section class="card">
    <h2><span class="step">2</span>Conecta cada variable con una columna</h2>
    <p class="hint">Se emparejaron solas las que se llaman igual. Revisa las demás. Filas en tus datos: <b>{{ analizado.total }}</b>.</p>
    <table>
      <thead><tr><th>Variable en la plantilla</th><th>Columna de tus datos</th><th>Ejemplo (fila 1)</th></tr></thead>
      <tbody>
        <tr v-for="v in analizado.variables" :key="v">
          <td><code>[[{{ v }}]]</code></td>
          <td>
            <select v-model="mapa[v]">
              <option value="">— vacío —</option>
              <option v-for="c in analizado.columnas" :key="c" :value="c">{{ c }}</option>
            </select>
          </td>
          <td>
            {{ mapa[v] ? analizado.muestra[0][mapa[v]] : "" }}
            <div v-if="!mapa[v]" class="warn">Sin columna: quedará vacío</div>
          </td>
        </tr>
      </tbody>
    </table>
  </section>
</template>
