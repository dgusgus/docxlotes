# Documentos por Lotes (MVP)

Subes una plantilla (.docx o .xlsx) con variables `[[nombre]]` y una hoja de datos (.xlsx o .csv).
Se genera un documento por fila, en un ZIP (Word/Excel, PDF o ambos).

## Usar
    npm install
    npm start        # http://localhost:3000
    npm test         # prueba de humo con archivos de ejemplo (test/fixtures)

## Notas
- PDF necesita LibreOffice instalado en el servidor (`soffice` en el PATH). Sin él, el resto funciona.
- Las variables no distinguen mayúsculas ni tildes al emparejarse con columnas ("Fecha Inicio" = [[fecha_inicio]]).
- Límite: 2000 filas por lote y 25 MB por archivo. Los archivos subidos viven 1 hora en memoria.
- Excel: se reemplazan variables en cualquier celda de texto; las imágenes/dibujos de la plantilla pueden perderse (limitación de exceljs).
