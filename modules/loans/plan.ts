/**
 * Cálculo puro de planes de financiamiento.
 *
 * Lo usan tanto el alta como la edición para no duplicar reglas de negocio.
 * Todo lo que aquí se valida es independiente del medio de persistencia: en
 * modo Supabase el RPC vuelve a comprobar stock y propiedad dentro de una
 * transacción; en modo legado se aplica sobre el JSON local.
 */

import { computeInstallmentSalePrice } from '@/modules/products/pricing.js';
import { clampPaymentDayToMonth, normalizePaymentSchedule } from '@/modules/products/payment-schedule';

export type InterestMode = 'percent' | 'fixed';

export interface LoanItemInput {
  productId: string;
  quantity: number;
}

export interface LoanInstallmentInput {
  number: number;
  dueDate?: string;
  amount: number;
  paid?: boolean;
  paidDate?: string | null;
  receiptRef?: string | null;
}

export interface LoanPlanInput {
  type: string;
  items: LoanItemInput[];
  products: any[];
  manualPrincipal?: number | null;
  downPayment: number;
  interestMode?: InterestMode;
  interestRate: number;
  interestAmount?: number | null;
  installmentCount: number;
  frequency: string;
  startDate: string;
  existingInstallments?: LoanInstallmentInput[];
  existingItems?: LoanItemInput[];
  /** Fuente de verdad contable: suma de pagos confirmados (tabla `payments`). */
  paidAmountOverride?: number;
  /** En edición la base se toma del préstamo guardado, no del catálogo actual. */
  fixedPrincipal?: number;
  fixedProductName?: string;
  /** Calendario de cobro del producto (opcional). Si se define, las fechas de cuota lo respetan. */
  paymentWeekday?: number | null;
  paymentDays?: Array<number | string> | null;
}

export interface StockDelta {
  productId: string;
  delta: number;
  name: string;
}

export interface LoanPlanResult {
  principal: number;
  downPayment: number;
  financedAmount: number;
  interestAmount: number;
  /** Porcentaje equivalente guardado en la columna histórica interest_rate. */
  interestRate: number;
  interestMode: InterestMode;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  installmentCount: number;
  installmentAmount: number;
  items: LoanItemInput[];
  productId: string | null;
  productName: string;
  installments: LoanInstallmentInput[];
  stockDeltas: StockDelta[];
  startDate: string;
}

