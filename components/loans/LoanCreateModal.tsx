'use client';

import type { FormEvent } from 'react';
import { Calendar, Coins, Plus, RefreshCw, X } from 'lucide-react';
import { getProductInstallmentPlans, isCashProduct } from '@/modules/products/pricing.js';
import type { LoanEditDraft, LoanEditItem, LoanEditTheme } from './LoanEditModal';

export interface LoanCreateDraft extends LoanEditDraft {
  notes?: string;
  interestRateUnlocked?: boolean;
}

export interface LoanCreateClient {
  id: string;
  name: string;
  dni?: string;
}

export interface LoanCreateProduct {
  id: string;
  name: string;
  stock?: number | string;
  salePrice?: number | string;
  costPrice?: number | string;
  isCash?: boolean;
  category?: string;
  installmentRates?: Record<string, number>;
}

export interface LoanCreateModalProps {
  draft: LoanCreateDraft;
  onPatch: (patch: Partial<LoanCreateDraft>) => void;
  onItemsChange: (items: Array<{ productId?: string; quantity?: number | string }>) => void;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  clients: LoanCreateClient[];
  availableProducts: LoanCreateProduct[];
  pricedItems: LoanEditItem[];
  base: number;
  down: number;
  rate: number;
  interestMode: 'percent' | 'fixed';
  interesMonto: number;
  totalAPagar: number;
  remainingAmount: number;
  installmentCountNum: number;
  remainingInstallments: number;
  perInstallment: number;
  saving: boolean;
  theme: LoanEditTheme;
}

const labelCls = 'block text-[11px] font-semibold leading-tight text-slate-300';
const summaryLabelCls = 'text-[11px] text-slate-400';
const summaryValueCls = 'font-semibold tabular-nums';

