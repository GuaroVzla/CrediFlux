import { computeInstallmentSalePrice } from '@/modules/products/pricing.js';

/**
 * Reglas puras de las solicitudes públicas de financiamiento.
 *
 * El formulario público elige producto, monto (para DINERO en efectivo) o
 * cantidad (para productos físicos), número de cuotas y abono inicial. La
 * frecuencia de pago la define después el administrador al aprobar, por eso no
 * forma parte de la solicitud ni de su estimado.
 */

import { getProductInstallmentPlans, isCashProduct } from '@/modules/products/pricing';
import {
  DNI_ERROR,
  PHONE_ERROR,
  digitsOnly,
  formatDni,
  formatPhone,
  isValidDni,
  isValidPhone,
} from '@/shared/lib/contact-masks.js';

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
  isActive?: unknown;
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
  /** Monto libre capturado por el solicitante cuando el producto es efectivo. */
  requestedAmount?: unknown;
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
  principalOverride?: unknown,
): LeadEstimate {
  const plans = activePlans(product);
  const count = Math.trunc(finite(installmentCount));
  const plan = plans.find((p) => p.cuotas === count);
  if (!plan) throw new Error('La cantidad de cuotas no tiene una tasa activa configurada');

  const qty = Math.max(1, Math.trunc(finite(quantity, 1)));
  const cash = isCashProduct(product);
  // En efectivo el monto lo captura el solicitante; el costo del catálogo es
  // sólo de referencia. En productos se mantiene costo × cantidad.
  const requested = round2(Math.max(0, finite(principalOverride, -1)));
  const principal = cash && requested > 0
    ? requested
    : round2(Math.max(0, finite(product.costPrice)) * qty);
  if (principal <= 0) throw new Error('El monto a financiar debe ser mayor a cero');

  const down = round2(Math.max(0, finite(downPayment)));
  if (down > principal) throw new Error('El abono inicial no puede superar el monto del producto');

  const interestRate = plan.rate;
  const interestPerInstallment = round2(principal * (interestRate / 100));
  const interestAmount = !cash && interestRate > 0
    ? round2(Math.max(0, computeInstallmentSalePrice(principal, interestRate) - principal))
    : round2(interestPerInstallment * (cash ? count : 1));
  const totalAmount = round2(principal + interestAmount - down);
  const rawBase = count > 0 ? totalAmount / count : totalAmount;
  let regularInstallment = Math.ceil(rawBase - 1e-9);
  if (regularInstallment * (count - 1) > totalAmount + 1e-9) regularInstallment = Math.floor(rawBase);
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
    installmentAmount: round2(regularInstallment),
  };
}

export type ValidatedLead = {
  name: string;
  dni: string;
  phone: string;
  address: string;
  productId: string;
  quantity: number;
  /** Capital de la solicitud (monto libre en efectivo, costo × cantidad en productos). */
  principal: number;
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
  const dni = formatDni(String(input?.dni ?? '').trim());
  const phone = formatPhone(String(input?.phone ?? '').trim());
  const address = String(input?.address ?? '').trim();
  const productId = String(input?.productId ?? '').trim();
  const notes = String(input?.notes ?? '').trim().slice(0, 1000);

  if (!name) return { ok: false, error: 'El nombre completo es obligatorio' };
  if (!digitsOnly(dni)) return { ok: false, error: 'La cédula es obligatoria' };
  if (!isValidDni(dni)) return { ok: false, error: DNI_ERROR };
  if (!phone) return { ok: false, error: 'El teléfono es obligatorio' };
  if (!isValidPhone(phone)) return { ok: false, error: PHONE_ERROR };
  if (!address) return { ok: false, error: 'La dirección es obligatoria' };
  if (!productId) return { ok: false, error: 'Selecciona un producto a financiar' };

  const product = products.find((p) => String(p?.id) === productId);
  if (!product || product.isActive === false) {
    return { ok: false, error: 'El producto seleccionado no está disponible' };
  }
  const cash = isCashProduct(product);

  // DINERO: no hay inventario que validar; la disponibilidad la decide sólo
  // el switch Activo/Inactivo y el capital lo captura el solicitante.
  const stock = Math.max(0, Math.trunc(finite(product.stock)));
  if (!cash && stock <= 0) {
    return { ok: false, error: 'El producto seleccionado no tiene disponibilidad' };
  }

  let rawQuantity = input?.quantity === '' || input?.quantity == null
    ? 1
    : Math.trunc(finite(input.quantity, -1));
  if (!Number.isFinite(rawQuantity) || rawQuantity < 1) {
    return { ok: false, error: 'La cantidad debe ser un número entero positivo' };
  }
  if (!cash && rawQuantity > stock) {
    return { ok: false, error: 'La cantidad supera la disponibilidad del producto' };
  }

  let requestedAmount = cash ? round2(finite(input?.requestedAmount, -1)) : 0;
  if (cash && requestedAmount > 0) {
    // El monto libre se guarda en `principal`; `quantity` queda en 1 porque la
    // columna de la BD es entera y no representa unidades de efectivo.
    rawQuantity = 1;
  } else if (cash) {
    // Compatibilidad con solicitudes anteriores que enviaban "Cantidad".
    requestedAmount = round2(Math.max(0, finite(product.costPrice)) * rawQuantity);
  }
  if (cash && !(requestedAmount > 0)) {
    return { ok: false, error: 'Ingresa un monto a financiar válido' };
  }

  const count = Math.trunc(finite(input?.installmentCount));
  if (!activePlans(product).some((p) => p.cuotas === count)) {
    return { ok: false, error: 'Selecciona una cantidad de cuotas con tasa activa' };
  }

  const rawDown = input?.downPayment === '' || input?.downPayment == null ? 0 : finite(input.downPayment, -1);
  if (!Number.isFinite(rawDown) || rawDown < 0) {
    return { ok: false, error: 'El abono inicial debe ser un monto válido' };
  }
  const principal = cash ? requestedAmount : round2(Math.max(0, finite(product.costPrice)) * rawQuantity);
  if (rawDown > principal) {
    return { ok: false, error: 'El abono inicial no puede superar el monto del producto' };
  }

  try {
    computeLeadEstimate(product, count, rawDown, rawQuantity, principal);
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
      principal,
      installmentCount: count,
      downPayment: round2(rawDown),
      notes,
    },
    product,
  };
}