const VALID_FREQUENCIES = ['diario', 'semanal', 'quincenal', 'mensual'];

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function finiteNumber(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function dateOnly(value: unknown): string {
  if (!value) return new Date().toISOString().slice(0, 10);
  const match = String(value).match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : new Date(String(value)).toISOString().slice(0, 10);
}

function addPeriods(start: string, periods: number, frequency: string): string {
  const date = new Date(`${start}T00:00:00Z`);
  if (frequency === 'diario') date.setUTCDate(date.getUTCDate() + periods);
  else if (frequency === 'semanal') date.setUTCDate(date.getUTCDate() + periods * 7);
  else if (frequency === 'quincenal') date.setUTCDate(date.getUTCDate() + periods * 14);
  else date.setUTCMonth(date.getUTCMonth() + periods);
  return date.toISOString().slice(0, 10);
}

function isoWeekdayToJs(weekdayIso: number): number {
  return weekdayIso % 7; // ISO 1=Mon..7=Sun -> JS 1=Mon..0=Sun
}

function dueDateForInstallment(
  start: string,
  installmentNumber: number,
  frequency: string,
  paymentWeekday?: number | null,
  paymentDays?: Array<number | string> | null
): string {
  const schedule = normalizePaymentSchedule(frequency, paymentWeekday, paymentDays);
  const base = new Date(`${start}T00:00:00Z`);

  // Semanal: respetar día de semana configurado.
  if (schedule.paymentFrequency === 'semanal' && schedule.paymentWeekday) {
    const targetJs = isoWeekdayToJs(schedule.paymentWeekday);
    const first = new Date(base);
    first.setUTCDate(first.getUTCDate() + 1);
    while (first.getUTCDay() !== targetJs) first.setUTCDate(first.getUTCDate() + 1);
    first.setUTCDate(first.getUTCDate() + (installmentNumber - 1) * 7);
    return first.toISOString().slice(0, 10);
  }

  // Quincenal/mensual: respetar día(s) del mes configurados.
  if ((schedule.paymentFrequency === 'quincenal' || schedule.paymentFrequency === 'mensual')
    && schedule.paymentDays.length > 0) {
    const days = [...schedule.paymentDays].sort((a, b) => a - b);
    let year = base.getUTCFullYear();
    let month = base.getUTCMonth() + 1; // 1-12
    let found = 0;
    // Recorrer meses hasta encontrar la cuota solicitada.
    for (let guard = 0; guard < 240 && found < installmentNumber; guard++) {
      for (const day of days) {
        const clamped = clampPaymentDayToMonth(day, year, month);
        const candidate = new Date(Date.UTC(year, month - 1, clamped));
        if (candidate.getTime() > base.getTime()) {
          found++;
          if (found === installmentNumber) return candidate.toISOString().slice(0, 10);
        }
      }
      month++;
      if (month > 12) { month = 1; year++; }
    }
  }

  return addPeriods(start, installmentNumber, frequency);
}

/** Productos del préstamo. Los préstamos antiguos sólo tenían productId. */
export function getLoanItems(loan: any): LoanItemInput[] {
  if (Array.isArray(loan?.items) && loan.items.length > 0) {
    return loan.items
      .map((item: any) => ({
        productId: String(item?.productId || item?.product_id || ''),
        quantity: Math.max(1, Math.floor(finiteNumber(item?.quantity, 1))),
      }))
      .filter((item: LoanItemInput) => Boolean(item.productId));
  }
  if (loan?.productId) {
    return [{ productId: String(loan.productId), quantity: 1 }];
  }
  return [];
}

function groupItems(items: LoanItemInput[]): LoanItemInput[] {
  const byProduct = new Map<string, number>();
  for (const item of items) {
    if (!item.productId) continue;
    const quantity = Math.floor(finiteNumber(item.quantity, 0));
    if (!Number.isFinite(quantity) || quantity < 1) {
      throw new Error('La cantidad de cada producto debe ser al menos 1');
    }
    byProduct.set(item.productId, (byProduct.get(item.productId) || 0) + quantity);
  }
  return Array.from(byProduct, ([productId, quantity]) => ({ productId, quantity }));
}

function calculateStockDeltas(oldItems: LoanItemInput[], newItems: LoanItemInput[], products: any[], isCashLoan = false): StockDelta[] {
  const oldQty = new Map(oldItems.map((item) => [item.productId, item.quantity]));
  const newQty = new Map(newItems.map((item) => [item.productId, item.quantity]));
  const ids = new Set([...oldQty.keys(), ...newQty.keys()]);
  const deltas: StockDelta[] = [];

  for (const productId of ids) {
    const delta = (newQty.get(productId) || 0) - (oldQty.get(productId) || 0);
    if (delta === 0) continue;
    const product = products.find((p) => String(p?.id) === productId);
    // En préstamos de dinero no se valida ni descuenta el stock de productos de dinero.
    if (isCashLoan && product?.isCash) {
      continue;
    }
    const currentStock = Math.floor(finiteNumber(product?.stock, 0));
    if (currentStock - delta < 0) {
      throw new Error(`Stock insuficiente para ${product?.name || 'el producto seleccionado'}`);
    }
    deltas.push({ productId, delta, name: product?.name || '' });
  }
  return deltas;
}

/**
 * Construye el plan completo: montos, cronograma (conservando las cuotas ya
 * pagadas y sus comprobantes) y deltas de inventario.
 */
export function computeLoanPlan(input: LoanPlanInput): LoanPlanResult {
  const type = input.type === 'producto' ? 'producto' : 'dinero';
  const products = Array.isArray(input.products) ? input.products : [];
  const existingInstallments = Array.isArray(input.existingInstallments) ? input.existingInstallments : [];
  const frequency = VALID_FREQUENCIES.includes(input.frequency) ? input.frequency : 'mensual';
  const interestMode: InterestMode = input.interestMode === 'fixed' ? 'fixed' : 'percent';

  const downPayment = finiteNumber(input.downPayment, 0);
  const rate = Math.max(0, finiteNumber(input.interestRate, 0));
  const fixedInterest = Math.max(0, finiteNumber(input.interestAmount, 0));
  const count = Math.floor(finiteNumber(input.installmentCount, 0));

  if (downPayment < 0 || !Number.isFinite(downPayment)) throw new Error('El enganche no puede ser negativo');
  if (!Number.isFinite(count) || count < 1 || count > 360) throw new Error('La cantidad de cuotas debe estar entre 1 y 360');
  if (!Number.isFinite(rate) || !Number.isFinite(fixedInterest)) throw new Error('Los intereses no son válidos');

  const paid = existingInstallments
    .filter((inst) => Boolean(inst?.paid))
    .map((inst) => ({ ...inst, number: Math.floor(finiteNumber(inst.number, 0)) }))
    .sort((a, b) => a.number - b.number);
  const paidCount = paid.length;
  if (count < paidCount) {
    throw new Error(`La cantidad de cuotas no puede ser menor a las ${paidCount} ya pagadas`);
  }
  const paidAmount = round2(input.paidAmountOverride !== undefined
    ? Math.max(0, finiteNumber(input.paidAmountOverride, 0))
    : paid.reduce((sum, inst) => sum + finiteNumber(inst.amount), 0));
  const lastPaidNumber = paidCount > 0 ? paid[paidCount - 1].number : 0;
  const unpaidCount = count - paidCount;

  let principal: number;
  let items: LoanItemInput[] = [];
  let productId: string | null = null;
  let productName = 'Préstamo en Efectivo';

  if (type === 'producto') {
    items = groupItems(Array.isArray(input.items) ? input.items : []);
    principal = 0;

    if (input.fixedPrincipal !== undefined) {
      // Edición: el monto base y el nombre quedan congelados aunque el
      // catálogo haya cambiado de precio desde que se originó el crédito.
      principal = round2(Math.max(0, finiteNumber(input.fixedPrincipal, 0)));
      productId = items[0]?.productId || null;
      productName = input.fixedProductName || '';
    } else {
      if (items.length === 0) throw new Error('Debe seleccionar al menos un producto');
      const names: string[] = [];
      for (const item of items) {
        const product = products.find((p) => String(p?.id) === item.productId);
        if (!product) throw new Error('Uno de los productos ya no está en el catálogo');
        if (Math.floor(finiteNumber(product.stock, 0)) < 0) throw new Error('Stock no disponible');
        principal += finiteNumber(product.costPrice) * item.quantity;
        names.push(String(product.name || 'Producto'));
      }
      principal = round2(principal);
      productId = items[0].productId;
      productName = names.join(', ');
    }
  } else {
    principal = round2(Math.max(0, finiteNumber(input.manualPrincipal, 0)));
    // El producto/concepto DINERO también es un ítem de catálogo: se conserva
    // en el préstamo como referencia, pero no valida ni descuenta stock. El
    // monto sigue siendo el que el usuario capturó (`manualPrincipal`).
    const cashItems = Array.isArray(input.items) ? input.items : [];
    if (cashItems.length > 0) {
      items = groupItems(cashItems);
      productId = items[0].productId;
      for (const item of items) {
        const product = products.find((p) => String(p?.id) === item.productId);
        if (!product) throw new Error('Uno de los productos ya no está en el catálogo');
        const isCashProduct = Boolean(product.isCash)
          || String(product.category || '').toLowerCase() === 'efectivo'
          || /\befectivo\b/i.test(String(product.name || ''));
        if (!isCashProduct) {
          throw new Error('Un financiamiento de dinero requiere un producto de efectivo');
        }
      }
    }
  }

  if (!(principal > 0)) throw new Error('Ingresa un monto base válido');
  if (downPayment > principal) throw new Error('El enganche no puede superar el monto base');

  // En dinero la tasa es un porcentaje por período aplicado al capital
  // pendiente. El cronograma contiene SOLO cuotas de interés; el capital vive
  // en `remainingPrincipal` y se amortiza con abonos a monto base.
  const isCash = type === 'dinero';
  const cashPeriodInterest = round2(principal * (rate / 100));
  const interestAmount = round2(
    isCash
      ? (interestMode === 'fixed' ? fixedInterest : cashPeriodInterest * count)
      : (interestMode === 'fixed'
        ? fixedInterest
        : Math.max(0, computeInstallmentSalePrice(principal, rate) - principal)),
  );
  const equivalentRate = principal > 0 ? round2((interestAmount / principal) * 100) : 0;
  const totalAmount = round2(Math.max(0, principal + interestAmount - downPayment));
  const financedAmount = round2(Math.max(0, principal - downPayment));
  const paidInterestAmount = round2(paid.reduce((sum, inst) => sum + finiteNumber(inst.amount), 0));
  const effectivePaidAmount = isCash ? paidInterestAmount : paidAmount;

  // Integridad contable: el nuevo plan no puede dejar "en negativo" lo que el
  // cliente ya pagó. En dinero se compara contra el interés ya pagado: los
  // abonos a capital no reducen el interés pactado.
  if ((isCash ? interestAmount : totalAmount) + 0.001 < effectivePaidAmount) {
    throw new Error(`El nuevo total ($${(isCash ? interestAmount : totalAmount).toFixed(2)}) no puede ser menor al monto ya abonado ($${effectivePaidAmount.toFixed(2)})`);
  }
  const remainingAmount = round2(Math.max(0, (isCash ? interestAmount : totalAmount) - effectivePaidAmount));

  const installments: LoanInstallmentInput[] = paid.map((inst) => ({
    number: inst.number,
    dueDate: dateOnly(inst.dueDate),
    amount: round2(finiteNumber(inst.amount)),
    paid: true,
    paidDate: inst.paidDate || null,
    receiptRef: inst.receiptRef || null,
  }));

  // Cuotas en números enteros: se redondea hacia arriba la cuota regular
  // y la última absorbe el restante para conservar el total exacto.
  let basePerInstallment = 0;
  if (unpaidCount > 0) {
    const rawBase = remainingAmount / unpaidCount;
    basePerInstallment = Math.ceil(rawBase - 1e-9);
    // Garantiza que la última cuota no quede negativa.
    if (basePerInstallment * (unpaidCount - 1) > remainingAmount + 1e-9) {
      basePerInstallment = Math.floor(rawBase);
    }
  }

  let assigned = 0;
  for (let index = 1; index <= unpaidCount; index++) {
    const number = lastPaidNumber + index;
    const isLast = index === unpaidCount;
    const amount = isLast
      ? round2(Math.max(0, remainingAmount - assigned))
      : round2(basePerInstallment);
    if (amount <= 0 && !isCash) {
      throw new Error('El monto por cuota es mayor al saldo pendiente');
    }
    assigned = round2(assigned + amount);
    installments.push({
      number,
      dueDate: dueDateForInstallment(
        dateOnly(input.startDate),
        number,
        frequency,
        input.paymentWeekday,
        input.paymentDays
      ),
      amount,
      paid: false,
      paidDate: null,
      receiptRef: null,
    });
  }

  // Regla de inventario: solo se descuentan productos físicos (tipo 'producto').
  // Los préstamos de dinero no tocan el stock de productos; `calculateStockDeltas`
  // salta la validación de productos isCash cuando isCashLoan es true.
  const stockDeltas = calculateStockDeltas(
    Array.isArray(input.existingItems) ? groupItems(input.existingItems) : [],
    items,
    products,
    type === 'dinero'
  );

  return {
    principal,
    downPayment,
    financedAmount,
    interestAmount,
    interestRate: isCash ? rate : equivalentRate,
    interestMode,
    totalAmount,
    paidAmount: effectivePaidAmount,
    remainingAmount,
    installmentCount: count,
    installmentAmount: round2(unpaidCount > 0 ? basePerInstallment : 0),
    items,
    productId,
    productName,
    installments: installments.sort((a, b) => a.number - b.number),
    stockDeltas,
    startDate: dateOnly(input.startDate),
  };
}
