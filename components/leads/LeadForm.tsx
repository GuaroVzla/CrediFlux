'use client';

import { useEffect, useMemo, useState } from 'react';
import { fmtUsd } from '@/shared/lib/format';
import { computeInstallmentSalePrice } from '@/modules/products/pricing.js';
import {
  DNI_ERROR,
  PHONE_ERROR,
  formatDni,
  formatPhone,
  isValidDni,
  isValidPhone,
} from '@/shared/lib/contact-masks.js';

export type PublicLeadPlan = { cuotas: number; rate: number; total: number };
export type PublicLeadProduct = {
  id: string;
  name: string;
  costPrice: number;
  stock: number;
  isCash: boolean;
  plans: PublicLeadPlan[];
};

export const PAYMENT_NOTICE = 'La selección de fecha de pago SEMANAL, QUINCENAL Y MENSUAL debe ser gestionada por el administrador';

type Props = { products: PublicLeadProduct[]; refToken?: string };

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export default function LeadForm({ products, refToken = '' }: Props) {
  const initialCashAmount = products.find((p) => p.isCash && p.costPrice > 0)?.costPrice;
  const [form, setForm] = useState({
    name: '', dni: 'V-', phone: '', address: '',
    productId: products[0]?.id || '',
    quantity: '1',
    amount: initialCashAmount ? String(initialCashAmount) : '',
    installmentCount: '', downPayment: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState<{ leadId: string; message: string } | null>(null);

  useEffect(() => {
    const digits = form.dni.replace(/\D/g, '');
    if (digits.length < 7) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ lookupDni: form.dni });
        if (refToken) params.set('ref', refToken);
        const res = await fetch(`/api/lead-requests?${params.toString()}`);
        const data = await res.json().catch(() => null);
        if (cancelled || !data?.success || !data?.found || !data?.client) return;
        setForm((prev) => ({
          ...prev,
          name: data.client.name || prev.name,
          phone: data.client.phone ? formatPhone(data.client.phone) : prev.phone,
          address: data.client.address || prev.address,
        }));
      } catch {
        // Ignora errores transitorios de red en autocompletado
      }
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [form.dni, refToken]);

  const product = useMemo(
    () => products.find((p) => p.id === form.productId) || null,
    [products, form.productId]
  );
  const plans = product?.plans || [];
  const count = Number(form.installmentCount) || plans[0]?.cuotas || 0;
  const plan = plans.find((p) => p.cuotas === count) || null;
  const isCash = Boolean(product?.isCash);
  const stock = Math.max(1, Math.trunc(Number(product?.stock) || 1));
  const quantity = isCash ? 1 : Math.max(1, Math.trunc(Number(form.quantity)) || 1);
  const unitPrice = Number(product?.costPrice) || 0;
  // DINERO: el solicitante captura libremente el monto; no hay stock que lo limite.
  const rawAmount = Number(form.amount);
  const amount = Number.isFinite(rawAmount) && rawAmount > 0 ? round2(rawAmount) : 0;
  const principal = isCash ? amount : round2(unitPrice * quantity);
  const rate = Number(plan?.rate) || 0;

  // DINERO: la tasa es por período, por eso el interés por cuota se multiplica
  // por el número de cuotas. Productos: la tasa se aplica una sola vez.
  const interestPerInstallment = round2(principal * (rate / 100));
  const interestAmount = !isCash && rate > 0
    ? round2(Math.max(0, computeInstallmentSalePrice(principal, rate) - principal))
    : round2(interestPerInstallment * (isCash ? count : 1));
  const rawDown = Number(form.downPayment);
  const down = Number.isFinite(rawDown) && rawDown > 0 ? Math.min(rawDown, principal) : 0;
  const total = round2(principal + interestAmount - down);
  const installmentAmounts = (() => {
    if (count <= 0) return [round2(total)];
    const rawBase = total / count;
    let base = Math.ceil(rawBase - 1e-9);
    if (base * (count - 1) > total + 1e-9) base = Math.floor(rawBase);
    return Array.from({ length: count }, (_, i) =>
      i === count - 1 ? round2(Math.max(0, total - base * (count - 1))) : round2(base)
    );
  })();

  const patch = (key: keyof typeof form, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!form.name.trim() || !form.dni.trim() || !form.phone.trim() || !form.address.trim()) {
      setError('Completa nombre, cédula, teléfono y dirección.');
      return;
    }
    if (!isValidDni(form.dni)) {
      setError(DNI_ERROR);
      return;
    }
    if (!isValidPhone(form.phone)) {
      setError(PHONE_ERROR);
      return;
    }
    if (!product) {
      setError('Selecciona un producto disponible.');
      return;
    }
    if (!plan) {
      setError('Selecciona una cantidad de cuotas con tasa activa.');
      return;
    }
    if (isCash && !(principal > 0)) {
      setError('Ingresa un monto a financiar mayor a cero.');
      return;
    }
    if (!isCash && (quantity < 1 || quantity > stock)) {
      setError(`La cantidad debe estar entre 1 y ${stock}.`);
      return;
    }
    if (down > principal) {
      setError('El abono inicial no puede superar el monto del producto.');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/lead-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name,
          dni: form.dni,
          phone: form.phone,
          address: form.address,
          productId: form.productId,
          quantity,
          ...(isCash ? { requestedAmount: principal } : {}),
          installmentCount: count,
          downPayment: down,
          ...(refToken ? { ref: refToken } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || 'No se pudo enviar la solicitud. Intenta nuevamente.');
        return;
      }
      setSent({ leadId: data.leadId, message: data.message });
      // Notificar a otras pestañas (dashboard) que se creó una nueva solicitud
      // pública para que se refleje inmediatamente en el KPI sin recargar.
      // La API solo devuelve { success, message, leadId }, así que reconstruimos
      // el objeto lead con los datos del formulario antes de difundirlo.
      if (typeof window !== 'undefined' && typeof window.BroadcastChannel !== 'undefined') {
        const bc = new window.BroadcastChannel('crediflux-leads');
        try {
          bc.postMessage({
            type: 'lead-created',
            lead: {
              id: data.leadId,
              name: form.name,
              dni: form.dni,
              phone: form.phone,
              address: form.address,
              productId: form.productId,
              productName: product?.name || 'Producto',
              quantity,
              principal,
              interestRate: Number(plan?.rate) || 0,
              installmentCount: count,
              totalAmount: total,
              downPayment: down,
              status: 'pendiente',
              createdAt: new Date().toISOString(),
            },
          });
        } finally {
          bc.close();
        }
      }
    } catch {
      setError('No se pudo conectar con el servidor. Intenta nuevamente.');
    } finally {
      setSaving(false);
    }
  };

  if (sent) {
    return (
      <section className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-6 text-center">
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-400 text-xl">✓</div>
        <h2 className="text-lg font-bold text-emerald-300">¡Solicitud enviada!</h2>
        <p className="mt-1.5 text-xs text-slate-300 sm:text-sm">{sent.message}</p>
        <p className="mt-2 text-[11px] text-slate-400">Referencia: {sent.leadId}</p>
      </section>
    );
  }

  if (products.length === 0) {
    return (
      <section className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-6 text-center">
        <h2 className="text-base font-bold text-amber-300">Sin productos disponibles</h2>
        <p className="mt-1.5 text-xs text-slate-300 sm:text-sm">
          No hay productos activos con planes de cuotas configurados en este momento. Intenta más tarde.
        </p>
      </section>
    );
  }

  const field = 'mt-1 w-full rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-2 text-sm text-slate-100 outline-none focus:ring-2 focus:ring-emerald-500/40';
  const label = 'block text-[11px] font-semibold uppercase tracking-wide text-slate-400';
  const section = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5';
  const heading = 'mb-3 text-xs font-bold uppercase tracking-wide text-emerald-400';

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <section className={section}>
        <h2 className={heading}>Datos del solicitante</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={label}>Cédula *
            <input className={field} value={form.dni} onChange={(e) => patch('dni', formatDni(e.target.value))} required inputMode="numeric" maxLength={12} placeholder="V-19.123.456" />
          </label>
          <label className={label}>Nombre completo *
            <input className={field} value={form.name} onChange={(e) => patch('name', e.target.value)} required autoComplete="name" placeholder="Nombre y apellidos" />
          </label>
          <label className={label}>Teléfono *
            <input className={field} type="tel" value={form.phone} onChange={(e) => patch('phone', formatPhone(e.target.value))} required inputMode="numeric" maxLength={12} autoComplete="tel" placeholder="0412-1234567" />
          </label>
          <label className={label}>Dirección *
            <input className={field} value={form.address} onChange={(e) => patch('address', e.target.value)} required autoComplete="street-address" placeholder="Ciudad, urbanización, casa/apto" />
          </label>
        </div>
      </section>

      <section className={section}>
        <h2 className={heading}>Financiamiento solicitado</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={label}>Producto *
            <select className={field} value={form.productId} onChange={(e) => {
              const next = products.find((p) => p.id === e.target.value);
              patch('productId', e.target.value);
              setForm((prev) => ({
                ...prev,
                productId: e.target.value,
                quantity: '1',
                amount: next?.isCash && next.costPrice > 0 ? String(next.costPrice) : '',
                installmentCount: String(next?.plans[0]?.cuotas || ''),
                downPayment: '',
              }));
            }} required>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.isCash ? `${p.name} — Monto libre` : p.name}
                </option>
              ))}
            </select>
          </label>
          {isCash ? (
            <label className={label}>Monto a financiar ($) *
              <input className={field} type="number" min="0.01" step="0.01" value={form.amount} onChange={(e) => patch('amount', e.target.value)} placeholder="0.00" required />
            </label>
          ) : null}
          <label className={label}>Cantidad de cuotas *
            <select className={field} value={form.installmentCount || (plans[0]?.cuotas ?? '')} onChange={(e) => patch('installmentCount', e.target.value)} required>
              {plans.map((p) => (
                <option key={p.cuotas} value={p.cuotas}>
                  {isCash ? `${p.cuotas} cuotas • ${p.rate}% de interés` : `${p.cuotas} cuotas`}
                </option>
              ))}
            </select>
          </label>
          <label className={label}>Abono inicial (opcional)
            <input className={field} type="number" min="0" max={principal} step="0.01" value={form.downPayment} onChange={(e) => patch('downPayment', e.target.value)} placeholder="0.00" />
          </label>
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-emerald-500/25 bg-emerald-500/5">
        <header className="flex items-center gap-2.5 border-b border-emerald-500/20 px-4 py-3 sm:px-5">
          <span aria-hidden="true" className="h-4 w-1 shrink-0 rounded-full bg-emerald-400" />
          <h2 className="text-xs font-bold uppercase tracking-wide text-emerald-300 sm:text-sm">Resumen de tu solicitud</h2>
        </header>
        <div className="px-4 py-4 sm:px-5 sm:py-5">
          <dl className="grid gap-2.5 text-xs sm:text-sm">
            {isCash ? (
              <>
                <div className="flex items-baseline justify-between gap-4"><dt className="text-slate-400">Interés a pagar por cuota</dt><dd className="text-right font-semibold tabular-nums text-amber-300">{fmtUsd(interestPerInstallment)}</dd></div>
                <div className="flex items-baseline justify-between gap-4"><dt className="text-slate-400">Monto base de préstamo</dt><dd className="text-right font-semibold tabular-nums text-slate-100">{fmtUsd(principal)}</dd></div>
              </>
            ) : (
              <>
                <div className="flex items-baseline justify-between gap-4"><dt className="text-slate-400">Monto del producto</dt><dd className="text-right font-semibold tabular-nums text-slate-100">{fmtUsd(principal + interestAmount)}</dd></div>
                <div>
                  <dt className="sr-only">Montos por cuota</dt>
                  <dd>
                    <details className="group rounded-xl border border-slate-700/60 bg-slate-900/30">
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-3 py-2.5 text-slate-300 [&::-webkit-details-marker]:hidden">
                        <span className="text-xs text-slate-400 sm:text-sm">Montos por cuota</span>
                        <span className="flex items-center gap-2">
                          <span className="text-xs font-semibold tabular-nums text-amber-300 sm:text-sm">
                            {installmentAmounts.length > 1 && installmentAmounts[0] === installmentAmounts[installmentAmounts.length - 2]
                              ? `${fmtUsd(installmentAmounts[0])} / cuota`
                              : `${fmtUsd(installmentAmounts[0])}…${fmtUsd(installmentAmounts[installmentAmounts.length - 1])}`}
                          </span>
                          <span aria-hidden="true" className="text-xs text-slate-500 transition-transform group-open:rotate-180">▼</span>
                        </span>
                      </summary>
                      <div className="space-y-1 border-t border-slate-700/60 px-3 py-2.5">
                        {installmentAmounts.map((amount, index) => (
                          <div key={index} className="flex items-center justify-between gap-4 rounded-md bg-slate-900/40 px-2.5 py-1.5 text-xs sm:text-sm">
                            <span className="text-slate-400">Cuota {index + 1}</span>
                            <span className="font-semibold tabular-nums text-amber-300">{fmtUsd(amount)}</span>
                          </div>
                        ))}
                      </div>
                    </details>
                  </dd>
                </div>
              </>
            )}
            {down > 0 && <div className="flex items-baseline justify-between gap-4"><dt className="text-slate-400">Abono inicial</dt><dd className="text-right font-semibold tabular-nums text-slate-100">-{fmtUsd(down)}</dd></div>}
            {isCash && (
              <div className="mt-2 flex items-baseline justify-between gap-4 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-3 sm:px-4">
                <dt className="text-xs font-semibold text-slate-200 sm:text-sm">Total a pagar (Capital + Intereses)</dt>
                <dd className="text-lg font-bold tabular-nums text-emerald-300 sm:text-xl">{fmtUsd(total)}</dd>
              </div>
            )}
          </dl>
        </div>
      </section>

      {error && <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300 sm:text-sm">{error}</p>}

      <button type="submit" disabled={saving} className="w-full rounded-xl bg-emerald-500 px-5 py-3 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50">
        {saving ? 'Enviando solicitud…' : 'Enviar solicitud de financiamiento'}
      </button>
    </form>
  );
}