export default function LoanCreateModal({
  draft,
  onPatch,
  onItemsChange,
  onClose,
  onSubmit,
  clients,
  availableProducts,
  pricedItems,
  base,
  down,
  rate,
  interestMode,
  interesMonto,
  totalAPagar,
  remainingAmount,
  installmentCountNum,
  remainingInstallments,
  perInstallment,
  saving,
  theme,
}: LoanCreateModalProps) {
  const controlCls = `w-full min-w-0 rounded-lg border px-2.5 py-1.5 text-xs leading-5 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${theme.field}`;
  const numberCls = `${controlCls} font-bold tabular-nums`;
  // El efectivo se ofrece aunque no tenga stock: su disponibilidad depende
  // del switch Activo/Inactivo del catálogo, no del inventario.
  const inStockProducts = availableProducts.filter((p) =>
    isCashProduct(p) || (Number(p.stock) || 0) > 0);
  const selectedItem = pricedItems[0] || null;
  const selectedProduct = inStockProducts.find((p) => String(p.id) === String(selectedItem?.productId || '')) || null;
  const selectedIsCash = Boolean(selectedProduct && isCashProduct(selectedProduct));
  const selectedStock = Number(selectedProduct?.stock) || 0;
  const activePlans = selectedProduct ? getProductInstallmentPlans(selectedProduct) : [];
  const rateLocked = Boolean(selectedProduct) && !draft.interestRateUnlocked && interestMode === 'percent';

  const getUnitCost = (product: LoanCreateProduct | null) => {
    const raw = Number(product?.costPrice);
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  };

  const handleSelectProduct = (product: LoanCreateProduct) => {
    const stock = Number(product.stock) || 0;
    const cash = isCashProduct(product);
    const qty = cash ? 1 : stock === 1 ? 1 : Math.min(Math.max(1, Number(selectedItem?.quantity) || 1), stock || 1);
    const plans = getProductInstallmentPlans(product);
    const currentCuotas = Number(draft.installmentCount) || 4;
    const matchedPlan = plans.find((p) => p.cuotas === currentCuotas) || plans[0] || null;
    const cuotas = matchedPlan ? matchedPlan.cuotas : Math.min(6, Math.max(2, currentCuotas));
    const rateForCuotas = matchedPlan ? matchedPlan.rate : 0;
    // En efectivo se respeta el monto capturado; no se multiplica por stock.
    const nextPrincipal = cash && Number(draft.principal) > 0
      ? Number(draft.principal)
      : Number((getUnitCost(product) * qty).toFixed(2));
    onPatch({
      type: cash ? 'dinero' : 'producto',
      productId: product.id,
      principal: nextPrincipal,
      installmentCount: cuotas,
      interestMode: 'percent',
      interestRate: rateForCuotas,
      interestRateUnlocked: false,
    });
    onItemsChange([{ productId: product.id, quantity: qty }]);
  };

  const handleCuotasChange = (cuotas: number) => {
    const matchedPlan = activePlans.find((p) => p.cuotas === cuotas);
    const rateForCuotas = matchedPlan ? matchedPlan.rate : 0;
    onPatch({
      installmentCount: cuotas,
      interestRate: rateForCuotas,
      interestMode: 'percent',
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Nuevo financiamiento"
      tabIndex={-1}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm"
    >
      <div
        className={`w-full max-w-3xl ${theme.modal} border rounded-2xl shadow-2xl max-h-[92dvh] overflow-y-auto`}
      >
        <header className={`sticky top-0 z-10 flex items-start justify-between gap-3 border-b px-4 py-3 ${theme.border} ${theme.modal}`}>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-slate-200">Nuevo financiamiento</h3>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Captura compacta con cálculos automáticos y resumen financiero.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
            title="Cerrar"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <form onSubmit={onSubmit} className="space-y-2.5 px-4 py-3">
          <section className={`rounded-xl border px-3 py-2.5 ${theme.border} bg-slate-800/40`}>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Datos principales
              </h4>
              <span className="text-[10px] text-slate-400">Cliente e ítem de catálogo</span>
            </div>
            <div className="min-w-0">
              <label className={labelCls} htmlFor="create-client">
                Cliente *
              </label>
              <select
                id="create-client"
                value={draft.clientId || ''}
                onChange={(event) => onPatch({ clientId: event.target.value })}
                required
                className={`${controlCls} mt-0.5`}
              >
                <option value="">-- Elige un cliente --</option>
                {clients.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name} ({client.dni})
                  </option>
                ))}
              </select>
            </div>

            <div className={`mt-2.5 rounded-lg border px-2.5 py-2 ${theme.border} bg-slate-900/30`}>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                  Catálogo disponible ({inStockProducts.length})
                </span>
                <span className="text-[10px] text-slate-400">
                  Selecciona un producto o efectivo
                </span>
              </div>
              {inStockProducts.length === 0 ? (
                <p className="text-[11px] text-slate-400 py-2">
                  No hay productos disponibles en el catálogo.
                </p>
              ) : (
                <div className="max-h-40 overflow-y-auto rounded-lg border border-slate-800/80">
                  <table className="w-full text-left text-[11px]">
                    <thead className="sticky top-0 bg-slate-900/95 text-[10px] uppercase text-slate-400">
                      <tr>
                        <th className="px-2 py-1.5 w-7"></th>
                        <th className="px-2 py-1.5">Producto</th>
                        <th className="px-2 py-1.5">Cuotas - Montos</th>
                        <th className="px-2 py-1.5 text-right">Stock</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {inStockProducts.map((product) => {
                        const isSelected = String(selectedProduct?.id || '') === String(product.id);
                        const plans = getProductInstallmentPlans(product);
                        return (
                          <tr
                            key={product.id}
                            onClick={() => handleSelectProduct(product)}
                            className={`cursor-pointer transition-colors ${isSelected
                              ? 'bg-emerald-500/15 text-emerald-200'
                              : 'hover:bg-slate-800/60 text-slate-300'
                              }`}
                          >
                            <td className="px-2 py-1.5 align-middle">
                              <input
                                type="radio"
                                name="selectedProduct"
                                checked={isSelected}
                                onChange={() => handleSelectProduct(product)}
                                aria-label={`Seleccionar ${product.name}`}
                                className="h-3.5 w-3.5 accent-emerald-500"
                              />
                            </td>
                            <td className="px-2 py-1.5 font-semibold align-middle whitespace-nowrap">
                              {product.name}
                              {isCashProduct(product) && (
                                <span className="ml-1.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-300">
                                  Efectivo
                                </span>
                              )}
                            </td>
                            <td className="px-2 py-1.5 align-middle">
                              {plans.length === 0 ? (
                                <span className="text-[10px] italic text-slate-400">Sin cuotas activas</span>
                              ) : (
                                <div className="flex flex-wrap gap-1">
                                  {plans.map(({ cuotas, finalPrice }) => (
                                    <span
                                      key={cuotas}
                                      className="inline-flex items-center rounded border border-slate-700/80 bg-slate-800/70 px-1.5 py-0.5 text-[10px] font-medium text-slate-200 tabular-nums whitespace-nowrap"
                                    >
                                      {cuotas} cuotas - ${finalPrice.toFixed(2)}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="px-2 py-1.5 text-right tabular-nums align-middle">
                              {isCashProduct(product) ? '—' : (Number(product.stock) || 0)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {selectedProduct && (
                <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2 border-t border-slate-800/80 pt-2.5">
                  {selectedIsCash ? (
                    <div className="min-w-0 rounded-lg border border-sky-500/25 bg-sky-500/5 px-2.5 py-2 text-[10px] leading-relaxed text-sky-300/90">
                      Dinero en efectivo: sin validación ni descuento de inventario. Captura el monto base en la sección «Cálculos y montos».
                    </div>
                  ) : (
                    <div className="min-w-0">
                      <label className={labelCls} htmlFor="create-product-qty">
                        Cantidad {selectedStock === 1 ? '(stock único)' : `(máx. ${selectedStock})`}
                      </label>
                      <input
                        id="create-product-qty"
                        type="number"
                        min="1"
                        max={selectedStock}
                        value={selectedStock === 1 ? 1 : selectedItem?.quantity ?? 1}
                        readOnly={selectedStock === 1}
                        disabled={selectedStock === 1}
                        onChange={(event) => {
                          const val = Math.min(selectedStock, Math.max(1, parseInt(event.target.value, 10) || 1));
                          const nextPrincipal = Number((getUnitCost(selectedProduct) * val).toFixed(2));
                          onPatch({ principal: nextPrincipal });
                          onItemsChange([{ productId: selectedProduct.id, quantity: val }]);
                        }}
                        className={`${numberCls} mt-0.5 ${selectedStock === 1 ? 'opacity-75 cursor-not-allowed' : ''}`}
                      />
                    </div>
                  )}
                  <div className="min-w-0">
                    <label className={labelCls} htmlFor="create-installment-count">
                      Cuotas configuradas
                    </label>
                    <select
                      id="create-installment-count"
                      value={activePlans.some((p) => p.cuotas === Number(draft.installmentCount)) ? Number(draft.installmentCount) : (activePlans[0]?.cuotas ?? '')}
                      disabled={activePlans.length === 0}
                      onChange={(event) => handleCuotasChange(Number(event.target.value))}
                      className={`${controlCls} mt-0.5 font-bold`}
                    >
                      {activePlans.length === 0 ? (
                        <option value="">Sin cuotas configuradas (0%)</option>
                      ) : (
                        activePlans.map(({ cuotas, rate: r }) => (
                          <option key={cuotas} value={cuotas}>
                            {cuotas} cuotas ({r}% interés)
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                </div>
              )}
            </div>
          </section>

          <section className={`rounded-xl border px-3 py-2.5 ${theme.border} bg-slate-800/40`}>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h4 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Cálculos y montos
              </h4>
              <span className="text-[10px] text-slate-400">Base, inicial y notas</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="min-w-0">
                <label className={labelCls} htmlFor="create-principal">
                  Monto base ($) *
                </label>
                <input
                  id="create-principal"
                  type="number"
                  step="any"
                  min="0"
                  value={draft.principal === '' ? '' : draft.principal}
                  onChange={(event) =>
                    onPatch({ principal: event.target.value === '' ? '' : Number(event.target.value) })
                  }
                  required
                  className={`${numberCls} mt-0.5`}
                  placeholder="700"
                />
              </div>
              <div className="min-w-0">
                <label className={labelCls} htmlFor="create-down-payment">
                  Inicial / enganche ($)
                </label>
                <input
                  id="create-down-payment"
                  type="number"
                  step="any"
                  min="0"
                  value={draft.downPayment ?? 0}
                  onChange={(event) =>
                    onPatch({ downPayment: event.target.value === '' ? 0 : Number(event.target.value) })
                  }
                  className={`${numberCls} mt-0.5`}
                />
              </div>
              <div className="min-w-0">
                <label className={labelCls} htmlFor="create-notes">
                  Notas / condiciones
                </label>
                <input
                  id="create-notes"
                  type="text"
                  value={draft.notes || ''}
                  onChange={(event) => onPatch({ notes: event.target.value })}
                  className={`${controlCls} mt-0.5`}
                />
              </div>
            </div>
          </section>

          <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
            <section className={`min-w-0 rounded-xl border px-3 py-2.5 ${theme.border} bg-slate-800/40`}>
              <h4 className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Condiciones de pago
              </h4>

              <div className="space-y-2">
                <fieldset className={`min-w-0 rounded-lg border px-2.5 py-2 ${theme.border} bg-slate-900/30`}>
                  <legend className="flex items-center gap-1.5 px-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                    <Coins className="h-3 w-3 text-emerald-400" /> Interés
                  </legend>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-[108px_minmax(0,1fr)]">
                    <div className="min-w-0">
                      <label className={labelCls} htmlFor="create-interest-mode">
                        Modalidad
                      </label>
                      <select
                        id="create-interest-mode"
                        value={interestMode}
                        onChange={(event) => onPatch({ interestMode: event.target.value })}
                        className={`${controlCls} mt-0.5`}
                      >
                        <option value="percent">Porcentaje</option>
                        <option value="fixed">Monto fijo</option>
                      </select>
                    </div>
                    <div className="min-w-0">
                      <label className={labelCls} htmlFor="create-interest-value">
                        {interestMode === 'fixed' ? 'Monto fijo ($)' : 'Tasa (%)'}
                      </label>
                      <input
                        id="create-interest-value"
                        type="number"
                        step="any"
                        min="0"
                        value={interestMode === 'fixed' ? draft.interestAmount ?? 0 : draft.interestRate ?? ''}
                        onChange={(event) =>
                          onPatch(
                            interestMode === 'fixed'
                              ? { interestAmount: event.target.value === '' ? 0 : Number(event.target.value) }
                              : { interestRate: event.target.value === '' ? '' : Number(event.target.value) },
                          )
                        }
                        disabled={rateLocked}
                        className={`${numberCls} mt-0.5 text-emerald-400`}
                      />
                    </div>
                  </div>
                  {selectedProduct && interestMode === 'percent' && (
                    <label
                      className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-slate-300"
                      title="Editar porcentaje excepcionalmente"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(draft.interestRateUnlocked)}
                        onChange={(event) => onPatch({ interestRateUnlocked: event.target.checked })}
                        className="h-3.5 w-3.5 accent-emerald-500"
                      />
                      Permitir editar la tasa sugerida
                    </label>
                  )}
                </fieldset>

                <fieldset className={`min-w-0 rounded-lg border px-2.5 py-2 ${theme.border} bg-slate-900/30`}>
                  <legend className="flex items-center gap-1.5 px-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                    <Calendar className="h-3 w-3 text-emerald-400" /> Calendario
                  </legend>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="min-w-0">
                      <label className={labelCls} htmlFor="create-frequency">
                        Frecuencia
                      </label>
                      <select
                        id="create-frequency"
                        value={draft.frequency || 'quincenal'}
                        onChange={(event) => onPatch({ frequency: event.target.value })}
                        className={`${controlCls} mt-0.5`}
                      >
                        <option value="semanal">Semanal</option>
                        <option value="quincenal">Quincenal</option>
                        <option value="mensual">Mensual</option>
                      </select>
                    </div>
                    <div className="min-w-0">
                      <label className={labelCls} htmlFor="create-start-date">
                        Inicio
                      </label>
                      <input
                        id="create-start-date"
                        type="date"
                        value={draft.startDate || new Date().toISOString().slice(0, 10)}
                        onChange={(event) => onPatch({ startDate: event.target.value })}
                        className={`${controlCls} mt-0.5 tabular-nums`}
                      />
                    </div>
                  </div>
                </fieldset>
              </div>
            </section>

            <section className="min-w-0 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-3 py-2.5">
              <h4 className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-400/80">
                Resumen financiero
              </h4>
              <div className="space-y-1 text-[11px]">
                <div className="flex items-center justify-between gap-2 text-slate-300">
                  <span className={summaryLabelCls}>Monto base</span>
                  <span className={summaryValueCls}>${base.toFixed(2)}</span>
                </div>
                {down > 0 && (
                  <div className="flex items-center justify-between gap-2 text-slate-300">
                    <span className={summaryLabelCls}>Enganche</span>
                    <span className={`${summaryValueCls} text-amber-400`}>− ${down.toFixed(2)}</span>
                  </div>
                )}
              </div>

              <div className="mt-2 space-y-1 border-t border-emerald-500/20 pt-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wide text-emerald-400/80">
                    Total del financiamiento
                  </span>
                  <span className="text-base font-extrabold leading-none text-slate-200 tabular-nums">
                    ${totalAPagar.toFixed(2)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-md bg-amber-500/10 px-2 py-1">
                  <span className="text-[11px] text-slate-300">Monto a financiar</span>
                  <span className="text-sm font-extrabold text-amber-400 tabular-nums">
                    ${base.toFixed(2)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
                  <span className={summaryLabelCls}>
                    Intereses {interestMode === 'fixed' ? '(fijo)' : `(${rate || 0}%)`}
                  </span>
                  <span className={`${summaryValueCls} text-teal-400`}>${interesMonto.toFixed(2)}</span>
                </div>
                <p className="pt-0.5 text-[10px] text-slate-500 tabular-nums">
                  {installmentCountNum} cuota(s) pactadas
                </p>
              </div>
            </section>
          </div>

          <footer className={`flex flex-col gap-2 border-t pt-2 sm:flex-row sm:items-center sm:justify-between ${theme.border}`}>
            <p className="text-[11px] text-slate-400">
              Obligatorios: cliente, monto base y producto si aplica.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                className="rounded-lg bg-slate-800 px-3.5 py-1.5 text-xs font-semibold text-slate-300 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {saving && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
                {saving ? 'Guardando…' : 'Generar Contrato'}
              </button>
            </div>
          </footer>
        </form>
      </div>
    </div>
  );
}
