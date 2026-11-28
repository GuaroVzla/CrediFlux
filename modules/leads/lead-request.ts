/**
 * Reglas puras de las solicitudes públicas de financiamiento.
 *
 * El formulario público elige producto, cantidad (para productos DINERO),
 * número de cuotas y abono inicial. La frecuencia de pago la define después el
 * administrador al aprobar, por eso no forma parte de la solicitud ni de su
 * estimado.
 */

import { getProductInstallmentPlans } from '@/modules/products/pricing';

export const LEAD_STATUSES = ['pendiente', 'aprobada', 'rechazada'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export interface LeadProductLike {
  id?: unknown;
  name?: unknown;
  costPrice?: unknown;
  stock?: unknown;
  installmentRates?: unknown;
  isCash?: unknown;
  category?: unknown;
}

export interface LeadEstimate {
  quantity: number;
  principal: number;
  interestRate: number;
  /** Interés de un período. En DINERO se cobra una vez por cuota. */
  interestPerInstallment: number;
  interestAmount: number;
  totalAmount: number;
  downPayment: number;
  financedAmount: number;
  installmentCount: number;
  installmentAmount: number;
}

export interface LeadInput {
  name?: unknown;
  dni?: unknown;
  phone?: unknown;
  address?: unknown;
  productId?: unknown;
  quantity?: unknown;
  installmentCount?: unknown;
  downPayment?: unknown;
  notes?: unknown;
}

function finite(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Planes con tasa activa: son los únicos que se ofrecen al solicitante. */
export function activePlans(product: LeadProductLike | null | undefined) {
  return getProductInstallmentPlans(product || {});
}

/**
 * Estimado mostrado al cliente y guardado con la solicitud.
 * En DINERO la tasa es por período: interés por cuota = capital × tasa y el
 * total de intereses se multiplica por las cuotas (misma regla del dashboard).
 * En productos la tasa se aplica una sola vez. El abono se resta del total.
 */
export function computeLeadEstimate(
  product: LeadProductLike,
  installmentCount: unknown,
  downPayment: unknown,
  quantity: unknown = 1,
): LeadEstimate {
  const plans = activePlans(product);
  const count = Math.trunc(finite(installmentCount));
  const plan = plans.find((p) => p.cuotas === count);
  if (!plan) throw new Error('La cantidad de cuotas no tiene una tasa activa configurada');

  const qty = Math.max(1, Math.trunc(finite(quantity, 1)));
  const principal = round2(Math.max(0, finite(product.costPrice)) * qty);
  if (principal <= 0) throw new Error('El producto no tiene un monto base válido');

  const down = round2(Math.max(0, finite(downPayment)));
  if (down > principal) throw new Error('El abono inicial no puede superar el monto del producto');

  const interestRate = plan.rate;
  const interestPerInstallment = round2(principal * (interestRate / 100));
  const interestAmount = round2(interestPerInstallment * (product.isCash ? count : 1));
  const totalAmount = round2(principal + interestAmount - down);
  return {
    quantity: qty,
    principal,
    interestRate,
    interestPerInstallment,
    interestAmount,
    totalAmount,
    downPayment: down,
    financedAmount: totalAmount,
    installmentCount: count,
    installmentAmount: round2(totalAmount / count),
  };
}

export type ValidatedLead = {
  name: string;
  dni: string;
  phone: string;
  address: string;
  productId: string;
  quantity: number;
  installmentCount: number;
  downPayment: number;
  notes: string;
};

/**
 * Validación de campos obligatorios y coherencia del abono inicial.
 * Devuelve un objeto con `error` en lugar de lanzar para poder responder 400.
 */
export function validateLeadRequest(
  input: LeadInput,
  products: LeadProductLike[],
): { ok: true; value: ValidatedLead; product: LeadProductLike } | { ok: false; error: string } {
  const name = String(input?.name ?? '').trim();
  const dni = String(input?.dni ?? '').trim();
  const phone = String(input?.phone ?? '').trim();
  const address = String(input?.address ?? '').trim();
  const productId = String(input?.productId ?? '').trim();
  const notes = String(input?.notes ?? '').trim().slice(0, 1000);

  if (!name) return { ok: false, error: 'El nombre completo es obligatorio' };
  if (!dni) return { ok: false, error: 'La cédula es obligatoria' };
  if (!phone) return { ok: false, error: 'El teléfono es obligatorio' };
  if (!address) return { ok: false, error: 'La dirección es obligatoria' };
  if (!productId) return { ok: false, error: 'Selecciona un producto a financiar' };

  const product = products.find((p) => String(p?.id) === productId);
  if (!product) return { ok: false, error: 'El producto seleccionado no está disponible' };
  const stock = Math.max(0, Math.trunc(finite(product.stock)));
  if (stock <= 0) {
    return { ok: false, error: 'El producto seleccionado no tiene disponibilidad' };
  }

  const rawQuantity = input?.quantity === '' || input?.quantity == null
    ? 1
    : Math.trunc(finite(input.quantity, -1));
  if (!Number.isFinite(rawQuantity) || rawQuantity < 1) {
    return { ok: false, error: 'La cantidad debe ser un número entero positivo' };
  }
  if (rawQuantity > stock) {
    return { ok: false, error: 'La cantidad supera la disponibilidad del producto' };
  }

  const count = Math.trunc(finite(input?.installmentCount));
  if (!activePlans(product).some((p) => p.cuotas === count)) {
    return { ok: false, error: 'Selecciona una cantidad de cuotas con tasa activa' };
  }

  const rawDown = input?.downPayment === '' || input?.downPayment == null ? 0 : finite(input.downPayment, -1);
  if (!Number.isFinite(rawDown) || rawDown < 0) {
    return { ok: false, error: 'El abono inicial debe ser un monto válido' };
  }
  const principal = round2(Math.max(0, finite(product.costPrice)) * rawQuantity);
  if (rawDown > principal) {
    return { ok: false, error: 'El abono inicial no puede superar el monto del producto' };
  }

  try {
    computeLeadEstimate(product, count, rawDown, rawQuantity);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'No se pudo calcular el estimado' };
  }

  return {
    ok: true,
    value: {
      name,
      dni,
      phone,
      address,
      productId,
      quantity: rawQuantity,
      installmentCount: count,
      downPayment: round2(rawDown),
      notes,
    },
    product,
  };
}
