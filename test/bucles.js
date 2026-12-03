// Prueba de listas: 5 filas (3 de Ana, 2 de Luis) -> 2 boletines, con una fila de tabla por materia.
import { readFile, writeFile, mkdtemp } from "node:fs/promises";
import { spawn, execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert";

const PORT = 3997, base = `http://localhost:${PORT}`;
const srv = spawn("node", ["server.js"], { env: { ...process.env, PORT }, stdio: "pipe" });
await new Promise((r) => srv.stdout.on("data", r));
const post = (body) => fetch(`${base}/api/generar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
try {
  const fd = new FormData();
  fd.append("plantilla", new Blob([await readFile("test/fixtures/boletin.docx")]), "boletin.docx");
  fd.append("datos", new Blob([await readFile("test/fixtures/notas.xlsx")]), "notas.xlsx");
  const a = await (await fetch(`${base}/api/analizar`, { method: "POST", body: fd })).json();
  console.log("variables:", a.variables, "bucles:", a.bucles, "unicos:", a.unicos.Alumno);
  assert.deepStrictEqual(a.bucles, ["materias"]);
  assert(!a.variables.some((v) => /[#/]/.test(v)), "no debe tratar #materias como variable");
  assert.strictEqual(a.unicos.Alumno, 2);

  // 1) Sin elegir columna de agrupación -> error claro
  let r = await post({ id: a.id, mapa: a.mapa, patron: "{Alumno}" });
  assert.strictEqual(r.status, 400); console.log("OK 1:", (await r.json()).error);

  // 2) Agrupando por Alumno -> 2 documentos
  r = await post({ id: a.id, mapa: a.mapa, patron: "{Alumno}", agruparPor: "Alumno" });
  assert(r.ok, await r.clone().text());
  const dir = await mkdtemp(join(tmpdir(), "b-"));
  await writeFile(join(dir, "o.zip"), Buffer.from(await r.arrayBuffer()));
  console.log("zip:", join(dir, "o.zip"));
} finally { srv.kill(); }
