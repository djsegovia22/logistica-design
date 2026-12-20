/**
 * Entrega los datos de una pestaña mensual de la planilla de retiros, solo lectura,
 * para la página "Seguimiento de Compras Design".
 *
 * INSTALAR (una vez), en la misma planilla:
 * 1. Extensiones → Apps Script → archivo nuevo, pega esto y guarda.
 * 2. Configuración del proyecto → Propiedades de la secuencia de comandos → agrega CLAVE con una clave larga inventada.
 * 3. Implementar → Nueva implementación → tipo "Aplicación web".
 *    Ejecutar como: Yo.  Quién tiene acceso: Cualquier persona.
 * 4. Copia la URL que termina en /exec: va en config.json del PC, junto con la misma CLAVE.
 */
function doGet(e) {
  const p = e.parameter || {};
  const salida = o => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
  if (!p.clave || p.clave !== PropertiesService.getScriptProperties().getProperty('CLAVE')) return salida({ error: 'clave' });
  const hoja = SpreadsheetApp.getActive().getSheetByName(String(p.hoja || ''));
  if (!hoja) return salida({ error: 'no_hoja' });
  const ultima = hoja.getLastRow();
  if (ultima < 5) return salida({ values: [] });
  return salida({ values: hoja.getRange(5, 1, ultima - 4, 19).getDisplayValues() });
}
