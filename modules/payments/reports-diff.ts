/**
 * Comparación barata de la bandeja de reportes de pago.
 *
 * El dashboard sondea `/api/payment-reports` cada 20 s y cada lectura firma de
 * nuevo las URLs de los comprobantes (el token cambia aunque el reporte no).
 * Comparar sólo identidad, estado y `updatedAt` evita re-renderizar el
 * dashboard cuando no hay cambios reales.
 */
export interface PaymentReportSignature {
  id?: unknown;
  status?: unknown;
  updatedAt?: unknown;
}

export function hasPaymentReportsChanged(
  previous: PaymentReportSignature[] | null | undefined,
  next: PaymentReportSignature[] | null | undefined,
): boolean {
  if (!Array.isArray(previous) || !Array.isArray(next)) return true;
  if (previous.length !== next.length) return true;

  for (let index = 0; index < next.length; index += 1) {
    const before = previous[index];
    const after = next[index];
    if (!before || !after) return true;
    if (String(before.id) !== String(after.id)) return true;
    if (before.status !== after.status) return true;
    if (String(before.updatedAt || '') !== String(after.updatedAt || '')) return true;
  }

  return false;
}
