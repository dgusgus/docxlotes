# Documentos por Lotes (MVP)

Subes una plantilla (.docx o .xlsx) con variables `[[nombre]]` y una hoja de datos (.xlsx o .csv).
Se genera un documento por fila, en un ZIP (Word/Excel, PDF o ambos).

## Estructura
    server.js, src/      API (Express): lee plantilla y datos, genera el ZIP
    web/                 Frontend (Vue 3 + Vite)
      src/App.vue          pantalla principal
      src/components/      PasoArchivos, PasoMapeo, PasoSalida (un componente por paso)
      src/useLote.js       estado compartido y acciones
      src/api.js           llamadas al servidor
    test/                pruebas (con archivos de ejemplo en test/fixtures)

## Usar
    pnpm install

    pnpm dev         # desarrollo: abre http://localhost:5173 (Vite + API con recarga automática)

    pnpm build       # producción: compila el frontend en web/dist
    pnpm start       # producción: http://localhost:3000 (Express sirve API y frontend)

    pnpm test        # pruebas del backend (Word, Excel, PDF, Google Sheets, listas, QR)

## Notas
- PDF (y por tanto el QR) necesita LibreOffice instalado en el equipo donde corre el servidor. Sin él, Word y Excel funcionan igual y la pantalla avisa «PDF no disponible».
  - Windows/Mac: se busca solo en la carpeta de instalación habitual (`C:\Program Files\LibreOffice`). Si lo instalaste en otro lado: `SOFFICE_PATH="D:\ruta\soffice.exe"` antes de arrancar.
  - Después de instalarlo, reinicia el servidor (`pnpm dev` o `pnpm start`) y recarga la página.
- Las variables no distinguen mayúsculas ni tildes al emparejarse con columnas ("Fecha Inicio" = [[fecha_inicio]]).
- Límite: 2000 filas por lote y 25 MB por archivo. Los archivos subidos viven 1 hora en memoria.
- Excel: se reemplazan variables en cualquier celda de texto; las imágenes/dibujos de la plantilla pueden perderse (limitación de exceljs).

## Google Sheets como fuente de datos
En el paso 1 elige «Google Sheets (enlace)» y pega el enlace de la hoja (si quieres otra pestaña, copia el enlace estando en ella: trae `#gid=…`).

- **Hoja pública** («Cualquier persona con el enlace», lector): no necesita configurar nada.
- **Hoja privada**: crea una cuenta de servicio en Google Cloud (API de Google Sheets habilitada), descarga su JSON y arranca así:

      GOOGLE_SERVICE_ACCOUNT_JSON=/ruta/segura/cuenta.json pnpm start

  Luego comparte la hoja (lector) con el `client_email` de ese JSON. La pantalla muestra ese correo.
- Nunca pongas el JSON dentro del proyecto ni lo subas a git.
- Seguridad: el servidor solo acepta enlaces `https://docs.google.com/spreadsheets/d/…` y arma él mismo la URL hacia Google.

## Listas dentro de un documento (bucles) — solo Word
Para un boletín con varias materias, tus datos tienen **una fila por materia** (Alumno, Materia, Nota…) y la plantilla repite una parte por cada fila.

- **Tabla:** en la fila de la tabla que quieres repetir, escribe `[[#materias]]` al inicio de la primera celda y `[[/materias]]` al final de la última celda. Las variables de esa fila (`[[materia]]`, `[[nota]]`) se repiten por cada materia.
- **Párrafos:** pon `[[#materias]]` en un párrafo antes y `[[/materias]]` en otro después.
- El nombre de la lista (`materias`) puede ser cualquiera.
- En el paso 3 elige «Agrupar por» la columna que junta las filas (p. ej. Alumno): 1 grupo = 1 documento. Los datos sueltos (`[[alumno]]`, `[[curso]]`) salen de la primera fila del grupo.
- Si hay filas sin valor en la columna de agrupación, se avisa en vez de omitirlas en silencio.

## QR en los PDF
En el paso 3, con salida PDF o Ambos, marca «Incrustar un código QR en cada PDF». El QR solo va en los PDF (los Word/Excel originales no lo llevan).

- **Datos del documento:** líneas `COLUMNA: valor` con las columnas conectadas en el paso 2. En documentos con listas se omiten las columnas que cambian por fila (materia, nota…). Sale sin tildes para que cualquier lector lo muestre igual.
- **Texto o enlace:** tú escribes el contenido con columnas entre llaves, por ejemplo `https://colegio.edu.bo/verificar/{Documento}`. En enlaces los valores se codifican solos (espacios, tildes, ñ).
- Posición (4 esquinas), tamaño (1 a 10 cm, por defecto 3) y página (primera o última).
- «Ver vista previa» genera solo el primer documento para revisar posición y tamaño antes del lote completo. Si el QR tapa algo, cambia la esquina.
- Límite: unos 1200 caracteres por QR; si te pasas, el sistema avisa.

## Textos fijos (fecha de hoy, datos repetidos)

En el paso 2, en vez de una columna elige **✏️ Escribir un texto fijo…** y escribe lo que quieras. Puedes usar marcas:
`{hoy}` → 05/12/2026 · `{hoy_largo}` → 5 de diciembre de 2026 · `{anio}` → 2026 · `{NombreDeColumna}` → valor de la fila.
Ejemplo: `Oruro, {hoy_largo}`. La fecha usa **tu zona horaria** (no la del servidor) y es la misma en todo el lote.
Para que la plantilla use la fecha de hoy, pon `[[fecha]]` en el Word donde hoy hay una fecha escrita a mano.

