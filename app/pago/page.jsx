'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { DNI_ERROR, formatDni, isValidDni } from '@/shared/lib/contact-masks.js';
import { computeAbonoPreview } from '@/modules/payments/abono-preview';

const MAX_RECEIPT_BYTES = 4 * 1024 * 1024;

const money = (value) => `$${(Number(value) || 0).toFixed(2)}`;

const longDate = (value = new Date()) =>
  value.toLocaleDateString('es-VE', { day: '2-digit', month: 'long', year: 'numeric' });

/**
 * Enlace público de reporte de pagos.
 *
 * El cliente se identifica con su cédula, elige un financiamiento activo y
 * envía el monto con el comprobante. El administrador valida y aprueba el
 * reporte desde la bandeja del dashboard; aquí nunca se modifica la cartera.
 */
export default function PagoPage() {
  const [refToken, setRefToken] = useState('');
  const [dni, setDni] = useState(() => formatDni(''));
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [client, setClient] = useState(null);
  const [loans, setLoans] = useState([]);
  const [selected, setSelected] = useState(null);
  const [paymentType, setPaymentType] = useState('cuota');
  const [abono, setAbono] = useState(false);
  const [amount, setAmount] = useState('');
  const [expectedAmount, setExpectedAmount] = useState('');
  const [receipt, setReceipt] = useState(null);
  const [noReceipt, setNoReceipt] = useState(false);
  const [paidAmountBs, setPaidAmountBs] = useState('');
  const [exchangeRate, setExchangeRate] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const receiptInputRef = useRef(null);

  useEffect(() => {
    setRefToken(new URLSearchParams(window.location.search).get('ref') || '');
  }, []);

  useEffect(() => {
    if (!receipt) {
      setPreviewUrl('');
      return undefined;
    }
    const url = URL.createObjectURL(receipt);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [receipt]);

  const isCash = selected?.type === 'dinero';
  const today = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const rateValue = Number(exchangeRate?.rate) || 0;
  const bsNum = Number(paidAmountBs);
  const usdFromBs = noReceipt && rateValue > 0 && Number.isFinite(bsNum) && bsNum > 0
    ? Number((bsNum / rateValue).toFixed(2))
    : null;
  const expectedRef = Number(expectedAmount) || 0;
  const montoIngresado = Number(amount) || 0;
  const referenceAmount = expectedRef > 0 ? expectedRef : montoIngresado;
  const deficitFromUsd = expectedRef > 0 && montoIngresado > 0 && montoIngresado < expectedRef - 0.009
    ? Number((expectedRef - montoIngresado).toFixed(2))
    : 0;
  const deficitFromBs = noReceipt && usdFromBs != null && referenceAmount > 0 && usdFromBs < referenceAmount - 0.009
    ? Number((referenceAmount - usdFromBs).toFixed(2))
    : 0;
  const deficitUsd = noReceipt ? deficitFromBs : deficitFromUsd;

  useEffect(() => {
    if (!noReceipt || rateValue <= 0) return;
    const bs = Number(paidAmountBs);
    if (Number.isFinite(bs) && bs > 0) {
      setAmount((bs / rateValue).toFixed(2));
    } else if (!paidAmountBs || Number(paidAmountBs) <= 0) {
      setAmount('');
    }
  }, [noReceipt, paidAmountBs, rateValue]);

  // Vista previa reactiva del abono: se recalcula en cada cambio del monto
  // mientras el modo Abono está activo en un financiamiento de producto.
  const effectivePreviewAmount = noReceipt && usdFromBs != null ? usdFromBs : amount;
  const abonoPreview = useMemo(() => {
    if (!selected || isCash || (!abono && !noReceipt)) return null;
    return computeAbonoPreview(selected.pendingList || [], effectivePreviewAmount, today);
  }, [selected, isCash, abono, noReceipt, effectivePreviewAmount, today]);

  const resetForm = () => {
    setSelected(null);
    setPaymentType('cuota');
    setAbono(false);
    setAmount('');
    setExpectedAmount('');
    setReceipt(null);
    setNoReceipt(false);
    setPaidAmountBs('');
    setFormError('');
    if (receiptInputRef.current) receiptInputRef.current.value = '';
  };

  const searchClient = async (event) => {
    event?.preventDefault?.();
    const cleanDni = dni.trim();
    if (!cleanDni.replace(/\D/g, '')) {
      setSearchError('Ingresa tu número de cédula.');
      return;
    }
    if (!isValidDni(cleanDni)) {
      setSearchError(DNI_ERROR);
      return;
    }
    setSearching(true);
    setSearchError('');
    setClient(null);
    setLoans([]);
    resetForm();
    try {
      const query = new URLSearchParams({ ref: refToken, dni: cleanDni });
      const res = await fetch(`/api/payment-link?${query.toString()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setSearchError(data.error || 'No se pudo consultar la cédula.');
        return;
      }
      if (!data.found) {
        setSearchError(data.error || 'No encontramos un cliente con esa cédula en este enlace.');
        return;
      }
      setClient(data.client);
      setLoans(Array.isArray(data.loans) ? data.loans : []);
      setExchangeRate(data.exchangeRate && Number(data.exchangeRate.rate) > 0 ? data.exchangeRate : null);
    } catch {
      setSearchError('No se pudo conectar con el servidor. Revisa tu conexión.');
    } finally {
      setSearching(false);
    }
  };

  const selectLoan = (loan) => {
    setSelected(loan);
    setFormError('');
    setReceipt(null);
    setNoReceipt(false);
    setPaidAmountBs('');
    if (receiptInputRef.current) receiptInputRef.current.value = '';
    if (loan.type === 'dinero') {
      setPaymentType('interest_only');
      setAbono(false);
      const next = loan.nextInstallment ? Number(loan.nextInstallment.amount).toFixed(2) : '';
      setAmount(next);
      setExpectedAmount(next);
    } else {
      setPaymentType('cuota');
      setAbono(false);
      const next = loan.nextInstallment ? Number(loan.nextInstallment.amount).toFixed(2) : '';
      setAmount(next);
      setExpectedAmount(next);
    }
  };

  const toggleAbono = (checked) => {
    setAbono(checked);
    setFormError('');
    if (!checked && selected?.type !== 'dinero') {
      setPaymentType('cuota');
      const next = selected?.nextInstallment ? Number(selected.nextInstallment.amount).toFixed(2) : '';
      setAmount(next);
      setExpectedAmount(next);
    } else if (checked && selected?.type !== 'dinero') {
      setPaymentType('abono');
      setExpectedAmount('');
    }
  };

  const changeCashType = (type) => {
    setPaymentType(type);
    setFormError('');
    if (type === 'interest_only') {
      const next = selected?.nextInstallment ? Number(selected.nextInstallment.amount).toFixed(2) : '';
      setAmount(next);
      setExpectedAmount(next);
    } else {
      setAmount('');
      setExpectedAmount('');
    }
  };

  const pickReceipt = (event) => {
    const file = event.target.files?.[0] || null;
    setFormError('');
    if (!file) {
      setReceipt(null);
      return;
    }
    if (!String(file.type || '').startsWith('image/')) {
      setFormError('El comprobante debe ser una imagen (PNG, JPG o JPEG).');
      event.target.value = '';
      return;
    }
    if (file.size > MAX_RECEIPT_BYTES) {
      setFormError('El comprobante supera el máximo de 4 MB. Comprime la imagen e inténtalo de nuevo.');
      event.target.value = '';
      return;
    }
    setReceipt(file);
  };

  /**
   * El cliente puede reportar sin comprobante; en ese caso declara el monto
   * cancelado en bolívares y se descarta cualquier archivo ya seleccionado.
   */
  const toggleNoReceipt = (checked) => {
    setNoReceipt(checked);
    setFormError('');
    if (checked) {
      setReceipt(null);
      if (receiptInputRef.current) receiptInputRef.current.value = '';
      const currentUsd = Number(amount);
      if (Number.isFinite(currentUsd) && currentUsd > 0 && rateValue > 0) {
        setPaidAmountBs((currentUsd * rateValue).toFixed(2));
      } else {
        setPaidAmountBs('');
      }
    } else {
      setPaidAmountBs('');
    }
  };

  const handlePaidAmountBsChange = (raw) => {
    setPaidAmountBs(raw);
    setFormError('');
    const bs = Number(raw);
    if (rateValue > 0 && Number.isFinite(bs) && bs > 0) {
      setAmount((bs / rateValue).toFixed(2));
    } else {
      setAmount('');
    }
  };

  const submitReport = async (event) => {
    event.preventDefault();
    if (!selected) return;
    setFormError('');
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setFormError('Ingresa un monto mayor que cero.');
      return;
    }
    if (!isCash && paymentType === 'cuota') {
      const expected = Number(selected.nextInstallment?.amount || 0);
      if (Math.abs(numericAmount - expected) > 0.01) {
        setFormError(`El monto debe coincidir con la cuota pendiente (${money(expected)}).`);
        return;
      }
    }
    const numericPaidBs = Number(paidAmountBs);
    if (noReceipt) {
      if (!Number.isFinite(numericPaidBs) || numericPaidBs <= 0) {
        setFormError('Ingresa el monto cancelado en bolívares.');
        return;
      }
    } else if (!receipt) {
      setFormError('Adjunta el comprobante de pago antes de enviar el reporte.');
      return;
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('ref', refToken);
      formData.append('dni', client?.dni || dni.trim());
      formData.append('loanId', String(selected.id));
      formData.append('paymentType', paymentType);
      formData.append('amount', numericAmount.toFixed(2));
      formData.append('reportedDate', today);
      if (noReceipt) {
        formData.append('withoutReceipt', 'true');
        formData.append('paidAmountBs', numericPaidBs.toFixed(2));
      } else {
        formData.append('receiptFile', receipt);
      }

      const res = await fetch('/api/payment-link', { method: 'POST', body: formData });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setFormError(data.error || 'No se pudo enviar el reporte de pago.');
        return;
      }
      setSent(true);
      // Notificar a otras pestañas (dashboard) que llegó un reporte de pago
      // para que la bandeja y el KPI se refresquen sin recargar la página.
      if (typeof window !== 'undefined' && typeof window.BroadcastChannel !== 'undefined') {
        const bc = new window.BroadcastChannel('crediflux-payment-reports');
        try {
          bc.postMessage({ type: 'payment-report-created', reportId: data.reportId || null });
        } finally {
          bc.close();
        }
      }
    } catch {
      setFormError('No se pudo conectar con el servidor. Revisa tu conexión.');
    } finally {
      setSubmitting(false);
    }
  };

  const card = 'rounded-2xl border border-slate-800 bg-slate-900/60 shadow-lg';
  const field = 'w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2.5 text-sm text-slate-100 outline-none placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20';
  const label = 'block text-[11px] font-semibold uppercase tracking-wide text-slate-400';

  if (sent) {
    return (
      <main className="min-h-screen bg-[var(--background)] px-3 py-8 text-[var(--foreground)]">
        <div className="mx-auto w-full max-w-md space-y-4">
          <div className={`${card} p-6 text-center`}>
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-2xl text-emerald-400">✓</div>
            <h1 className="text-lg font-bold text-slate-100">Reporte enviado</h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              {noReceipt
                ? 'Recibimos tu reporte sin comprobante. Un administrador lo verificará y registrará el pago en tu financiamiento.'
                : 'Recibimos tu comprobante. Un administrador lo verificará y registrará el pago en tu financiamiento.'}
            </p>
            <button
              type="button"
              onClick={() => {
                setSent(false);
                resetForm();
              }}
              className="mt-5 w-full rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-emerald-400"
            >
              Enviar otro reporte
            </button>
          </div>
          <p className="text-center text-[11px] text-slate-400">
            No cierres el reporte hasta que el administrador confirme el pago.
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[var(--background)] px-3 py-6 text-[var(--foreground)] sm:px-4 sm:py-8">
      <div className="mx-auto w-full max-w-xl space-y-4">
        <header className="text-center">
          <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-emerald-400">CrediFlux</p>
          <h1 className="mt-1 text-2xl font-black tracking-tight text-slate-100 sm:text-3xl">Reportar pago</h1>
          <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-slate-400 sm:text-sm">
            Busca tu cédula, elige el financiamiento y reporta el pago con comprobante o sin él.
          </p>
        </header>

        {/* Cliente */}
        <section className={`${card} p-4 sm:p-5`} aria-labelledby="cliente-title">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 id="cliente-title" className="text-sm font-bold text-slate-100">Cliente</h2>
            {client && (
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-300">
                Verificado
              </span>
            )}
          </div>
          <form onSubmit={searchClient} className="flex items-end gap-2">
            <label className={`${label} flex-1`}>
              Número de cédula
              {/* Los gestores de autofill (extensiones) inyectan atributos como
                  autofill-information/autofill-prediction antes de hidratar. */}
              <input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                maxLength={12}
                suppressHydrationWarning
                value={dni}
                onChange={(event) => {
                  setDni(formatDni(event.target.value));
                  setSearchError('');
                }}
                placeholder="V-19.123.456"
                className={`${field} mt-1`}
              />
            </label>
            <button
              type="submit"
              disabled={searching}
              className="h-[42px] shrink-0 rounded-xl bg-emerald-500 px-4 text-sm font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-60"
            >
              {searching ? 'Buscando…' : 'Buscar'}
            </button>
          </form>

          {searchError && (
            <p role="alert" className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {searchError}
            </p>
          )}

          {client && (
            <div className="mt-3 rounded-xl border border-slate-700/70 bg-slate-950/40 px-3 py-2">
              <p className="text-sm font-semibold text-slate-100">{client.name}</p>
              <p className="text-xs text-slate-400">Cédula: {client.dni}</p>
            </div>
          )}
        </section>

        {/* Obligaciones activas */}
        {client && !selected && (
          <section className={`${card} p-4 sm:p-5`} aria-labelledby="obligaciones-title">
            <h2 id="obligaciones-title" className="mb-3 text-sm font-bold text-slate-100">Financiamientos activos</h2>
            {loans.length === 0 ? (
              <p className="rounded-xl border border-slate-700/70 bg-slate-950/40 px-3 py-4 text-center text-xs text-slate-400">
                No tienes financiamientos activos con saldo pendiente.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {loans.map((loan) => (
                  <li key={loan.id} className="rounded-2xl border border-slate-700/70 bg-slate-950/40 p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-100">
                          {loan.productName || (loan.type === 'dinero' ? 'Préstamo de dinero' : 'Financiamiento')}
                        </p>
                        <p className="mt-0.5 text-[11px] uppercase tracking-wide text-slate-400">
                          {loan.type === 'dinero' ? 'Préstamo de dinero' : 'Financiamiento de producto'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => selectLoan(loan)}
                        className="shrink-0 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                      >
                        Seleccionar
                      </button>
                    </div>
                    <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-slate-400">
                      {loan.type === 'dinero' ? (
                        <>
                          <div><dt className="inline">Capital pendiente: </dt><dd className="inline font-semibold text-slate-200">{money(loan.remainingPrincipal)}</dd></div>
                          <div><dt className="inline">Intereses pendientes: </dt><dd className="inline font-semibold text-slate-200">{money(loan.pendingBalance)}</dd></div>
                        </>
                      ) : (
                        <>
                          <div><dt className="inline">Próxima cuota: </dt><dd className="inline font-semibold text-slate-200">{loan.nextInstallment ? money(loan.nextInstallment.amount) : '—'}</dd></div>
                          <div><dt className="inline">Cuotas restantes: </dt><dd className="inline font-semibold text-slate-200">{loan.pendingInstallments}</dd></div>
                          <div className="col-span-2"><dt className="inline">Saldo total: </dt><dd className="inline font-semibold text-emerald-300">{money(loan.pendingBalance)}</dd></div>
                        </>
                      )}
                    </dl>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {/* Formulario de reporte */}
        {client && selected && (
          <section className={`${card} p-4 sm:p-5`} aria-labelledby="reporte-title">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 id="reporte-title" className="text-sm font-bold text-slate-100">Reporte de pago</h2>
              <button type="button" onClick={resetForm} className="text-xs font-semibold text-slate-400 hover:text-slate-200">
                Cambiar financiamiento
              </button>
            </div>

            <div className="mb-4 rounded-xl border border-slate-700/70 bg-slate-950/40 px-3 py-2">
              <p className="truncate text-sm font-semibold text-slate-100">
                {selected.productName || (selected.type === 'dinero' ? 'Préstamo de dinero' : 'Financiamiento')}
              </p>
              <p className="text-[11px] uppercase tracking-wide text-slate-400">
                {selected.type === 'dinero' ? 'Préstamo de dinero' : 'Financiamiento de producto'}
              </p>
            </div>

            <form onSubmit={submitReport} className="space-y-4">
              {isCash ? (
                <div>
                  <p className={label}>Tipo de pago</p>
                  <div className="mt-1 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => changeCashType('interest_only')}
                      aria-pressed={paymentType === 'interest_only'}
                      className={`rounded-xl border px-3 py-2.5 text-left text-xs font-semibold transition-colors ${
                        paymentType === 'interest_only'
                          ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                          : 'border-slate-700 bg-slate-950/40 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      Pagar cuota de intereses
                    </button>
                    <button
                      type="button"
                      onClick={() => changeCashType('capital')}
                      aria-pressed={paymentType === 'capital'}
                      className={`rounded-xl border px-3 py-2.5 text-left text-xs font-semibold transition-colors ${
                        paymentType === 'capital'
                          ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                          : 'border-slate-700 bg-slate-950/40 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      Abonar a capital (préstamo base)
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-700/70 bg-slate-950/40 px-3 py-2.5">
                  <div>
                    <p className="text-xs font-semibold text-slate-200">Abono</p>
                    <p className="text-[11px] text-slate-400">Actívalo para pagar un monto distinto a la cuota.</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={abono}
                    onClick={() => toggleAbono(!abono)}
                    className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${abono ? 'bg-emerald-500' : 'bg-slate-700'}`}
                  >
                    <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-transform ${abono ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className={label}>
                  Monto a pagar (USD)
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    inputMode="decimal"
                    value={amount}
                    onChange={(event) => {
                      setAmount(event.target.value);
                      setFormError('');
                    }}
                    readOnly={!isCash && !abono}
                    aria-readonly={!isCash && !abono}
                    className={`${field} mt-1 ${!isCash && !abono ? 'opacity-70' : ''}`}
                  />
                </label>
                <label className={label}>
                  Fecha del pago
                  <input type="text" readOnly value={longDate(new Date(`${today}T12:00:00`))} className={`${field} mt-1 opacity-70`} />
                </label>
              </div>

              {/* Comprobante */}
              <div>
                <p className={label}>Comprobante de pago</p>
                <input
                  ref={receiptInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/jpg"
                  onChange={pickReceipt}
                  className="sr-only"
                  id="receipt-file"
                />
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  {!noReceipt && (
                    <>
                      <label
                        htmlFor="receipt-file"
                        className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-700 bg-slate-950/40 px-3 py-2 text-xs font-semibold text-slate-200 hover:border-emerald-500/60 hover:text-emerald-200"
                      >
                        📎 {receipt ? 'Cambiar comprobante' : 'Adjuntar comprobante'}
                      </label>
                      {receipt && <span className="truncate text-[11px] text-slate-400">{receipt.name}</span>}
                    </>
                  )}
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-700 bg-slate-950/40 px-3 py-2 text-xs font-semibold text-slate-200 hover:border-emerald-500/60 hover:text-emerald-200">
                    <input
                      type="checkbox"
                      checked={noReceipt}
                      onChange={(event) => toggleNoReceipt(event.target.checked)}
                      className="h-4 w-4 accent-emerald-500"
                    />
                    No cuento con comprobante de pago
                  </label>
                </div>
                {noReceipt && (
                  <div className="mt-3 space-y-2">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                      <label className={`${label} flex-1 min-w-0`}>
                        Monto pagado en Bs
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          inputMode="decimal"
                          value={paidAmountBs}
                          onChange={(event) => handlePaidAmountBsChange(event.target.value)}
                          placeholder="0,00"
                          className={`${field} mt-1`}
                        />
                      </label>

                      <div className="flex items-end gap-2 sm:pb-0">
                        <div
                          className="inline-flex h-[42px] items-center rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3 text-[11px] font-bold text-cyan-200 whitespace-nowrap"
                          title={exchangeRate?.fetchedAt ? `Actualizada: ${exchangeRate.fetchedAt}` : 'Tasa del día'}
                        >
                          Tasa del día: {rateValue > 0 ? rateValue.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'} Bs/$
                        </div>

                        <div className="inline-flex h-[42px] min-w-[132px] items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 text-sm font-bold text-emerald-300 whitespace-nowrap">
                          {usdFromBs != null ? `$${usdFromBs.toFixed(2)}` : '$0.00'}
                        </div>
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Equivalente calculado: <span className="font-semibold text-emerald-300">{usdFromBs != null ? `$${usdFromBs.toFixed(2)}` : '$0.00'}</span>
                      {rateValue <= 0 && <span className="text-amber-300"> · Tasa no disponible; no se puede calcular el equivalente.</span>}
                    </p>
                  </div>
                )}
                {!noReceipt && previewUrl && (
                  <img
                    src={previewUrl}
                    alt="Vista previa del comprobante"
                    className="mt-2 max-h-40 w-full rounded-xl border border-slate-700 object-contain"
                  />
                )}
              </div>

              {deficitUsd > 0 && (
                <p role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  Para el próximo pago de intereses se le sumará el restante de ${deficitUsd.toFixed(2)}
                </p>
              )}

              {formError && (
                <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {formError}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-xl bg-emerald-500 px-4 py-3 text-sm font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-60"
              >
                {submitting ? 'Enviando reporte…' : 'Enviar reporte de pago'}
              </button>
            </form>

            {/* Resumen actualizado */}
            <div className="mt-4 rounded-xl border border-slate-700/70 bg-slate-950/40 p-3">
              <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Resumen de la deuda</p>
              {selected.type === 'dinero' ? (
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs text-slate-400">
                  <div><dt className="inline">Capital pendiente: </dt><dd className="inline font-semibold text-slate-100">{money(selected.remainingPrincipal)}</dd></div>
                  <div><dt className="inline">Intereses pendientes: </dt><dd className="inline font-semibold text-slate-100">{money(selected.pendingBalance)}</dd></div>
                  <div><dt className="inline">Cuotas de interés: </dt><dd className="inline font-semibold text-slate-100">{selected.pendingInstallments}</dd></div>
                </dl>
              ) : abonoPreview ? (
                <>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs text-slate-400">
                  <div><dt className="inline">Monto a abonar: </dt><dd className="inline font-semibold text-slate-100">{money(abonoPreview.requested)}</dd></div>
                  <div><dt className="inline">Saldo actual: </dt><dd className="inline font-semibold text-slate-100">{money(abonoPreview.currentBalance)}</dd></div>
                  <div><dt className="inline">Aplicado a vencidas: </dt><dd className="inline font-semibold text-amber-300">{money(abonoPreview.appliedToOverdue)}</dd></div>
                  <div><dt className="inline">Aplicado a vigentes: </dt><dd className="inline font-semibold text-cyan-300">{money(abonoPreview.appliedToUpcoming)}</dd></div>
                  <div><dt className="inline">Cuotas cubiertas: </dt><dd className="inline font-semibold text-slate-100">{abonoPreview.covered}</dd></div>
                  <div><dt className="inline">Total aplicado: </dt><dd className="inline font-semibold text-emerald-300">{money(abonoPreview.applied)}</dd></div>
                  <div className="col-span-2 pt-1 border-t border-slate-800">
                    <dt className="inline">Nuevo saldo proyectado: </dt>
                    <dd className="inline font-bold text-emerald-300">{money(abonoPreview.resultingBalance)}</dd>
                  </div>
                </dl>
                {abonoPreview.requested <= 0 && (
                  <p className="mt-2 text-[11px] text-slate-400">Ingresa un monto para ver la proyección del abono.</p>
                )}
                {abonoPreview.exceedsBalance && (
                  <p role="status" className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                    El monto supera el saldo pendiente. Se aplicarán como máximo {money(abonoPreview.currentBalance)}.
                  </p>
                )}
                {abonoPreview.partial && (
                  <p className="mt-2 text-[11px] text-slate-400">
                    La cuota #{abonoPreview.partial.number} quedará con saldo{' '}
                    <span className="font-semibold text-amber-300">{money(abonoPreview.partial.remaining)}</span>.
                  </p>
                )}
                {abonoPreview.rows.length > 0 && (
                  <ul className="mt-3 max-h-48 space-y-1 overflow-auto border-t border-slate-800 pt-2">
                    {abonoPreview.rows.map((row) => (
                      <li key={row.number} className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                        <span>
                          Cuota #{row.number}
                          {row.dueDate ? ` · ${row.dueDate}` : ''}
                        </span>
                        <span className="tabular-nums">
                          <span className="text-slate-400">{money(row.expected)}</span>
                          <span className="mx-1 text-slate-400">→</span>
                          <span className={`font-semibold ${
                            row.status === 'pagada'
                              ? 'text-emerald-300'
                              : row.status === 'parcial'
                                ? 'text-amber-300'
                                : 'text-slate-300'
                          }`}>
                            {row.applied > 0 ? money(row.applied) : '—'}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                </>
              ) : (
                <>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs text-slate-400">
                  <div><dt className="inline">Cuotas restantes: </dt><dd className="inline font-semibold text-slate-100">{selected.pendingInstallments}</dd></div>
                  <div><dt className="inline">Próxima cuota: </dt><dd className="inline font-semibold text-slate-100">{selected.nextInstallment ? money(selected.nextInstallment.amount) : '—'}</dd></div>
                  <div className="col-span-2"><dt className="inline">Saldo total pendiente: </dt><dd className="inline font-semibold text-emerald-300">{money(selected.pendingBalance)}</dd></div>
                </dl>
                {Array.isArray(selected.pendingList) && selected.pendingList.length > 0 && (
                  <ul className="mt-3 max-h-48 space-y-1 overflow-auto border-t border-slate-800 pt-2">
                    {selected.pendingList.map((inst) => (
                      <li key={inst.number} className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                        <span>
                          Cuota #{inst.number}
                          {inst.dueDate ? ` · ${inst.dueDate}` : ''}
                        </span>
                        <span className="font-semibold tabular-nums text-slate-200">{money(inst.amount)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                </>
              )}
            </div>
          </section>
        )}

        <footer className="text-center text-[11px] leading-relaxed text-slate-400">
          El pago se registra cuando un administrador verifica tu reporte.
        </footer>
      </div>
    </main>
  );
}
