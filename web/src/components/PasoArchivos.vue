<script setup>
import { useLote } from "../useLote.js";

const { fuente, plantilla, datos, sheetUrl, claveArchivos, cuentaServicio, tieneDatos, leyendo, errorLeer, reiniciar, leer } = useLote();

const elegirPlantilla = (e) => { plantilla.value = e.target.files[0]; reiniciar(); };
const elegirDatos = (e) => { datos.value = e.target.files[0]; reiniciar(); };
</script>

<template>
  <section class="card">
    <h2><span class="step">1</span>Plantilla y datos</h2>
    <p class="hint">Plantilla: Word (.docx) o Excel (.xlsx) con marcas como <code>[[nombre]]</code>. Datos: Excel, CSV o Google Sheets, con los nombres de columna en la primera fila.</p>

    <p class="radios">
      <label><input type="radio" value="archivo" v-model="fuente" @change="reiniciar"> Subir archivo de datos</label>
      <label><input type="radio" value="sheets" v-model="fuente" @change="reiniciar"> Google Sheets (enlace)</label>
    </p>

    <div class="row">
      <label class="file" :class="{ ok: plantilla }">
        <input :key="claveArchivos" type="file" accept=".docx,.xlsx" @change="elegirPlantilla">
        <b>{{ plantilla ? plantilla.name : "Plantilla (.docx / .xlsx)" }}</b><span>Clic para elegir</span>
      </label>

      <label v-if="fuente === 'archivo'" class="file" :class="{ ok: datos }">
        <input :key="claveArchivos" type="file" accept=".xlsx,.csv" @change="elegirDatos">
        <b>{{ datos ? datos.name : "Datos (.xlsx / .csv)" }}</b><span>Clic para elegir</span>
      </label>
      <div v-else>
        <input type="text" v-model.trim="sheetUrl" placeholder="https://docs.google.com/spreadsheets/d/…" @input="reiniciar">
        <p class="hint" style="margin-top: 8px">
          Comparte la hoja como «Cualquier persona con el enlace» (lector)<span v-if="cuentaServicio">, o con <code>{{ cuentaServicio }}</code> si es privada</span>.
          Para elegir otra pestaña, copia el enlace estando en ella.
        </p>
      </div>
    </div>

    <p><button :disabled="!plantilla || !tieneDatos || leyendo" @click="leer">{{ leyendo ? "Leyendo…" : "Leer datos" }}</button></p>
    <div v-if="errorLeer" class="err">{{ errorLeer }}</div>
  </section>
</template>
