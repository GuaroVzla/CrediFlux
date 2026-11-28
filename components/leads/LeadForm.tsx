'use client';

import { useMemo, useState } from 'react';
import { fmtUsd } from '@/shared/lib/format';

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
  const [form, setForm] = useState({
    name: '', dni: '', phone: '', address: '',
    productId: products[0]?.id || '', quantity: '1', installmentCount: '', downPayment: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState<{ leadId: string; message: string } | null>(null);

  const product = useMemo(
    () => products.find((p) => p.id === form.productId) || null,
    [products, form.productId]
  );
  const plans = product?.plans || [];
  const count = Number(form.installmentCount) || plans[0]?.cuotas || 0;
  const plan = plans.find((p) => p.cuotas === count) || null;
  const isCash = Boolean(product?.isCash);
  const stock = Math.max(1, Math.trunc(Number(product?.stock) || 1));
  const quantity = Math.max(1, Math.trunc(Number(form.quantity)) || 1);
  const unitPrice = Number(product?.costPrice) || 0;
  const principal = round2(unitPrice * quantity);
  const rate = Number(plan?.rate) || 0;

  // DINERO: la tasa es por período, por eso el interés por cuota se multiplica
  // por el número de cuotas. Productos: la tasa se aplica una sola vez.
  const interestPerInstallment = round2(principal * (rate / 100));
  const interestAmount = round2(interestPerInstallment * (isCash ? count : 1));
  const rawDown = Number(form.downPayment);
  const down = Number.isFinite(rawDown) && rawDown > 0 ? Math.min(rawDown, principal) : 0;
  const total = round2(principal + interestAmount - down);
  const perInstallment = count > 0 ? round2(total / count) : 0;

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
    if (!product) {
      setError('Selecciona un producto disponible.');
      return;
    }
    if (!plan) {
      setError('Selecciona una cantidad de cuotas con tasa activa.');
      return;
    }
    if (quantity < 1 || quantity > stock) {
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
          No hay productos con existencia y planes de cuotas activos en este momento. Intenta más tarde.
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
          <label className={label}>Nombre completo *
            <input className={field} value={form.name} onChange={(e) => patch('name', e.target.value)} required autoComplete="name" placeholder="Nombre y apellidos" />
          </label>
          <label className={label}>Cédula *
            <input className={field} value={form.dni} onChange={(e) => patch('dni', e.target.value)} required placeholder="V-12.345.678" />
          </label>
          <label className={label}>Teléfono *
            <input className={field} type="tel" value={form.phone} onChange={(e) => patch('phone', e.target.value)} required autoComplete="tel" placeholder="0412-1234567" />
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
              setForm((prev) => ({ ...prev, productId: e.target.value, quantity: '1', installmentCount: String(next?.plans[0]?.cuotas || ''), downPayment: '' }));
            }} required>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name} — {fmtUsd(p.costPrice)} (stock {p.stock})</option>
              ))}
            </select>
          </label>
          {isCash && (
            <label className={label}>Cantidad *
              <input className={field} type="number" min="1" max={stock} step="1" value={form.quantity} onChange={(e) => patch('quantity', e.target.value)} required />
            </label>
          )}
          <label className={label}>Cantidad de cuotas *
            <select className={field} value={form.installmentCount || (plans[0]?.cuotas ?? '')} onChange={(e) => patch('installmentCount', e.target.value)} required>
              {plans.map((p) => (
                <option key={p.cuotas} value={p.cuotas}>{p.cuotas} cuotas • {p.rate}% de interés</option>
              ))}
            </select>
          </label>
          <label className={label}>Abono inicial (opcional)
            <input className={field} type="number" min="0" max={principal} step="0.01" value={form.downPayment} onChange={(e) => patch('downPayment', e.target.value)} placeholder="0.00" />
          </label>
        </div>
      </section>

      <section className="rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-4 sm:p-5">
        <h2 className="mb-3 text-xs font-bold uppercase tracking-wide text-emerald-300">Resumen de tu solicitud</h2>
        <dl className="grid gap-2 text-xs sm:grid-cols-2 sm:text-sm">
          {isCash ? (
            <>
              <div className="flex justify-between gap-3"><dt className="text-slate-400">Interés a pagar por cuota</dt><dd className="font-semibold tabular-nums text-amber-300">{fmtUsd(interestPerInstallment)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-slate-400">Monto base de préstamo</dt><dd className="font-semibold tabular-nums text-slate-100">{fmtUsd(principal)}</dd></div>
              <div className="flex justify-between gap-3 border-t border-emerald-500/20 pt-2 sm:col-span-2"><dt className="font-semibold text-slate-300">Total a pagar (Capital + Intereses)</dt><dd className="font-bold tabular-nums text-emerald-300">{fmtUsd(total)}</dd></div>
            </>
          ) : (
            <>
              <div className="flex justify-between gap-3"><dt className="text-slate-400">Monto del producto</dt><dd className="font-semibold tabular-nums text-slate-100">{fmtUsd(principal)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-slate-400">Interés ({rate}%)</dt><dd className="font-semibold tabular-nums text-amber-300">{fmtUsd(interestAmount)}</dd></div>
              <div className="flex justify-between gap-3 border-t border-emerald-500/20 pt-2 sm:col-span-2"><dt className="font-semibold text-slate-300">Monto de las cuotas</dt><dd className="font-bold tabular-nums text-emerald-300">{fmtUsd(total)}</dd></div>
            </>
          )}
          {down > 0 && <div className="flex justify-between gap-3"><dt className="text-slate-400">Abono inicial</dt><dd className="font-semibold tabular-nums text-slate-100">-{fmtUsd(down)}</dd></div>}
          {isCash && quantity > 1 && <div className="flex justify-between gap-3"><dt className="text-slate-400">Cantidad</dt><dd className="font-semibold tabular-nums text-slate-100">{quantity}</dd></div>}
          <div className="flex justify-between gap-3 sm:col-span-2"><dt className="text-slate-400">Cuota estimada ({count} pagos)</dt><dd className="font-bold tabular-nums text-emerald-300">{fmtUsd(perInstallment)}</dd></div>
        </dl>
        <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] leading-relaxed text-amber-200 sm:text-xs">
          <p className="font-semibold">{PAYMENT_NOTICE}</p>
          <p className="mt-1 text-slate-300">
            Tu solicitud quedará sujeta a aprobación. Al aprobarla, el administrador define la frecuencia de pago y la fecha de inicio; con esos datos se calculan las fechas de vencimiento de cada cuota.
          </p>
        </div>
      </section>

      {error && <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300 sm:text-sm">{error}</p>}

      <button type="submit" disabled={saving} className="w-full rounded-xl bg-emerald-500 px-5 py-3 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50">
        {saving ? 'Enviando solicitud…' : 'Enviar solicitud de financiamiento'}
      </button>
    </form>
  );
}
