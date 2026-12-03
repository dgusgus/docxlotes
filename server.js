// API: 1) /api/analizar  sube plantilla + datos y devuelve variables, columnas y mapeo sugerido
//      2) /api/generar   recibe el mapeo y devuelve un ZIP con todos los documentos
// Los archivos se guardan en memoria/temporal solo mientras dura la sesión (1 h).
import express from "express";
import multer from "multer";
import archiver from "archiver";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  tipoPlantilla, variablesDePlantilla, leerDatos, autoMapear,
  generarUno, convertirAPdf, libreOfficeDisponible, nombreArchivo,
} from "./src/engine.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });
const MAX_FILAS = 2000;

const sesiones = new Map(); // id -> { plantilla, tipo, datos, expira }
setInterval(() => {
  const ahora = Date.now();
  for (const [id, s] of sesiones) if (s.expira < ahora) sesiones.delete(id);
}, 60_000).unref();

app.use(express.json({ limit: "2mb" }));
app.use("/vendor/vue.js", (_req, res) => res.sendFile(join(__dirname, "node_modules/vue/dist/vue.global.prod.js")));
app.use(express.static(join(__dirname, "public")));

// multer entrega los nombres en latin1; los pasamos a UTF-8 (tildes, ñ)
const nombreReal = (f) => Buffer.from(f.originalname, "latin1").toString("utf8");

app.get("/api/estado", async (_req, res) => {
  res.json({ pdf: await libreOfficeDisponible() });
});

app.post("/api/analizar", upload.fields([{ name: "plantilla", maxCount: 1 }, { name: "datos", maxCount: 1 }]),
  async (req, res) => {
    try {
      const fp = req.files?.plantilla?.[0];
      const fd = req.files?.datos?.[0];
      if (!fp || !fd) return res.status(400).json({ error: "Faltan la plantilla o el archivo de datos" });

      const tipo = tipoPlantilla(nombreReal(fp));
      const variables = await variablesDePlantilla(fp.buffer, tipo);
      if (!variables.length)
        return res.status(400).json({ error: "No encontré variables. Escribe los campos así: [[nombre]]" });

      const datos = await leerDatos(fd.buffer, nombreReal(fd), req.body.hoja);
      if (!datos.filas.length) return res.status(400).json({ error: "El archivo de datos no tiene filas" });
      if (datos.filas.length > MAX_FILAS)
        return res.status(400).json({ error: `Máximo ${MAX_FILAS} filas por lote` });

      const id = randomUUID();
      sesiones.set(id, { plantilla: fp.buffer, tipo, datos, expira: Date.now() + 3600_000 });
      res.json({
        id, tipo, variables,
        columnas: datos.columnas, hojas: datos.hojas, hoja: datos.hoja,
        total: datos.filas.length,
        muestra: datos.filas.slice(0, 3),
        mapa: autoMapear(variables, datos.columnas),
      });
    } catch (e) {
      res.status(400).json({ error: "No pude leer los archivos: " + e.message });
    }
  });

app.post("/api/generar", async (req, res) => {
  try {
    const { id, mapa, patron = "", formato = "original" } = req.body;
    const s = sesiones.get(id);
    if (!s) return res.status(404).json({ error: "La sesión expiró, vuelve a subir los archivos" });

    const usados = new Set();
    let archivos = [];
    for (const [i, fila] of s.datos.filas.entries()) {
      const valores = {};
      for (const [variable, columna] of Object.entries(mapa)) valores[variable] = columna ? fila[columna] ?? "" : "";
      const buffer = await generarUno(s.plantilla, s.tipo, valores);
      archivos.push({ nombre: `${nombreArchivo(patron, fila, i, usados)}.${s.tipo}`, buffer });
    }

    let salida = archivos;
    if (formato === "pdf" || formato === "ambos") {
      if (!(await libreOfficeDisponible()))
        return res.status(400).json({ error: "El servidor no tiene LibreOffice instalado para generar PDF" });
      const pdfs = await convertirAPdf(archivos);
      salida = formato === "pdf" ? pdfs : [...archivos, ...pdfs];
    }

    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", 'attachment; filename="documentos.zip"');
    const zip = archiver("zip", { zlib: { level: 6 } });
    zip.on("error", () => res.destroy());
    zip.pipe(res);
    for (const a of salida) zip.append(a.buffer, { name: a.nombre });
    await zip.finalize();
  } catch (e) {
    if (!res.headersSent) {
      // docxtemplater entrega errores detallados (qué etiqueta está mal escrita)
      const detalle = e.properties?.errors?.map((x) => x.message).join("; ");
      res.status(500).json({ error: "Error generando: " + (detalle || e.message) });
    }
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Listo en http://localhost:${PORT}`));
