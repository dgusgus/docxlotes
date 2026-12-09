// Revisión previa: recorre el lote COMPLETO sin generar nada y avisa de lo que saldría mal.
// Por qué: generar 500 PDF toma minutos; descubrir un problema antes cuesta milisegundos.
import { nombreArchivo, valoresDeFila } from "./engine.js";
import { aplicarFormatos } from "./formatos.js";
import { textoQR } from "./qr.js";

const MAX_LISTA = 200; // con lotes enormes y un error repetido, solo se listan los primeros

export function revisarLote({ s, grupos, numeros, filaDe, mapa, fijos = {}, marcasFecha = {}, patron, qr, colsQr }) {
  const problemas = [];
  const globales = [];
  const conError = new Set(), conAviso = new Set();

  // Variables sin ningún origen: saldrán vacías en TODOS los documentos
  for (const v of Object.keys(mapa))
    if (!mapa[v] && !(v in fijos)) globales.push(`«${v}» no tiene columna ni texto fijo: quedará vacía en todos los documentos.`);

  const usados = new Set();
  grupos.forEach((filas, i) => {
    const num = numeros?.[i] ?? i + 1, fila = filaDe(filas[0]);
    const agregar = (nivel, texto) => {
      problemas.push({ num, fila, nivel, texto });
      (nivel === "error" ? conError : conAviso).add(num);
    };
    const valores = valoresDeFila(filas[0], mapa, fijos, marcasFecha);

    const vacios = Object.entries(mapa)
      .filter(([v, col]) => (col || v in fijos) && !s.enBucle.includes(v) && !String(valores[v] ?? "").trim())
      .map(([v]) => v);
    if (vacios.length) agregar("aviso", `Campos vacíos: ${vacios.join(", ")}`);

    // Formatos que fallarían: [[monto | letras]] con monto «abc», fecha que no existe…
    for (const [v, cadenas] of Object.entries(s.formatos ?? {})) {
      const datos = s.enBucle.includes(v) ? filas.map((f) => valoresDeFila(f, mapa, fijos, marcasFecha)[v]) : [valores[v]];
      for (const cadena of cadenas) {
        for (const dato of datos) {
          try { aplicarFormatos(dato, cadena); }
          catch (e) { agregar("error", `[[${v} | ${cadena.join(" | ")}]]: ${e.message}`); break; }
        }
      }
    }

    // Nombre de archivo repetido (se guarda con _2, _3…, pero conviene saberlo)
    const base = nombreArchivo(patron, filas[0], num - 1, new Set());
    const nombre = nombreArchivo(patron, filas[0], num - 1, usados);
    if (nombre !== base) agregar("aviso", `Nombre repetido «${base}»: se guardará como «${nombre}»`);

    if (qr) {
      try { textoQR(qr, filas[0], colsQr); }
      catch (e) { agregar("error", `QR: ${e.message}`); }
    }
  });

  problemas.sort((a, b) => a.num - b.num || (a.nivel === "error" ? -1 : 1));
  const total = grupos.length;
  return {
    total, conError: conError.size, conAviso: [...conAviso].filter((n) => !conError.has(n)).length,
    listos: total - conError.size, globales,
    numerosConError: [...conError].sort((a, b) => a - b),
    problemas: problemas.slice(0, MAX_LISTA), ocultos: Math.max(0, problemas.length - MAX_LISTA),
  };
}
