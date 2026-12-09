// Elegir qué documentos generar: «50-150», «99», «1-10, 25, 99, 120-130», «500-» (hasta el final).
// Los números son los de la LISTA DE DOCUMENTOS: el 1 es el primero, el 2 el segundo… hasta el total.
// No importa en qué fila de Excel empiecen tus datos (ni si hay filas en blanco): la persona cuenta
// documentos, no filas. Módulo PURO (sin Node).

/**
 * @returns una función (numeroDeDocumento) => boolean
 * @throws Error con un mensaje claro para la persona
 */
export function parsearSeleccion(texto, total) {
  const donde = `Hay ${total} documento${total === 1 ? "" : "s"} (del 1 al ${total}).`;
  const partes = String(texto).split(/[,;\n]/).map((p) => p.trim()).filter(Boolean);
  if (!partes.length) throw new Error("Escribe cuáles quieres. Ejemplos: 50-150 · 99 · 1-10, 25, 99");

  const rangos = [];
  for (const p of partes) {
    let a, b, m;
    if ((m = p.match(/^(\d+)$/))) a = b = Number(m[1]);
    else if ((m = p.match(/^(\d+)\s*(?:-|–|—|a|al|hasta)\s*(\d+)$/i))) { a = Number(m[1]); b = Number(m[2]); }
    else if ((m = p.match(/^(\d+)\s*(?:-|–|—)$/))) { a = Number(m[1]); b = total; } // «500-»: hasta el final
    else throw new Error(`No entiendo «${p}». Usa números y rangos separados por comas: 50-150, 99`);

    if (a < 1) throw new Error(`El primer documento es el 1. ${donde}`);
    if (a > total || b > total) throw new Error(`El documento ${Math.max(a, b)} no existe. ${donde}`);
    if (a > b) throw new Error(`El rango ${a}-${b} está al revés. Escríbelo de menor a mayor: ${b}-${a}`);
    rangos.push([a, b]);
  }
  return (n) => rangos.some(([a, b]) => n >= a && n <= b);
}

/** [3, 7, 8, 9, 12] → «3, 7-9, 12» (para pegarlo en «Solo algunos») */
export function comprimirNumeros(numeros) {
  const n = [...new Set(numeros)].sort((a, b) => a - b);
  const partes = [];
  for (let i = 0; i < n.length; i++) {
    let j = i;
    while (j + 1 < n.length && n[j + 1] === n[j] + 1) j++;
    partes.push(j > i ? `${n[i]}-${n[j]}` : String(n[i]));
    i = j;
  }
  return partes.join(", ");
}
