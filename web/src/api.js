// Todas las llamadas al servidor en un solo lugar.
async function leerJson(r) {
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
  return j;
}

export const estado = () => fetch("/api/estado").then(leerJson);

export const analizar = (formData) =>
  fetch("/api/analizar", { method: "POST", body: formData }).then(leerJson);

// ---- Trabajos en segundo plano (el servidor genera y la pantalla pregunta cómo va) ----
export const iniciarTrabajo = (payload) =>
  fetch("/api/trabajos", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  }).then(leerJson);

export const consultarTrabajo = (id, desde) =>
  fetch(`/api/trabajos/${id}?desde=${desde}`).then(leerJson);

export const cancelarTrabajo = (id) =>
  fetch(`/api/trabajos/${id}`, { method: "DELETE" }).then(leerJson);

export const urlZip = (id) => `/api/trabajos/${id}/zip`;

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

/** ¿Es válida esta selección de filas? Devuelve { total, de } o lanza el motivo. */
export const validarSeleccion = (payload) =>
  fetch("/api/seleccion", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  }).then(leerJson);

/** Revisa el lote sin generarlo: devuelve problemas por documento. */
export const revisar = (payload) =>
  fetch("/api/revisar", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  }).then(leerJson);
