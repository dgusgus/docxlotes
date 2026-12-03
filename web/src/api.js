// Todas las llamadas al servidor en un solo lugar.
async function leerJson(r) {
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
  return j;
}

export const estado = () => fetch("/api/estado").then(leerJson);

export const analizar = (formData) =>
  fetch("/api/analizar", { method: "POST", body: formData }).then(leerJson);

/** Devuelve el ZIP como Blob. */
export async function generar(payload) {
  const r = await fetch("/api/generar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!r.ok) await leerJson(r); // lanza el error del servidor
  return r.blob();
}

/** Devuelve el PDF del primer documento (con QR) como Blob. */
export async function previa(payload) {
  const r = await fetch("/api/previa", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!r.ok) await leerJson(r);
  return r.blob();
}

export function descargar(blob, nombre) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  a.click();
  URL.revokeObjectURL(url);
}
