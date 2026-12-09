// Revisión previa (/api/revisar) y números para reintentar.
import { spawn } from "node:child_process";
import assert from "node:assert";
import PizZip from "pizzip";
import ExcelJS from "exceljs";
import { comprimirNumeros } from "../src/seleccion.js";

// ---- 1) comprimirNumeros ----
assert.strictEqual(comprimirNumeros([3, 7, 8, 9, 12]), "3, 7-9, 12");
assert.strictEqual(comprimirNumeros([5]), "5");
assert.strictEqual(comprimirNumeros([9, 3, 4, 3]), "3-4, 9");
assert.strictEqual(comprimirNumeros([]), "");
console.log("OK 1: comprimirNumeros");

const z = new PizZip();
z.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
z.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
z.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>[[nombre]] [[monto | letras]] [[cargo]] [[sin_origen]]</w:t></w:r></w:p></w:body></w:document>`);
const plantilla = z.generate({ type: "nodebuffer" });

const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("D");
ws.addRow(["nombre", "monto", "cargo", "largo"]);
ws.addRows([
  ["ana", "100", "Jefa", "x"],
  ["luis", "abc", "Jefe", "x"],      // doc 2: monto inválido
  ["ana", "50", "", "x"],            // doc 3: nombre repetido + cargo vacío
  ["eva", "10", "Jefa", "y".repeat(1500)], // doc 4: QR demasiado largo
]);
const datos = Buffer.from(await wb.xlsx.writeBuffer());

const PORT = 3989, base = `http://localhost:${PORT}`;
const srv = spawn("node", ["server.js"], { env: { ...process.env, PORT }, stdio: "pipe" });
await new Promise((r) => srv.stdout.on("data", r));
const json = (b) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
try {
  const fd = new FormData();
  fd.append("plantilla", new Blob([plantilla]), "p.docx"); fd.append("datos", new Blob([datos]), "d.xlsx");
  const a = await (await fetch(`${base}/api/analizar`, { method: "POST", body: fd })).json();
  const mapa = { ...a.mapa, sin_origen: "" };
  const rev = async (extra = {}) => (await fetch(`${base}/api/revisar`, json({ id: a.id, mapa, patron: "{nombre}", ...extra }))).json();

  // ---- 2) Sin QR: formato inválido, vacío, nombre repetido, variable sin origen ----
  let r = await rev();
  assert.strictEqual(r.total, 4);
  assert(r.globales.some((g) => /sin_origen/.test(g)), JSON.stringify(r.globales));
  const de = (n) => r.problemas.filter((p) => p.num === n);
  assert(de(2).some((p) => p.nivel === "error" && /«abc» no es un monto/.test(p.texto)), JSON.stringify(de(2)));
  assert(de(3).some((p) => /Nombre repetido «ana».*ana_2/.test(p.texto)));
  assert(de(3).some((p) => /Campos vacíos: cargo/.test(p.texto)));
  assert.strictEqual(r.conError, 1); assert.deepStrictEqual(r.numerosConError, [2]); assert.strictEqual(r.listos, 3);
  assert.strictEqual(de(2)[0].fila, 3); // documento 2 = fila 3 de la hoja
  console.log("OK 2: vacíos, formato inválido, repetidos, sin origen");

  // ---- 3) Con QR de datos: el doc 4 se pasa de largo ----
  r = await rev({ formato: "pdf", qr: { activo: true, modo: "texto", texto: "{largo}" } });
  assert(r.problemas.some((p) => p.num === 4 && p.nivel === "error" && /QR.*muy largo/.test(p.texto)), JSON.stringify(r.problemas));
  assert.deepStrictEqual(r.numerosConError, [2, 4]);
  console.log("OK 3: QR demasiado largo detectado antes de generar");

  // ---- 4) Respeta «Solo algunos» y sus números de documento ----
  r = await rev({ seleccion: "3-4" });
  assert.strictEqual(r.total, 2); assert(r.problemas.every((p) => p.num >= 3));
  r = await rev({ seleccion: "9" }); assert(r.error && /no existe/.test(r.error));
  console.log("OK 4: revisión con selección");

  // ---- 5) Reintento: generar solo lo que falló, con los números comprimidos ----
  const gen = await fetch(`${base}/api/generar`, json({ id: a.id, mapa, patron: "{nombre}", seleccion: comprimirNumeros([1, 3, 4]) }));
  assert(gen.ok, await gen.clone().text());
  console.log("TODO OK");
} finally { srv.kill(); }
