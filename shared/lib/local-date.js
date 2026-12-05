/**
 * Devuelve una fecha YYYY-MM-DD en el calendario LOCAL del navegador.
 *
 * `toISOString()` trabaja en UTC: en Venezuela (UTC-4) después de las 20:00
 * devuelve el día siguiente, por eso los registros de la noche quedaban con la
 * fecha de "hoy" en lugar de la del comprobante.
 */
export function toLocalIsoDate(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Fecha de hoy (YYYY-MM-DD) en el calendario local. */
export function todayLocalIso() {
  return toLocalIsoDate(new Date());
}
