<script setup>
import { computed } from "vue";
import { useLote, FIJO } from "../useLote.js";
import { MARCAS_FECHA, fechaDe, marcasDeFecha, aplicarTexto } from "../../../src/texto.js";

const { analizado, mapa, fijos } = useLote();

const hoy = marcasDeFecha(fechaDe(Intl.DateTimeFormat().resolvedOptions().timeZone));
const fila1 = computed(() => analizado.value.muestra[0]);
const ejemplo = (v) => mapa.value[v] === FIJO ? aplicarTexto(fijos.value[v] ?? "", fila1.value, hoy) : fila1.value[mapa.value[v]] ?? "";
const vacia = (v) => mapa.value[v] === FIJO ? !(fijos.value[v] ?? "").trim() : !mapa.value[v];
const agregar = (v, marca) => { fijos.value[v] = ((fijos.value[v] ?? "") + marca); };
</script>

<template>
  <section class="card">
    <h2><span class="step">2</span>Conecta cada variable con una columna</h2>
    <p class="hint">Se emparejaron solas las que se llaman igual. Revisa las demás. Filas en tus datos: <b>{{ analizado.total }}</b>.
      ¿Un dato igual para todos (como la fecha de hoy)? Elige <b>✏️ Escribir un texto fijo</b>.</p>
    <table>
      <thead><tr><th>Variable en la plantilla</th><th>Columna de tus datos</th><th>Ejemplo (documento 1)</th></tr></thead>
      <tbody>
        <tr v-for="v in analizado.variables" :key="v">
          <td><code>[[{{ v }}]]</code></td>
          <td>
            <select v-model="mapa[v]">
              <option value="">— vacío —</option>
              <option :value="FIJO">✏️ Escribir un texto fijo…</option>
              <option v-for="c in analizado.columnas" :key="c" :value="c">{{ c }}</option>
            </select>
            <template v-if="mapa[v] === FIJO">
              <input type="text" v-model="fijos[v]" placeholder="Ej: Oruro, {hoy_largo}" style="margin-top: 6px">
              <div class="chips-marca">
                <button v-for="m in MARCAS_FECHA" :key="m.marca" type="button" class="sec mini" :title="m.ayuda" @click="agregar(v, m.marca)">+ {{ m.marca }}</button>
              </div>
              <div class="hint" style="margin: 4px 0 0">También puedes usar columnas: <code>{{ "{" + (analizado.columnas[0] || "Nombre") + "}" }}</code></div>
            </template>
          </td>
          <td>
            {{ ejemplo(v) }}
            <div v-if="vacia(v)" class="warn">{{ mapa[v] === FIJO ? "Escribe el texto" : "Sin columna: quedará vacío" }}</div>
          </td>
        </tr>
      </tbody>
    </table>
  </section>
</template>

<style scoped>
.chips-marca { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
.mini { padding: 2px 8px; font-size: 12px; }
</style>
