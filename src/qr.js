// QR incrustado en PDF. Portado de qrStamper.ts del CLI (pdf-lib + qrcode) y generalizado:
// el contenido del QR sale de TUS columnas, ya no de una lista fija de campos.
import { PDFDocument, pushGraphicsState, popGraphicsState, setFillingRgbColor, rectangle, fill } from "pdf-lib";
import QRCode from "qrcode";
import { ErrorUsuario } from "./errores.js";

const PT_POR_CM = 28.3465; // 1 cm ≈ 28.35 puntos PDF
export const POSICIONES = ["superior-derecha", "superior-izquierda", "inferior-derecha", "inferior-izquierda"];
const MAX_TEXTO = 1200; // con corrección «M» caben ~2000 bytes; dejamos margen

/** Quita tildes y no-ASCII: asi cualquier lector QR muestra el texto igual (sin «letras chinas») */
export function sinTildes(t) {
  return String(t).normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/Ñ/g, "N").replace(/ñ/g, "n").replace(/[^\x00-\x7F]/g, "");
}

/** Valida y completa las opciones que llegan del navegador (nunca confiamos en ellas). */
export function opcionesQR(q = {}) {
  const modo = q.modo === "texto" ? "texto" : "datos";
  const tamanoCm = Number(q.tamanoCm ?? 3);
  if (!(tamanoCm >= 1 && tamanoCm <= 10)) throw new ErrorUsuario("El tamaño del QR debe estar entre 1 y 10 cm");
  const posicion = q.posicion ?? "inferior-derecha";
  if (!POSICIONES.includes(posicion)) throw new ErrorUsuario("Posición de QR no válida");
  let pagina = q.pagina ?? "primera";
  if (pagina !== "primera" && pagina !== "ultima") {
    pagina = Number(pagina);
    if (!Number.isInteger(pagina) || pagina < 1) throw new ErrorUsuario("Página de QR no válida");
  }
  const texto = String(q.texto ?? "");
  if (modo === "texto" && !texto.trim()) throw new ErrorUsuario("Escribe el texto o enlace que irá en el QR");
  return { modo, texto, tamanoCm, posicion, pagina, margenPt: 20 };
}

/**
 * Texto que se codifica en el QR para un documento.
 *  - modo «datos»: líneas «COLUMNA: valor» con las columnas indicadas (las propias del documento).
 *  - modo «texto»: tu plantilla con {Columna}. Si empieza con http(s)://, los valores se
 *    codifican para URL (espacios, tildes…) para que el enlace no se rompa.
 */
export function textoQR(op, fila, columnas) {
  let t;
  if (op.modo === "texto") {
    const esUrl = /^https?:\/\//i.test(op.texto.trim());
    t = op.texto.replace(/\{([^}]+)\}/g, (_, c) => {
      const v = String(fila[c] ?? "").trim();
      return esUrl ? encodeURIComponent(v) : v;
    });
  } else {
    t = columnas
      .filter((c) => String(fila[c] ?? "").trim())
      .map((c) => `${sinTildes(c).toUpperCase()}: ${sinTildes(fila[c]).trim()}`)
      .join("\n");
  }
  if (!t.trim()) throw new ErrorUsuario("El QR quedó vacío: revisa las columnas o el texto del QR");
  if (Buffer.byteLength(t) > MAX_TEXTO)
    throw new ErrorUsuario(`El contenido del QR es muy largo (${Buffer.byteLength(t)} bytes, máximo ${MAX_TEXTO}). Usa menos columnas o un enlace corto.`);
  return t;
}

function coordenadas(posicion, tam, margen, ancho, alto) {
  switch (posicion) {
    case "inferior-izquierda": return { x: margen, y: margen };
    case "superior-derecha": return { x: ancho - tam - margen, y: alto - tam - margen };
    case "superior-izquierda": return { x: margen, y: alto - tam - margen };
    default: return { x: ancho - tam - margen, y: margen }; // inferior-derecha
  }
}

const ZONA_SILENCIO = 2; // módulos blancos alrededor del QR (el estándar pide 4; con 2 lo leen todos y ocupa menos)

/**
 * Dibuja el QR sobre una página del PDF y devuelve el PDF nuevo.
 * El QR se dibuja como VECTOR (cuadritos negros), no como imagen: es ~10 veces más rápido que
 * generar y embeber un PNG por documento (medido: ~99 ms → ~10 ms), pesa menos y no se pixela al imprimir.
 */
export async function estamparQR(pdfBuffer, texto, op) {
  const pdf = await PDFDocument.load(pdfBuffer);
  const paginas = pdf.getPages();
  if (!paginas.length) throw new Error("El PDF no tiene páginas");

  const i = op.pagina === "primera" ? 0
    : op.pagina === "ultima" ? paginas.length - 1
    : Math.min(op.pagina - 1, paginas.length - 1);
  const pagina = paginas[i];
  const { width, height } = pagina.getSize();

  const qr = QRCode.create(texto.normalize("NFC"), { errorCorrectionLevel: "M" });
  const n = qr.modules.size;
  const total = n + 2 * ZONA_SILENCIO;
  const tam = op.tamanoCm * PT_POR_CM;
  const m = tam / total; // tamaño de cada cuadrito en puntos
  const { x, y } = coordenadas(op.posicion, tam, op.margenPt, width, height);

  // Un solo relleno para todos los cuadritos: así no quedan líneas finas entre ellos en ningún visor.
  const ops = [pushGraphicsState(), setFillingRgbColor(1, 1, 1), rectangle(x, y, tam, tam), fill(), setFillingRgbColor(0, 0, 0)];
  for (let r = 0; r < n; r++) {
    let c = 0;
    while (c < n) {
      if (!qr.modules.get(r, c)) { c++; continue; }
      const ini = c;
      while (c < n && qr.modules.get(r, c)) c++; // junta cuadritos negros seguidos en una sola barra
      ops.push(rectangle(x + (ini + ZONA_SILENCIO) * m, y + tam - (r + ZONA_SILENCIO + 1) * m, (c - ini) * m, m));
    }
  }
  ops.push(fill(), popGraphicsState());
  pagina.pushOperators(...ops);
  return Buffer.from(await pdf.save());
}
