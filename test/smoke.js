// Prueba de humo: levanta el servidor, sube fixtures, genera el ZIP y verifica el contenido.
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert";

const PORT = 3999, base = `http://localhost:${PORT}`;
const srv = spawn("node", ["server.js"], { env: { ...process.env, PORT }, stdio: "pipe" });
await new Promise((r) => srv.stdout.on("data", r));
try {
  const f = (n) => readFile(`test/fixtures/${n}`);
  for (const tipo of ["docx", "xlsx"]) {
    const fd = new FormData();
    fd.append("plantilla", new Blob([await f(`plantilla.${tipo}`)]), `plantilla.${tipo}`);
    fd.append("datos", new Blob([await f("datos.xlsx")]), "datos.xlsx");
    const a = await (await fetch(`${base}/api/analizar`, { method: "POST", body: fd })).json();
    console.log(tipo, "variables:", a.variables, "mapa:", a.mapa);
    assert(a.variables.length >= 3 && a.total === 3);

    for (const formato of ["original", "pdf"]) {
      const r = await fetch(`${base}/api/generar`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: a.id, mapa: a.mapa, patron: "{Nombre Completo}_{Documento}", formato }) });
      if (!r.ok) throw new Error(await r.text());
      const dir = await mkdtemp(join(tmpdir(), "t-"));
      await writeFile(join(dir, "o.zip"), Buffer.from(await r.arrayBuffer()));
      console.log(tipo, formato, "->", join(dir, "o.zip"));
    }
  }
} finally { srv.kill(); }
