// Margen por defecto (30%) y precio calculado en modo automático
export const DEFAULT_PROFIT_MARGIN = 30;
export const PRODUCT_INSTALLMENT_TERMS = [2, 3, 4, 5, 6];

export function getProductMargin(prod) {
  const margin = Number(prod?.profitMarginPercent);
  return Number.isFinite(margin) ? margin : DEFAULT_PROFIT_MARGIN;
}

export function getAutoSalePrice(prod) {
  const cost = Number(prod?.costPrice) || 0;
  return Number((cost * (1 + getProductMargin(prod) / 100)).toFixed(2));
}

/**
 * Un producto de efectivo puede declararse con la bandera `isCash`, por
 * categoría o por su nombre. Centralizar la detección evita que el estado
 * Activo/Inactivo y las reglas de stock se apliquen de forma distinta en cada
 * pantalla o endpoint.
 */
export function isCashProduct(prod) {
  return Boolean(prod?.isCash)
    || String(prod?.category || '').trim().toLowerCase() === 'efectivo'
    || /\befectivo\b/i.test(String(prod?.name || ''));
}

export function computeInstallmentSalePrice(costPrice, ratePercent) {
  const rawCost = Number(costPrice);
  const rawRate = Number(ratePercent);
  const cost = Number.isFinite(rawCost) && rawCost > 0 ? rawCost : 0;
  const rate = Number.isFinite(rawRate) && rawRate > 0 ? rawRate : 0;
  const rawTotal = Number((cost * (1 + rate / 100)).toFixed(2));
  return rawTotal > 0 ? Math.ceil(rawTotal / 5) * 5 : 0;
}

export function getProductInstallmentPlans(prod) {
  return PRODUCT_INSTALLMENT_TERMS.reduce((acc, cuotas) => {
    const rawRate = Number(prod?.installmentRates?.[String(cuotas)]);
    const rate = Number.isFinite(rawRate) && rawRate > 0 ? Number(rawRate.toFixed(2)) : 0;
    if (rate <= 0) return acc;
    const finalPrice = computeInstallmentSalePrice(prod?.costPrice, rate);
    // El efectivo no tiene costo base: el solicitante captura el monto.
    if (finalPrice <= 0 && !isCashProduct(prod)) return acc;
    acc.push({ cuotas, rate, finalPrice });
    return acc;
  }, []);
}
