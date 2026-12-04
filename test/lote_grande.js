// Regresión: 300 documentos a PDF en un solo lote. Antes fallaba con 500 porque LibreOffice
// se saltaba archivos sin avisar (247 de 300). Ahora deben salir los 300.
import { spawn, execFileSync } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert";

const PORT = 3994, base = `http://localhost:${PORT}`, N = 300;
const srv = spawn("node", ["server.js"], { env: { ...process.env, PORT }, stdio: "pipe" });
await new Promise((r) => srv.stdout.on("data", r));
try {
  const csv = ["Nombre Completo,Documento,Cargo,Fecha Inicio,Grupo",
    ...Array.from({ length: N }, (_, i) => `Alumno ${i},${1000000 + i},Técnico,01/04/2026,G${i % 5}`)].join("\n");
  const fd = new FormData();
  fd.append("plantilla", new Blob([await readFile("test/fixtures/plantilla.docx")]), "plantilla.docx");
  fd.append("datos", new Blob([csv]), "datos.csv");
  const a = await (await fetch(`${base}/api/analizar`, { method: "POST", body: fd })).json();
  const t = Date.now();
  const r = await fetch(`${base}/api/generar`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: a.id, mapa: a.mapa, patron: "{Documento}", formato: "pdf" }) });
  if (!r.ok) throw new Error(await r.text());
  const dir = await mkdtemp(join(tmpdir(), "g-"));
  await writeFile(join(dir, "o.zip"), Buffer.from(await r.arrayBuffer()));
  const n = execFileSync("sh", ["-c", `unzip -Z1 ${dir}/o.zip | grep -c '\\.pdf$'`]).toString().trim();
  console.log(`lote grande: ${n} PDF en ${((Date.now() - t) / 1000).toFixed(1)} s`);
  assert.strictEqual(Number(n), N);
} finally { srv.kill(); }
