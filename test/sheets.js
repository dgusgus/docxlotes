// Prueba de la fuente Google Sheets contra un "Google" simulado (sin red real).
import http from "node:http";
import assert from "node:assert";
import { generateKeyPairSync, createVerify } from "node:crypto";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const cred = join(tmpdir(), "fake-sa.json");
writeFileSync(cred, JSON.stringify({
  client_email: "bot@proyecto.iam.gserviceaccount.com",
  private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
}));

let privada = false, jwtValido = false;
const mock = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === `/spreadsheets/d/${ID}/export`) {            // CSV público
    if (privada) { res.setHeader("Content-Type", "text/html"); return res.end("<html>login</html>"); }
    res.setHeader("Content-Type", "text/csv");
    return res.end(`Nombre,Fecha\n"Pérez, María",01/04/2026\nJosé,02/04/2026\n`);
  }
  if (u.pathname === "/token") {                                    // OAuth de la cuenta de servicio
    let b = ""; req.on("data", (d) => (b += d)).on("end", () => {
      const [h, p, sig] = new URLSearchParams(b).get("assertion").split(".");
      jwtValido = createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, sig, "base64url")
        && JSON.parse(Buffer.from(p, "base64url")).iss === "bot@proyecto.iam.gserviceaccount.com";
      res.end(JSON.stringify({ access_token: "tok" }));
    }); return;
  }
  if (req.headers.authorization !== "Bearer tok") { res.statusCode = 403; return res.end("{}"); }
  if (u.pathname === `/v4/spreadsheets/${ID}`)
    return res.end(JSON.stringify({ sheets: [{ properties: { sheetId: 0, title: "Alumnos" } }, { properties: { sheetId: 55, title: "Notas" } }] }));
  if (u.pathname.startsWith(`/v4/spreadsheets/${ID}/values/`)) {
    const hoja = decodeURIComponent(u.pathname.split("/values/")[1]);
    return res.end(JSON.stringify({ values: [["Hoja", "Valor"], [hoja, "ok"]] }));
  }
  res.statusCode = 404; res.end();
});
await new Promise((r) => mock.listen(0, r));
const base = `http://localhost:${mock.address().port}`;
Object.assign(process.env, { SHEETS_EXPORT_BASE: base, SHEETS_API_BASE: base, OAUTH_TOKEN_URL: `${base}/token` });

const { leerGoogleSheet, parsearEnlace } = await import("../src/sheets.js");
const enlace = `https://docs.google.com/spreadsheets/d/${ID}/edit?usp=sharing#gid=55`;

// 0) Enlaces inválidos / intento de apuntar a otro servidor
assert.deepStrictEqual(parsearEnlace(enlace), { id: ID, gid: "55" });
for (const mala of ["http://169.254.169.254/latest", "https://evil.com/spreadsheets/d/" + ID, "hola"])
  assert.throws(() => parsearEnlace(mala), /Google Sheets/);

// 1) Hoja pública por CSV (coma dentro de comillas, tildes)
let d = await leerGoogleSheet(enlace);
assert.deepStrictEqual(d.columnas, ["Nombre", "Fecha"]);
assert.strictEqual(d.filas[0].Nombre, "Pérez, María"); assert.strictEqual(d.filas.length, 2);
console.log("OK 1 CSV público");

// 2) Hoja privada sin cuenta de servicio -> error claro
privada = true;
await assert.rejects(leerGoogleSheet(enlace), /Cualquier persona con el enlace/);
console.log("OK 2 hoja privada -> mensaje claro");

// 3) Con cuenta de servicio: usa la API, JWT bien firmado, respeta la pestaña (gid=55 -> "Notas")
process.env.GOOGLE_SERVICE_ACCOUNT_JSON = cred;
d = await leerGoogleSheet(enlace);
assert(jwtValido, "JWT mal firmado");
assert.strictEqual(d.hoja, "Notas"); assert.strictEqual(d.filas[0].Hoja, "'Notas'");
console.log("OK 3 cuenta de servicio (JWT firmado, pestaña correcta)");
mock.close();
