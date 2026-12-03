// Fuente de datos: Google Sheets.
// Dos caminos, el servidor elige solo:
//  A) Hoja pública ("cualquier persona con el enlace"): descarga el CSV. No necesita credenciales.
//  B) Hoja privada: si hay cuenta de servicio configurada (GOOGLE_SERVICE_ACCOUNT_JSON),
//     usa la API de Sheets; la hoja debe compartirse con el client_email de esa cuenta.
// Seguridad: NUNCA se llama a la URL que escribe el usuario; solo se extrae el ID y se
// construye una URL propia hacia Google (evita que el servidor sea usado para pedir otras direcciones).
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { leerDatos, datosDesdeMatriz } from "./engine.js";

const EXPORT_BASE = process.env.SHEETS_EXPORT_BASE || "https://docs.google.com";
const API_BASE = process.env.SHEETS_API_BASE || "https://sheets.googleapis.com";
const TOKEN_URL = process.env.OAUTH_TOKEN_URL || "https://oauth2.googleapis.com/token";

export function parsearEnlace(texto) {
  const m = String(texto).trim().match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/);
  if (!m) throw new Error("No parece un enlace de Google Sheets (https://docs.google.com/spreadsheets/d/…)");
  const gid = String(texto).match(/[#?&]gid=(\d+)/)?.[1];
  return { id: m[1], gid };
}

function cuentaServicio() {
  const ruta = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!ruta) return null;
  try { return JSON.parse(readFileSync(ruta, "utf8")); } catch { return null; }
}

export function emailCuentaServicio() {
  return cuentaServicio()?.client_email ?? null; // el correo no es secreto; la clave privada nunca sale
}

const b64 = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");

async function tokenDeAcceso(cuenta) {
  const ahora = Math.floor(Date.now() / 1000);
  const cuerpo = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({
    iss: cuenta.client_email,
    scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
    aud: TOKEN_URL, iat: ahora, exp: ahora + 3600,
  })}`;
  const firma = createSign("RSA-SHA256").update(cuerpo).sign(cuenta.private_key, "base64url");
  const r = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${cuerpo}.${firma}`,
    }),
  });
  if (!r.ok) throw new Error("Google rechazó la cuenta de servicio");
  return (await r.json()).access_token;
}

async function viaApi(id, gid, cuenta) {
  const token = await tokenDeAcceso(cuenta);
  const h = { Authorization: `Bearer ${token}` };
  const meta = await fetch(`${API_BASE}/v4/spreadsheets/${id}?fields=sheets.properties`, { headers: h });
  if (meta.status === 403 || meta.status === 404)
    throw new Error(`No tengo acceso a esa hoja. Compártela con ${cuenta.client_email}`);
  if (!meta.ok) throw new Error("Error de Google al leer la hoja");
  const hojas = (await meta.json()).sheets.map((s) => s.properties);
  const hoja = (gid && hojas.find((s) => String(s.sheetId) === gid)) || hojas[0];
  const r = await fetch(`${API_BASE}/v4/spreadsheets/${id}/values/${encodeURIComponent(`'${hoja.title.replace(/'/g, "''")}'`)}?valueRenderOption=FORMATTED_VALUE`,
    { headers: h });
  if (!r.ok) throw new Error("Error de Google al leer los valores");
  const datos = datosDesdeMatriz((await r.json()).values ?? []);
  return { ...datos, hojas: hojas.map((s) => s.title), hoja: hoja.title };
}

async function viaCsv(id, gid) {
  const url = `${EXPORT_BASE}/spreadsheets/d/${id}/export?format=csv${gid ? `&gid=${gid}` : ""}`;
  const r = await fetch(url, { redirect: "follow" });
  const tipo = r.headers.get("content-type") || "";
  // Si la hoja es privada, Google responde con una página de inicio de sesión (HTML), no un CSV
  if (!r.ok || tipo.includes("text/html"))
    throw new Error("No pude leer la hoja. Compártela como «Cualquier persona con el enlace» (lector)" +
      (emailCuentaServicio() ? ` o con ${emailCuentaServicio()}` : ""));
  return leerDatos(Buffer.from(await r.arrayBuffer()), "hoja.csv");
}

export async function leerGoogleSheet(enlace) {
  const { id, gid } = parsearEnlace(enlace);
  const cuenta = cuentaServicio();
  if (cuenta) {
    try { return await viaApi(id, gid, cuenta); }
    catch (e) {
      // Si la API no tiene acceso pero la hoja es pública, el CSV todavía puede funcionar
      if (!/Compártela con/.test(e.message)) throw e;
      try { return await viaCsv(id, gid); } catch { throw e; }
    }
  }
  return viaCsv(id, gid);
}
