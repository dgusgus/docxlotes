// Prueba de la pantalla de progreso (API de trabajos): avance, errores por documento, avisos,
// informe dentro del ZIP, cancelación, parada automática y límite de lotes simultáneos.
import { readFile, mkdtemp, writeFile } from "node:fs/promises";
import { spawn, execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert";

const PORT = 3993, base = `http://localhost:${PORT}`;
const srv = spawn("node", ["server.js"], { env: { ...process.env, PORT }, stdio: "pipe" });
await new Promise((r) => srv.stdout.on("data", r));

const json = (ruta, body, method = "POST") => fetch(base + ruta, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
async function analizar(csv, plantilla = "plantilla.docx") {
  const fd = new FormData();
  fd.append("plantilla", new Blob([await readFile(`test/fixtures/${plantilla}`)]), plantilla.split("/").pop());
  fd.append("datos", new Blob([csv]), "datos.csv");
  return (await fetch(`${base}/api/analizar`, { method: "POST", body: fd })).json();
}
async function esperar(trabajo, { alAvance } = {}) {
  let desde = 0; const eventos = []; const porcentajes = [];
  for (;;) {
    const j = await (await fetch(`${base}/api/trabajos/${trabajo}?desde=${desde}`)).json();
    eventos.push(...j.eventos); desde = j.siguiente; porcentajes.push(j.porcentaje);
    if (alAvance) await alAvance(j);
    if (j.estado !== "en_curso") return { ...j, eventos, porcentajes };
    await new Promise((r) => setTimeout(r, 150));
  }
}
const cab = "Nombre Completo,Documento,Cargo,Fecha Inicio,Grupo";
const fila = (i, doc = 1000 + i, cargo = "Técnico") => `Persona ${i},${doc},${cargo},01/04/2026,G1`;

try {
  // ---------- A) 10 documentos: 1 con campo vacío (aviso), 1 con QR que no cabe (error) ----------
  const filas = Array.from({ length: 10 }, (_, i) => fila(i + 1));
  filas[1] = fila(2, "");                       // fila 3 de la hoja: Documento vacío -> AVISO
  filas[3] = fila(4, 1004, "x".repeat(1500));   // fila 5 de la hoja: demasiado para un QR -> ERROR
  const a = await analizar([cab, ...filas].join("\n"));
  const r0 = await json("/api/trabajos", { id: a.id, mapa: a.mapa, patron: "{Nombre Completo}", formato: "pdf", qr: { activo: true, modo: "datos" } });
  assert.strictEqual(r0.status, 202);
  const { trabajo } = await r0.json();
  const j = await esperar(trabajo);
  console.log("A) estado:", j.estado, `| ok=${j.ok} errores=${j.errores} avisos=${j.avisos} | ${j.porcentajes.at(-1)}%`);
  assert.strictEqual(j.estado, "terminado");
  assert.deepStrictEqual([j.ok, j.errores, j.avisos], [9, 1, 1]);
  assert(j.porcentajes.every((p, i) => i === 0 || p >= j.porcentajes[i - 1]), "el progreso no debe retroceder");
  assert.strictEqual(j.porcentajes.at(-1), 100);
  const docs = j.eventos.filter((e) => e.tipo === "doc");
  assert.strictEqual(docs.length, 10, "un evento final por documento");
  assert(docs.every((e) => e.nombre.endsWith(".pdf")), "en salida PDF, la pantalla muestra nombres .pdf");
  const err = docs.find((e) => e.estado === "error");
  assert.strictEqual(err.fila, 5); assert(/muy largo/.test(err.mensaje) && err.causa, JSON.stringify(err));
  const av = docs.find((e) => e.avisos?.length);
  assert.strictEqual(av.fila, 3); assert(/Documento|documento/.test(av.avisos[0]));
  assert(j.eventos.some((e) => e.tipo === "fase" && /PDF/.test(e.texto)));
  console.log("   error:", err.mensaje.slice(0, 60) + "… | causa:", err.causa.slice(0, 50) + "…");
  console.log("   aviso:", av.avisos[0]);

  const z = await fetch(`${base}/api/trabajos/${trabajo}/zip`);
  assert(z.ok);
  const dir = await mkdtemp(join(tmpdir(), "p-"));
  await writeFile(join(dir, "o.zip"), Buffer.from(await z.arrayBuffer()));
  const lista = execFileSync("unzip", ["-Z1", join(dir, "o.zip")]).toString().trim().split("\n");
  assert.strictEqual(lista.filter((n) => n.endsWith(".pdf")).length, 9);
  assert(lista.includes("INFORME.txt") && !lista.includes("Persona_4.pdf"));
  const informe = execFileSync("unzip", ["-p", join(dir, "o.zip"), "INFORME.txt"]).toString();
  assert(/Fila 5 de la hoja/.test(informe) && /Fila 3 de la hoja/.test(informe) && /Qué pudo pasar/.test(informe));
  console.log("   ZIP: 9 PDF + INFORME.txt (menciona fila 3 y fila 5)");

  // ---------- B) Solo Word, sin QR: termina sin informe si todo está bien ----------
  const b = await analizar([cab, fila(1), fila(2), fila(3)].join("\n"));
  const jb = await esperar((await (await json("/api/trabajos", { id: b.id, mapa: b.mapa, patron: "{Nombre Completo}", formato: "original" })).json()).trabajo);
  assert.deepStrictEqual([jb.estado, jb.ok, jb.errores, jb.avisos], ["terminado", 3, 0, 0]);
  console.log("B) solo Word: 3 ok, sin informe OK");

  // ---------- C) Cancelar un lote grande ----------
  const grande = [cab, ...Array.from({ length: 300 }, (_, i) => fila(i + 1))].join("\n");
  const c = await analizar(grande);
  const { trabajo: tc } = await (await json("/api/trabajos", { id: c.id, mapa: c.mapa, patron: "{Documento}", formato: "pdf" })).json();
  let cancelado = false;
  const jc = await esperar(tc, { alAvance: async (x) => { if (!cancelado && x.porcentaje >= 20) { cancelado = true; await json(`/api/trabajos/${tc}`, null, "DELETE"); } } });
  console.log(`C) cancelado a ~20%: estado=${jc.estado}, procesados=${jc.eventos.filter((e) => e.tipo === "doc").length} de 300`);
  assert.strictEqual(jc.estado, "cancelado");
  assert.strictEqual((await fetch(`${base}/api/trabajos/${tc}/zip`)).status, 404);

  // ---------- D) Si los primeros documentos fallan igual, se detiene solo ----------
  const d = await analizar([cab, ...Array.from({ length: 10 }, (_, i) => fila(i + 1))].join("\n"));
  const jd = await esperar((await (await json("/api/trabajos", { id: d.id, mapa: d.mapa, patron: "{Documento}", formato: "pdf", qr: { activo: true, modo: "texto", texto: "x".repeat(1500) } })).json()).trabajo);
  console.log("D) parada automática:", jd.estado, "->", jd.error.slice(0, 70) + "…");
  assert.strictEqual(jd.estado, "fallido"); assert(/Se detuvo/.test(jd.error));
  assert.strictEqual(jd.descarga, false);

  // ---------- E) Límite de lotes simultáneos + trabajo inexistente ----------
  const ids = [];
  for (let k = 0; k < 3; k++) {
    const e = await analizar(grande);
    const r = await json("/api/trabajos", { id: e.id, mapa: e.mapa, patron: "{Documento}", formato: "pdf" });
    if (r.status === 202) ids.push((await r.json()).trabajo); else { assert.strictEqual(r.status, 429); console.log("E) el 3.er lote simultáneo se rechaza (429):", (await r.json()).error); }
  }
  assert.strictEqual(ids.length, 2);
  // Con 2 lotes grandes corriendo, nunca debe haber más LibreOffice abiertos que el límite global
  const limite = Number((await (await fetch(`${base}/api/estado`)).json()).procesosPdf);
  let maximo = 0;
  for (let k = 0; k < 20; k++) {
    await new Promise((r) => setTimeout(r, 300));
    try { maximo = Math.max(maximo, Number(execFileSync("sh", ["-c", "pgrep -fc '[s]office\\.bin' || true"]).toString().trim())); } catch {}
  }
  console.log(`E2) LibreOffice simultáneos: máximo observado ${maximo} (límite global ${limite})`);
  assert(maximo >= 1 && maximo <= limite, `máximo ${maximo} > límite ${limite}`);
  for (const id of ids) await json(`/api/trabajos/${id}`, null, "DELETE");
  assert.strictEqual((await fetch(`${base}/api/trabajos/no-existe`)).status, 404);
  for (const id of ids) await esperar(id);
  console.log("F) trabajo inexistente -> 404 OK");
} finally { srv.kill(); }
