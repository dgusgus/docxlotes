// Formatos de variables, PDF único y vista previa de cualquier documento.
import { writeFile, mkdtemp } from "node:fs/promises";
import { spawn, execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert";
import PizZip from "pizzip";
import ExcelJS from "exceljs";
import { enteroALetras, aplicarFormatos, parsearExpresion } from "../src/formatos.js";

// ---- 1) Unitarias: números en letras (los casos que más se equivocan) ----
const L = (n) => enteroALetras(n, true);
assert.strictEqual(L(0), "cero"); assert.strictEqual(L(21), "veintiún"); assert.strictEqual(L(100), "cien");
assert.strictEqual(L(101), "ciento un"); assert.strictEqual(L(1000), "mil"); assert.strictEqual(L(21000), "veintiún mil");
assert.strictEqual(L(1000000), "un millón"); assert.strictEqual(L(2000000), "dos millones");
assert.strictEqual(L(1234567), "un millón doscientos treinta y cuatro mil quinientos sesenta y siete");
assert.strictEqual(aplicarFormatos("1234.5", ["letras"]), "mil doscientos treinta y cuatro 50/100 bolivianos");
assert.strictEqual(aplicarFormatos("1.234,50", ["letras"]), "mil doscientos treinta y cuatro 50/100 bolivianos");
assert.strictEqual(aplicarFormatos("1", ["letras"]), "un 00/100 boliviano");
assert.strictEqual(aplicarFormatos("21", ["numero_letras"]), "veintiuno");
assert.strictEqual(aplicarFormatos("1234.5", ["moneda"]), "1.234,50");
assert.strictEqual(aplicarFormatos("juan PEREZ de la cruz", ["titulo"]), "Juan Perez de la Cruz");
assert.strictEqual(aplicarFormatos("2026-12-05", ["fecha_larga"]), "5 de diciembre de 2026");
assert.strictEqual(aplicarFormatos("5/1/2026", ["fecha_corta"]), "05/01/2026");
assert.strictEqual(aplicarFormatos("ana", ["mayusculas"]), "ANA");
assert.strictEqual(aplicarFormatos("", ["letras"]), ""); // vacío se queda vacío
assert.throws(() => aplicarFormatos("31/02/2026", ["fecha_larga"]), /no es una fecha que exista/);
assert.throws(() => parsearExpresion("x | volar"), /no existe/);
console.log("OK 1: formatos (unidades)");

// ---- plantilla Word mínima con formatos ----
const z = new PizZip();
z.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
z.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
const plantilla = (cuerpo) => { const c = new PizZip(z.generate({ type: "nodebuffer" }));
  c.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${cuerpo}</w:t></w:r></w:p></w:body></w:document>`);
  return c.generate({ type: "nodebuffer" }); };
const buena = plantilla("Persona [[nombre | mayusculas]] — Son: [[monto | letras]] — Fecha: [[fecha | fecha_larga]]");

const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("D");
ws.addRow(["nombre", "monto", "fecha"]);
ws.addRows([["ana", "1234.5", "05/12/2026"], ["luis", "21", "2026-01-02"], ["carla", "abc", "01/01/2026"], ["dario", "1000000", "15/03/2026"]]);
const datos = Buffer.from(await wb.xlsx.writeBuffer());

const PORT = 3990, base = `http://localhost:${PORT}`;
const srv = spawn("node", ["server.js"], { env: { ...process.env, PORT }, stdio: "pipe" });
await new Promise((r) => srv.stdout.on("data", r));
const json = (b) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
const analizar = async (docx) => { const fd = new FormData();
  fd.append("plantilla", new Blob([docx]), "p.docx"); fd.append("datos", new Blob([datos]), "d.xlsx");
  return fetch(`${base}/api/analizar`, { method: "POST", body: fd }); };
const zipA = async (r) => { const d = await mkdtemp(join(tmpdir(), "f-")); await writeFile(join(d, "o.zip"), Buffer.from(await r.arrayBuffer())); return join(d, "o.zip"); };
const lista = (zip) => execFileSync("unzip", ["-Z1", zip]).toString().trim().split("\n");
const textoPdf = (buf) => { const d = join(tmpdir(), `x${Math.random()}.pdf`); execFileSync("sh", ["-c", `cat > ${d}`], { input: buf }); return execFileSync("pdftotext", ["-layout", d, "-"]).toString(); };

try {
  // ---- 2) Formato inexistente: se avisa al subir la plantilla ----
  let r = await analizar(plantilla("[[monto | volar]]"));
  assert.strictEqual(r.status, 400); const e2 = (await r.json()).error; assert(/formato «volar».*Disponibles/.test(e2), e2); console.log("OK 2:", e2);

  // ---- 3) Variables detectadas por su nombre base + generación con formatos y fila con dato malo ----
  const a = await (await analizar(buena)).json();
  assert.deepStrictEqual(a.variables, ["nombre", "monto", "fecha"]);
  const gen = (extra) => fetch(`${base}/api/generar`, json({ id: a.id, mapa: a.mapa, patron: "{nombre}", ...extra }));
  r = await gen({ formato: "original" });
  assert(r.ok, await r.clone().text());
  const zip = await zipA(r);
  assert.deepStrictEqual(lista(zip).sort(), ["INFORME.txt", "ana.docx", "dario.docx", "luis.docx"]); // carla falla: «abc» no es monto
  const xml = (n) => execFileSync("unzip", ["-p", zip, n, "word/document.xml"]).toString();
  const ana = execFileSync("sh", ["-c", `cd ${join(zip, "..")} && unzip -o -q o.zip ana.docx dario.docx && unzip -p ana.docx word/document.xml`]).toString();
  assert(/Persona ANA — Son: mil doscientos treinta y cuatro 50\/100 bolivianos — Fecha: 5 de diciembre de 2026/.test(ana), ana);
  const dario = execFileSync("sh", ["-c", `cd ${join(zip, "..")} && unzip -p dario.docx word/document.xml`]).toString();
  assert(/un millón 00\/100 bolivianos/.test(dario), dario);
  const informe = execFileSync("unzip", ["-p", zip, "INFORME.txt"]).toString();
  assert(/Documento 3 .*«abc» no es un monto válido/.test(informe) && /Corrige el dato en tu hoja/.test(informe), informe);
  console.log("OK 3: formatos en Word + error claro por dato inválido");

  // ---- 4) PDF único (necesita LibreOffice) ----
  r = await gen({ formato: "pdf", unir: "solo" });
  assert(r.ok, await r.clone().text());
  let z2 = await zipA(r);
  assert.deepStrictEqual(lista(z2).sort(), ["INFORME.txt", "TODOS_LOS_DOCUMENTOS.pdf"]);
  const unico = execFileSync("sh", ["-c", `cd ${join(z2, "..")} && unzip -o -q o.zip TODOS_LOS_DOCUMENTOS.pdf && pdftotext -layout TODOS_LOS_DOCUMENTOS.pdf -`]).toString();
  assert.strictEqual((unico.match(/Persona /g) || []).length, 3);
  assert(unico.indexOf("ANA") < unico.indexOf("LUIS") && unico.indexOf("LUIS") < unico.indexOf("DARIO"), "orden");
  r = await gen({ formato: "ambos", unir: "ambos" });
  z2 = await zipA(r);
  assert.deepStrictEqual(lista(z2).sort(), ["INFORME.txt", "TODOS_LOS_DOCUMENTOS.pdf", "ana.docx", "ana.pdf", "dario.docx", "dario.pdf", "luis.docx", "luis.pdf"].sort());
  r = await gen({ formato: "original", unir: "solo" }); // sin PDF, el «unir» se ignora
  assert(!lista(await zipA(r)).includes("TODOS_LOS_DOCUMENTOS.pdf"));
  console.log("OK 4: PDF único (solo / ambos / ignorado sin PDF)");

  // ---- 5) Vista previa de cualquier documento ----
  const previa = (documento, extra = {}) => fetch(`${base}/api/previa`, json({ id: a.id, mapa: a.mapa, patron: "{nombre}", documento, ...extra }));
  r = await previa(4); assert(r.ok, await r.clone().text());
  assert(/DARIO/.test(textoPdf(Buffer.from(await r.arrayBuffer()))));
  r = await previa(2, { seleccion: "4" }); // la previa ignora la selección
  assert(/LUIS/.test(textoPdf(Buffer.from(await r.arrayBuffer()))));
  r = await previa(3); assert.strictEqual(r.status, 400); console.log("   previa del documento con error:", (await r.json()).error);
  r = await previa(99); assert.strictEqual(r.status, 400); assert(/no existe/.test((await r.json()).error));
  console.log("OK 5: vista previa del documento 4 y 2, errores claros");
  console.log("TODO OK");
} finally { srv.kill(); }
