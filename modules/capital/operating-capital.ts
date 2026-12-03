/**
 * Capital operativo disponible (caja real).
 *
 * NO sustituye al capital invertido neto (aportes − retiros): ese sigue siendo
 * patrimonio y se usa para el ROI y el límite de retiros de capital. Este cálculo
 * responde a otra pregunta: "¿cuánto capital sigue disponible para operar después
 * de las colocaciones, el inventario y los resultados de e-commerce?".
 *
 * Fórmula:
 *   disponible = capital invertido neto
 *              − capital inmovilizado en préstamos (desembolsos − recuperaciones)
 *              − costo del inventario físico actual
 *              + min(0, ganancia neta de e-commerce (ventas − compras))
 *
 * La ganancia neta es `ventas − compras` en USD (equivalente a `grossNetUSD`).
 * No se resta `assignedCapital`: ese capital ya está dentro de `netCapital` y
 * descontarlo aquí sería un doble conteo. Sólo se toma el resultado cuando es
 * negativo (pérdida): si e-commerce cerró con utilidad, su aporte es 0.
 *
 * Los importes se entregan ya acumulados (no filtrados por período) porque el
 * indicador es un saldo de caja, no un flujo del período.
 */

export interface OperatingCapitalInput {
  netCapital?: unknown;
  /** Capital comprometido en calle: efectivo desembolsado (dinero) + costo financiado de productos. */
  disbursedLoans?: unknown;
  /** Capital devuelto por los clientes (abonos/pagos aplicados al capital invertido). */
  recoveredPrincipal?: unknown;
  /** costPrice × stock de los productos físicos. */
  inventoryCost?: unknown;
  /** Ventas − compras acumuladas de e-commerce; se usarán sólo si son negativas. */
  ecommerceNetProfit?: unknown;
}

export interface OperatingCapitalResult {
  /** Saldo disponible para nuevas operaciones. Puede ser negativo (déficit). */
  available: number;
  /** Desembolsos aún no recuperados. */
  capitalInLoans: number;
  /** Capital inmovilizado en inventario. */
  capitalInInventory: number;
  /** Aporte de e-commerce al KPI: 0 con utilidad, negativo con pérdida. */
  ecommerceNetProfit: number;
}

function amount(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

function signed(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function computeOperatingCapital(input: OperatingCapitalInput = {}): OperatingCapitalResult {
  const netCapital = signed(input.netCapital);
  const capitalInLoans = Math.max(0, amount(input.disbursedLoans) - amount(input.recoveredPrincipal));
  const capitalInInventory = amount(input.inventoryCost);
  const ecommerceNetProfit = Math.min(0, signed(input.ecommerceNetProfit));

  return {
    available: round2(netCapital - capitalInLoans - capitalInInventory + ecommerceNetProfit),
    capitalInLoans: round2(capitalInLoans),
    capitalInInventory: round2(capitalInInventory),
    ecommerceNetProfit: round2(ecommerceNetProfit),
  };
}
