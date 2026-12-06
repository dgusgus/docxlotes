// Prueba de textos fijos ({hoy}, {Columna}) y de selección de filas (50-150, 99…), con filas en blanco en medio.
import { readFile, writeFile, mkdtemp } from "node:fs/promises";
import { spawn, execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert";
import ExcelJS from "exceljs";

const PORT = 3991, base = `http://localhost:${PORT}`;
const srv = spawn("node", ["server.js"], { env: { ...process.env, PORT }, stdio: "pipe" });
await new Promise((r) => srv.stdout.on("data", r));
const json = (body) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// Datos: filas 2-5 y 7-12 (la 6 está EN BLANCO: la numeración debe seguir la hoja, no el orden)
const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("D");
ws.addRow(["Nombre Completo", "Documento", "Cargo", "Fecha Inicio", "Grupo"]);
for (let n = 2; n <= 12; n++) n === 6 ? ws.addRow([]) : ws.addRow([`Persona ${n}`, `D${n}`, "Cargo", "", "G1"]);
const datos = Buffer.from(await wb.xlsx.writeBuffer());

const texto = async (zipBuf, nombre) => {
  const d = await mkdtemp(join(tmpdir(), "p-")); await writeFile(join(d, "o.zip"), zipBuf);
  const lista = execFileSync("unzip", ["-Z1", join(d, "o.zip")]).toString().trim().split("\n");
  if (!nombre) return lista;
  execFileSync("unzip", ["-o", "-q", join(d, "o.zip"), nombre, "-d", d]);
  return execFileSync("unzip", ["-p", join(d, nombre), "word/document.xml"]).toString().replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
};

try {
  const fd = new FormData();
  fd.append("plantilla", new Blob([await readFile("test/fixtures/plantilla.docx")]), "plantilla.docx");
  fd.append("datos", new Blob([datos]), "datos.xlsx");
  const a = await (await fetch(`${base}/api/analizar`, { method: "POST", body: fd })).json();
  assert.strictEqual(a.total, 10);
  const gen = (extra) => fetch(`${base}/api/generar`, json({ id: a.id, mapa: { ...a.mapa }, patron: "{Documento}", formato: "original", ...extra }));
  const jr = async (r) => (await r.json()).error;

  // 1) Texto fijo con fecha de hoy y columna; la zona horaria cambia el día (UTC+14 vs UTC-11 difieren 1 día)
  const hoyEn = async (zona) => {
    const r = await gen({ fijos: { fecha_inicio: "Oruro, {hoy_largo} - {Nombre Completo}  {Cargo}" }, zona, seleccion: "2" });
    assert(r.ok, await r.clone().text());
    return texto(Buffer.from(await r.arrayBuffer()), "D3.docx");
  };
  const k = await hoyEn("Pacific/Kiritimati"), p = await hoyEn("Pacific/Pago_Pago");
  const f = (t) => t.match(/Oruro, (\d+ de \w+ de \d+) - Persona 3 Cargo/)?.[1];
  assert(f(k) && f(p), "el texto fijo no se aplicó: " + k);
  assert.notStrictEqual(f(k), f(p)); console.log("OK 1: zona horaria", f(k), "vs", f(p));

  // 2) Marca inexistente -> 400 con ayuda
  let r = await gen({ fijos: { fecha_inicio: "{fecha_loca}" } });
  assert.strictEqual(r.status, 400); console.log("OK 2:", await jr(r));

  // 3) Selección: rango, lista, abierto, y la fila en blanco (6) no cuenta
  const nombres = async (sel) => { const r = await gen({ seleccion: sel }); assert(r.ok, await r.clone().text()); return (await texto(Buffer.from(await r.arrayBuffer()))).filter((n) => n.endsWith(".docx")).sort(); };
  // documento k -> fila de la hoja: 1→2 2→3 3→4 4→5 5→7 (la 6 está en blanco) 6→8 7→9 8→10 9→11 10→12
  assert.deepStrictEqual(await nombres("5-8"), ["D10.docx", "D7.docx", "D8.docx", "D9.docx"]);
  assert.deepStrictEqual(await nombres("3, 9-10"), ["D11.docx", "D12.docx", "D4.docx"]);
  assert.deepStrictEqual(await nombres("9-"), ["D11.docx", "D12.docx"]);
  assert.deepStrictEqual(await nombres("1"), ["D2.docx"]);
  console.log("OK 3: selecciones con fila en blanco");

  // 4) Errores claros
  for (const [sel, rx] of [["0", /primer documento/], ["5-99", /no existe/], ["8-5", /al revés/], ["abc", /No entiendo/], ["11", /no existe/]]) {
    r = await gen({ seleccion: sel }); assert.strictEqual(r.status, 400);
    const e = await jr(r); assert(rx.test(e), `${sel}: ${e}`);
  }
  console.log("OK 4: errores de selección");

  // 5) /api/seleccion
  r = await fetch(`${base}/api/seleccion`, json({ id: a.id, seleccion: "1-10" }));
  assert.deepStrictEqual(await r.json(), { total: 10, de: 10 });
  r = await fetch(`${base}/api/seleccion`, json({ id: a.id, seleccion: "40" }));
  assert.strictEqual(r.status, 400); console.log("OK 5:", await jr(r));

  // 6) Texto fijo vacío => aviso en el informe (no error)
  r = await gen({ fijos: { cargo: "{Fecha Inicio}" }, seleccion: "2" });
  assert(r.ok);
  const d6 = await mkdtemp(join(tmpdir(), "p-")); await writeFile(join(d6, "o.zip"), Buffer.from(await r.arrayBuffer()));
  const informe = execFileSync("unzip", ["-p", join(d6, "o.zip"), "INFORME.txt"]).toString();
  assert(/Documento 2 \(fila 3.*Campos vacíos: cargo/.test(informe), informe); console.log("OK 6: aviso por texto fijo vacío");
  console.log("TODO OK");
} finally { srv.kill(); }