## Generar solo algunos documentos

En el paso 3 la pantalla te dice cuántos documentos tiene el lote («Tu lote tiene 100 documentos en total»). Elige **Solo algunos** y escribe
el número de cada documento, contando desde el 1: `50-150` · `99` · `1-10, 25, 99` · `500-` (hasta el final).
No importa en qué fila de Excel empiecen tus datos ni si hay filas en blanco. Con agrupación (listas) cuenta cada grupo como un documento.
En errores y avisos verás «Documento 37 (fila 38 de la hoja)», para ubicarlo en Excel y repetir solo esos.

## Limpiar y empezar otro lote

El botón **🧹 Limpiar y empezar otro lote** (al final de la página) vacía archivos, textos fijos y selección sin recargar la página.
Se desactiva mientras un lote está corriendo (cancélalo primero).

## Formatos en la plantilla

Después de la variable, una barra y el formato: `[[monto | letras]]`. Se encadenan: `[[nombre | minusculas | titulo]]`.
`mayusculas` · `minusculas` · `titulo` (Juan Pérez de la Cruz) · `letras` (1234,5 → mil doscientos treinta y cuatro 50/100 bolivianos) ·
`numero_letras` (25 → veinticinco) · `moneda` (1.234,50) · `fecha_larga` (5 de diciembre de 2026) · `fecha_corta` (05/12/2026).
Si el formato no existe se avisa al subir la plantilla; si un dato no sirve (monto «abc»), solo ese documento falla y el informe dice cuál y por qué.
En el mapeo, la variable se conecta por su nombre base (`monto`). Funcionan en Word y Excel. Lógica en `src/formatos.js`.

## Vista previa y PDF único

- **Vista previa:** elige el número de documento (o usa ◀ ▶) y se genera solo ese, siempre en PDF y con QR si está activo. Ignora la selección «Solo algunos».
- **PDF único:** con salida PDF puedes pedir «Un solo PDF con todos» (`TODOS_LOS_DOCUMENTOS.pdf`, en orden) o «Los dos».

## Revisar antes de generar

El botón **🔍 Revisar antes de generar** (paso 3) recorre todos los documentos **sin generar nada** y lista por documento:
campos vacíos, datos que no calzan con un formato (`[[monto | letras]]` con «abc»), nombres de archivo repetidos, QR demasiado largo
y variables sin columna ni texto fijo. Tarda milisegundos; así descubres el problema antes de gastar minutos convirtiendo PDF.
Si cambias algo en la configuración, la revisión se borra (ya no describiría lo que vas a generar). Lógica en `src/revision.js`.

## Reintentar solo los que fallaron

Al terminar un lote con errores, el panel muestra los números con error (`3, 7-9`) y dos botones:
**Reintentar** (útil si fue un fallo pasajero de LibreOffice) y **Copiar números** (si el dato estaba mal: corrige tu hoja,
súbela otra vez y pega los números en «Solo algunos»). El nuevo ZIP trae solo esos documentos.

## Pantalla de progreso y errores
Al pulsar «Generar», el servidor trabaja en segundo plano y la pantalla muestra, con el estilo de la terminal del CLI:
- Barra de progreso, tiempo transcurrido y tiempo restante estimado.
- Contadores: ✅ listos · ⚠️ avisos · ❌ errores.
- Un registro con cada documento: ✅ generado, ⚠️ generado pero con campos vacíos, ❌ no se pudo generar (con el motivo y «qué pudo pasar»). Se indica la **fila de la hoja** (la fila 1 son los títulos) para encontrarla rápido.
- **Un error en un documento no tira el lote:** se generan los demás. Los documentos con error no van en el ZIP, que trae un `INFORME.txt` con errores y avisos.
- Si los primeros 5 documentos fallan, se detiene solo (evita llenar la pantalla de errores iguales).
- Botón **Cancelar**. Máximo 2 lotes a la vez en el servidor.
- Los trabajos se guardan 1 hora; si el servidor se reinicia, se pierden.

API (por si la usas desde otro programa): `POST /api/trabajos` → `GET /api/trabajos/:id?desde=N` → `GET /api/trabajos/:id/zip`, y `DELETE /api/trabajos/:id` para cancelar. `POST /api/generar` entrega el ZIP directo, sin progreso.

## Rendimiento (medido en un equipo de 2 núcleos, 300 documentos)
| | Antes | Ahora |
|---|---|---|
| PDF | 26,2 s | 16,8 s |
| PDF con QR | 59,6 s | 18,4 s |

- El QR se dibuja como **vector** directamente en el PDF (antes: una imagen PNG por documento): 99 ms → 4 ms por documento, más nítido al imprimir y más liviano.
- La conversión a PDF usa **varios LibreOffice a la vez** (hasta 3), según núcleos y memoria libre. Hay un límite global compartido por todos los lotes y vistas previas, para no agotar la memoria.
- `LIBREOFFICE_PROCESOS=1` fuerza un solo proceso (si el equipo va justo de memoria). Hasta 8 si tienes muchos núcleos y RAM.
- Qué queda: LibreOffice es ~90 % del tiempo restante. Rellenar plantillas cuesta ~5 ms por documento y armar el ZIP ~1 ms.
