// Prueba del QR: genera PDFs, los convierte a imagen y ESCANEA el QR con un lector real (jsQR).
import { readFile, mkdtemp, writeFile } from "node:fs/promises";
import { spawn, execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert";
import { PNG } from "pngjs";
import jsQR from "jsqr";

const PORT = 3996, base = `http://localhost:${PORT}`;
const srv = spawn("node", ["server.js"], { env: { ...process.env, PORT }, stdio: "pipe" });
await new Promise((r) => srv.stdout.on("data", r));

const analizar = async (plantilla, datos) => {
  const fd = new FormData();
  fd.append("plantilla", new Blob([await readFile(`test/fixtures/${plantilla}`)]), plantilla);
  fd.append("datos", new Blob([await readFile(`test/fixtures/${datos}`)]), datos);
  return (await fetch(`${base}/api/analizar`, { method: "POST", body: fd })).json();
};
const post = (ruta, body) => fetch(`${base}${ruta}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Guarda el PDF, lo pasa a PNG (200 dpi) y devuelve el QR leído + su centro relativo a la página */
async function escanear(pdfBuf, pagina = 1) {
  const dir = await mkdtemp(join(tmpdir(), "qr-"));
  await writeFile(join(dir, "d.pdf"), pdfBuf);
  execFileSync("pdftoppm", ["-r", "200", "-png", "-f", String(pagina), "-l", String(pagina), join(dir, "d.pdf"), join(dir, "p")]);
  const png = PNG.sync.read(await readFile(execFileSync("sh", ["-c", `ls ${dir}/p*.png`]).toString().trim()));
  const q = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  if (!q) return null;
  const c = q.location;
  const cx = (c.topLeftCorner.x + c.bottomRightCorner.x) / 2 / png.width;
  const cy = (c.topLeftCorner.y + c.bottomRightCorner.y) / 2 / png.height;
  return { texto: q.data, cx, cy };
}
async function pdfsDelZip(resp) {
  assert(resp.ok, await resp.clone().text());
  const dir = await mkdtemp(join(tmpdir(), "z-"));
  await writeFile(join(dir, "o.zip"), Buffer.from(await resp.arrayBuffer()));
  execFileSync("unzip", ["-q", join(dir, "o.zip"), "-d", dir]);
  const nombres = execFileSync("sh", ["-c", `cd ${dir} && ls *.pdf`]).toString().trim().split("\n");
  return Promise.all(nombres.map(async (n) => ({ n, buf: await readFile(join(dir, n)) })));
}

try {
  const a = await analizar("plantilla.docx", "datos.xlsx");

  // 1) Modo «datos»: lee el QR y compara el texto (sin tildes, sin la variable sin columna)
  let pdfs = await pdfsDelZip(await post("/api/generar", { id: a.id, mapa: a.mapa, patron: "{Nombre Completo}_{Cargo}",
    formato: "pdf", qr: { activo: true, modo: "datos", posicion: "inferior-derecha", tamanoCm: 3 } }));
  const maria = pdfs.find((p) => p.n.startsWith("Maria_Perez_Nandu_Tecnico"));
  let q = await escanear(maria.buf);
  console.log("1) QR datos ->", JSON.stringify(q.texto));
  assert(q.texto.includes("NOMBRE COMPLETO: Maria Perez Nandu") && q.texto.includes("DOCUMENTO: 1234567"));
  assert(!/INEXISTENTE/i.test(q.texto) && !/[^\x00-\x7F]/.test(q.texto));
  assert(q.cx > 0.5 && q.cy > 0.5, "debe estar abajo a la derecha");
  assert.strictEqual(pdfs.length, 3);

  // 2) Posiciones: las 4 esquinas
  const esperado = { "superior-izquierda": [0, 0], "superior-derecha": [1, 0], "inferior-izquierda": [0, 1], "inferior-derecha": [1, 1] };
  for (const [pos, [ex, ey]] of Object.entries(esperado)) {
    const r = await post("/api/previa", { id: a.id, mapa: a.mapa, patron: "x", qr: { activo: true, modo: "datos", posicion: pos, tamanoCm: 3 } });
    const s = await escanear(Buffer.from(await r.arrayBuffer()));
    assert((s.cx > 0.5) === !!ex && (s.cy > 0.5) === !!ey, `posición ${pos}: cx=${s.cx.toFixed(2)} cy=${s.cy.toFixed(2)}`);
  }
  console.log("2) las 4 esquinas OK");

  // 3) Modo «texto» con enlace: los valores se codifican para URL
  const r3 = await post("/api/previa", { id: a.id, mapa: a.mapa, patron: "x",
    qr: { activo: true, modo: "texto", texto: "https://colegio.edu.bo/verificar/{Documento}?n={Nombre Completo}", tamanoCm: 3 } });
  q = await escanear(Buffer.from(await r3.arrayBuffer()));
  console.log("3) QR enlace ->", q.texto);
  assert.strictEqual(q.texto, "https://colegio.edu.bo/verificar/1234567?n=Mar%C3%ADa%20P%C3%A9rez%20%C3%91and%C3%BA");

  // 4) Con listas: el QR lleva alumno y curso, pero NO materia/nota/docente (cambian por fila)
  const b = await analizar("boletin.docx", "notas.xlsx");
  const r4 = await post("/api/previa", { id: b.id, mapa: b.mapa, patron: "x", agruparPor: "Alumno",
    qr: { activo: true, modo: "datos", tamanoCm: 3 } });
  q = await escanear(Buffer.from(await r4.arrayBuffer()));
  console.log("4) QR boletín ->", JSON.stringify(q.texto));
  assert(q.texto.includes("ALUMNO: Ana Rios") && q.texto.includes("CURSO: 3ro A"));
  assert(!/MATERIA|NOTA|DOCENTE/.test(q.texto));

  // 5) Errores claros
  for (const [qr, formato, esperaRx] of [
    [{ activo: true, modo: "datos" }, "original", /solo se incrusta en PDF/],
    [{ activo: true, modo: "datos", tamanoCm: 50 }, "pdf", /entre 1 y 10 cm/],
    [{ activo: true, modo: "texto", texto: "  " }, "pdf", /Escribe el texto/],
    [{ activo: true, modo: "texto", texto: "x".repeat(1500) }, "pdf", /muy largo/],
    [{ activo: true, modo: "datos", posicion: "centro" }, "pdf", /Posición/],
  ]) {
    const r = await post("/api/generar", { id: a.id, mapa: a.mapa, patron: "x", formato, qr });
    const j = await r.json();
    assert.strictEqual(r.status, 400, JSON.stringify(j)); assert(esperaRx.test(j.error), j.error);
  }
  console.log("5) errores claros OK");

  // 6) Sin QR, el PDF sigue saliendo sin imagen de QR
  pdfs = await pdfsDelZip(await post("/api/generar", { id: a.id, mapa: a.mapa, patron: "{Nombre Completo}", formato: "pdf" }));
  assert.strictEqual(await escanear(pdfs[0].buf), null);
  console.log("6) sin QR no se agrega ninguno OK");
} finally { srv.kill(); }
