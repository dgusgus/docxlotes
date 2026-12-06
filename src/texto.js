// Textos fijos con marcas: «Oruro, {hoy_largo}», «{Nombre} {Apellido1}».
// Módulo PURO (sin nada de Node): lo usan el servidor (para generar) y el navegador (para mostrar
// el ejemplo en pantalla), así lo que ves en el ejemplo es exactamente lo que sale en el documento.

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** Marcas de fecha disponibles (se muestran como ayuda en pantalla) */
export const MARCAS_FECHA = [
  { marca: "{hoy}", ejemplo: "05/12/2026", ayuda: "Fecha de hoy, corta" },
  { marca: "{hoy_largo}", ejemplo: "5 de diciembre de 2026", ayuda: "Fecha de hoy, larga" },
  { marca: "{anio}", ejemplo: "2026", ayuda: "Año actual" },
];
export const NOMBRES_MARCAS = MARCAS_FECHA.map((m) => m.marca.slice(1, -1));

/**
 * Día, mes y año de hoy EN LA ZONA HORARIA DE LA PERSONA (no la del servidor).
 * Importa: a las 21:00 en La Paz un servidor en UTC ya está en «mañana».
 */
export function fechaDe(zona, ahora = new Date()) {
  const formato = (timeZone) =>
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(ahora);
  let partes;
  try { partes = formato(zona || undefined); }
  catch { partes = formato(undefined); } // zona inválida: se usa la del equipo
  const n = (tipo) => Number(partes.find((p) => p.type === tipo).value);
  return { dia: n("day"), mes: n("month"), anio: n("year") };
}

export function marcasDeFecha({ dia, mes, anio }) {
  return {
    hoy: `${String(dia).padStart(2, "0")}/${String(mes).padStart(2, "0")}/${anio}`,
    hoy_largo: `${dia} de ${MESES[mes - 1]} de ${anio}`,
    anio: String(anio),
  };
}

const MARCA = /\{([^{}]+)\}/g;

/** Nombres entre llaves que aparecen en el texto (sin repetir) */
export function marcasDe(texto) {
  return [...new Set([...String(texto).matchAll(MARCA)].map((m) => m[1].trim()))];
}

/**
 * Reemplaza {marca} por su valor. Una marca de fecha gana sobre una columna del mismo nombre.
 * Si una marca no existe se deja tal cual (el servidor la rechaza antes de generar).
 * Al final se limpian espacios dobles y de los bordes: «{Nombre} {Apellido2}» con apellido vacío no deja huecos.
 */
export function aplicarTexto(texto, fila, marcasFecha) {
  return String(texto)
    .replace(MARCA, (tal_cual, nombre) => {
      const n = nombre.trim();
      if (Object.hasOwn(marcasFecha, n)) return marcasFecha[n];
      if (fila && Object.hasOwn(fila, n)) return String(fila[n] ?? "").trim();
      return tal_cual;
    })
    .replace(/[ \t]+/g, " ")
    .trim();
}
