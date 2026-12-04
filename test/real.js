// Prueba con la plantilla REAL del colegio (carta de adjudicación). Se omite si el archivo no está,
// porque no se comparte con el proyecto (test/fixtures/real/ está en .gitignore).
import { readFile, mkdtemp, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawn, execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert";

const RUTA = "test/fixtures/real/carta_adjudicacion.docx";
if (!existsSync(RUTA)) { console.log("real: omitida (no está", RUTA + ")"); process.exit(0); }

const PORT = 3992, base = `http://localhost:${PORT}`;
const srv = spawn("node", ["server.js"], { env: { ...process.env, PORT }, stdio: "pipe" });
await new Promise((r) => srv.stdout.on("data", r));
try {
  const csv = ["Grupo,Nombre,Apellido1,Apellido2,Documento,Cargo",
    "G1,Ana María,Ríos,Soto,4000001,Técnico de Apoyo Electoral",
    "G1,Luis,Quispe,,4000002,Monitor"].join("\n");   // Luis no tiene apellido2
  const fd = new FormData();
  fd.append("plantilla", new Blob([await readFile(RUTA)]), "carta.docx");
  fd.append("datos", new Blob([csv]), "datos.csv");
  const a = await (await fetch(`${base}/api/analizar`, { method: "POST", body: fd })).json();
  assert.deepStrictEqual(a.variables.sort(), ["apellido1", "apellido2", "cargo", "documento", "nombre"]);
  assert(Object.values(a.mapa).every(Boolean), "las 5 variables deben emparejarse solas con las columnas");

  const { trabajo } = await (await fetch(`${base}/api/trabajos`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: a.id, mapa: a.mapa, patron: "{Documento}", formato: "original" }) })).json();
  let j; do { await new Promise((r) => setTimeout(r, 150)); j = await (await fetch(`${base}/api/trabajos/${trabajo}`)).json(); } while (j.estado === "en_curso");
  assert.deepStrictEqual([j.estado, j.ok, j.errores, j.avisos], ["terminado", 2, 0, 1]);   // 1 aviso: apellido2 vacío

  const dir = await mkdtemp(join(tmpdir(), "r-"));
  await writeFile(join(dir, "o.zip"), Buffer.from(await (await fetch(`${base}/api/trabajos/${trabajo}/zip`)).arrayBuffer()));
  // El .docx está dentro del ZIP: primero se saca, y luego se lee su document.xml
  const texto = async (n) => {
    await writeFile(join(dir, n), execFileSync("unzip", ["-p", join(dir, "o.zip"), n], { maxBuffer: 1 << 26 }));
    return execFileSync("unzip", ["-p", join(dir, n), "word/document.xml"], { maxBuffer: 1 << 26 }).toString().replace(/<[^>]+>/g, "");
  };
  const ana = await texto("4000001.docx");
  assert(ana.includes("Técnico de Apoyo Electoral") && ana.includes("Ana María Ríos Soto") && ana.includes("4000001"));
  assert(!ana.includes("[["), "no debe quedar ninguna variable sin reemplazar");
  console.log("real: carta de adjudicación OK (2 documentos, 1 aviso por apellido2 vacío, sin variables sin reemplazar)");
} finally { srv.kill(); }
