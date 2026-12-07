// Formatos para las variables de la plantilla: [[monto | letras]], [[nombre | mayusculas]], [[fecha | fecha_larga]].
// Se pueden encadenar: [[nombre | minusculas | titulo]]. Módulo PURO (sin Node), con pruebas en test/formatos.js.
//
// Por qué existe: así el Excel trae solo el dato crudo (1234.5, 05/12/2026, JUAN PEREZ) y el documento
// sale escrito como se ve en un trámite oficial, sin que nadie lo teclee a mano (la fuente de más errores).

export class ErrorFormato extends Error {
  constructor(msg) { super(msg); this.esFormato = true; }
}

// ---------- Números ----------

/** «1234.5», «1.234,50», «1,234.50», «1234,5» → 1234.5. Devuelve null si no es un número. */
export function aNumero(texto) {
  let t = String(texto ?? "").trim().replace(/\s+/g, "").replace(/^(bs\.?|\$)/i, "");
  if (!/^-?[\d.,]+$/.test(t)) return null;
  const punto = t.lastIndexOf("."), coma = t.lastIndexOf(",");
  if (punto >= 0 && coma >= 0) {
    // los dos aparecen: el que está más a la derecha es el decimal
    const dec = punto > coma ? "." : ",", mil = dec === "." ? "," : ".";
    t = t.split(mil).join("").replace(dec, ".");
  } else if (coma >= 0) {
    // solo coma: decimal si hay una sola y le siguen 1-2 dígitos («12,5»); si no, separador de miles
    t = t.split(",").length === 2 && /,\d{1,2}$/.test(t) ? t.replace(",", ".") : t.split(",").join("");
  } else if (punto >= 0) {
    // solo punto: miles si le siguen exactamente 3 dígitos («1.234», estilo boliviano); si no, decimal
    t = (t.match(/\./g).length > 1 || /\.\d{3}$/.test(t)) ? t.split(".").join("") : t;
  }
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const UNIDADES = ["cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce",
  "trece", "catorce", "quince", "dieciséis", "diecisiete", "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidós",
  "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve"];
const DECENAS = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
const CENTENAS = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos"];

/** 1-999. `apocope`: «uno» → «un» (un mil, veintiún mil, treinta y un millones) */
function menorMil(n, apocope) {
  if (n === 100) return "cien";
  const c = Math.floor(n / 100), r = n % 100;
  const partes = [];
  if (c) partes.push(CENTENAS[c]);
  if (r) partes.push(r < 30 ? UNIDADES[r] : DECENAS[Math.floor(r / 10)] + (r % 10 ? ` y ${UNIDADES[r % 10]}` : ""));
  let t = partes.join(" ");
  if (apocope) t = t.replace(/veintiuno$/, "veintiún").replace(/uno$/, "un");
  return t;
}

/** Entero 0 … 999 999 999 999 en letras */
export function enteroALetras(n, apocope = false) {
  if (!Number.isInteger(n) || n < 0 || n > 999_999_999_999) throw new ErrorFormato(`El número ${n} es demasiado grande para escribirlo en letras`);
  if (n === 0) return "cero";
  const millones = Math.floor(n / 1_000_000), miles = Math.floor((n % 1_000_000) / 1000), resto = n % 1000;
  const p = [];
  if (millones) p.push(millones === 1 ? "un millón" : `${enteroALetras(millones, true)} millones`);
  if (miles) p.push(miles === 1 ? "mil" : `${menorMil(miles, true)} mil`);
  if (resto) p.push(menorMil(resto, apocope));
  return p.join(" ");
}

/** «1234.5» → «mil doscientos treinta y cuatro 50/100 bolivianos» (así se escribe en cartas y contratos) */
function montoALetras(valor) {
  const n = aNumero(valor);
  if (n === null || n < 0) throw new ErrorFormato(`«${valor}» no es un monto válido para escribir en letras`);
  const centavos = Math.round(n * 100) % 100, entero = Math.floor(Math.round(n * 100) / 100);
  return `${enteroALetras(entero, true)} ${String(centavos).padStart(2, "0")}/100 ${entero === 1 ? "boliviano" : "bolivianos"}`;
}

function numeroALetras(valor) {
  const n = aNumero(valor);
  if (n === null || !Number.isInteger(n) || n < 0) throw new ErrorFormato(`«${valor}» no es un número entero válido para escribir en letras`);
  return enteroALetras(n);
}

/** 1234.5 → «1.234,50» (estilo boliviano) */
function moneda(valor) {
  const n = aNumero(valor);
  if (n === null) throw new ErrorFormato(`«${valor}» no es un número válido para dar formato de moneda`);
  const [e, d] = Math.abs(n).toFixed(2).split(".");
  return `${n < 0 ? "-" : ""}${e.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${d}`;
}

// ---------- Fechas ----------

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** «05/12/2026», «5-12-2026» o «2026-12-05» → { dia, mes, anio } */
function aFecha(valor) {
  const t = String(valor).trim();
  let m = t.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/), d, mes, a;
  if (m) [d, mes, a] = [+m[1], +m[2], +m[3]];
  else if ((m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) [a, mes, d] = [+m[1], +m[2], +m[3]];
  else throw new ErrorFormato(`«${valor}» no parece una fecha (usa dd/mm/aaaa)`);
  const f = new Date(Date.UTC(a, mes - 1, d));
  if (f.getUTCFullYear() !== a || f.getUTCMonth() !== mes - 1 || f.getUTCDate() !== d) throw new ErrorFormato(`«${valor}» no es una fecha que exista`);
  return { dia: d, mes, anio: a };
}
const fechaLarga = (v) => { const f = aFecha(v); return `${f.dia} de ${MESES[f.mes - 1]} de ${f.anio}`; };
const fechaCorta = (v) => { const f = aFecha(v); return `${String(f.dia).padStart(2, "0")}/${String(f.mes).padStart(2, "0")}/${f.anio}`; };

// ---------- Texto ----------

const MINUSCULAS = new Set(["de", "del", "la", "las", "los", "el", "y", "e", "en", "a", "con", "por", "para", "al"]);
const titulo = (v) => String(v).toLocaleLowerCase("es").split(/(\s+)/)
  .map((p, i, arr) => (/^\s+$/.test(p) || !p) ? p : (i > 0 && MINUSCULAS.has(p)) ? p : p[0].toLocaleUpperCase("es") + p.slice(1))
  .join("");

/** Los formatos disponibles. `ejemplo` se muestra como ayuda en pantalla. */
export const FORMATOS = {
  mayusculas:   { fn: (v) => String(v).toLocaleUpperCase("es"), ayuda: "JUAN PÉREZ", ejemplo: "[[nombre | mayusculas]]" },
  minusculas:   { fn: (v) => String(v).toLocaleLowerCase("es"), ayuda: "juan pérez", ejemplo: "[[nombre | minusculas]]" },
  titulo:       { fn: titulo, ayuda: "Juan Pérez de la Cruz", ejemplo: "[[nombre | titulo]]" },
  letras:       { fn: montoALetras, ayuda: "1234,5 → mil doscientos treinta y cuatro 50/100 bolivianos", ejemplo: "[[monto | letras]]" },
  numero_letras:{ fn: numeroALetras, ayuda: "25 → veinticinco", ejemplo: "[[cantidad | numero_letras]]" },
  moneda:       { fn: moneda, ayuda: "1234,5 → 1.234,50", ejemplo: "[[monto | moneda]]" },
  fecha_larga:  { fn: fechaLarga, ayuda: "05/12/2026 → 5 de diciembre de 2026", ejemplo: "[[fecha | fecha_larga]]" },
  fecha_corta:  { fn: fechaCorta, ayuda: "2026-12-05 → 05/12/2026", ejemplo: "[[fecha | fecha_corta]]" },
};
export const NOMBRES_FORMATOS = Object.keys(FORMATOS);

/**
 * «monto | letras | mayusculas» → { nombre: "monto", formatos: ["letras", "mayusculas"] }
 * @throws ErrorFormato si algún formato no existe (se avisa al subir la plantilla, no al generar)
 */
export function parsearExpresion(expr) {
  const [nombre, ...resto] = String(expr).split("|").map((p) => p.trim());
  const formatos = resto.filter(Boolean);
  for (const f of formatos)
    if (!FORMATOS[f])
      throw new ErrorFormato(`El formato «${f}» de [[${String(expr).trim()}]] no existe. Disponibles: ${NOMBRES_FORMATOS.join(", ")}`);
  return { nombre, formatos };
}

/** Aplica los formatos en orden. Un valor vacío se queda vacío (no se inventa un «cero»). */
export function aplicarFormatos(valor, formatos) {
  if (valor == null || !String(valor).trim()) return "";
  return formatos.reduce((v, f) => FORMATOS[f].fn(v), String(valor));
}
