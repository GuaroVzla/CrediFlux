'use client';

import { useEffect } from 'react';
import type { FormEvent } from 'react';
import { Calendar, RefreshCw, X } from 'lucide-react';
import { getProductInstallmentPlans, isCashProduct } from '@/modules/products/pricing.js';
import { PAYMENT_WEEKDAYS, normalizePaymentSchedule } from '@/modules/products/payment-schedule';
import type { LoanEditDraft, LoanEditItem, LoanEditTheme } from './LoanEditModal';

export interface LoanCreateDraft extends LoanEditDraft {
  notes?: string;
  interestRateUnlocked?: boolean;
  /** Día ISO 1–7 para cobro semanal (Lunes = 1 … Domingo = 7). */
  paymentWeekday?: number | string | null;
  /** Días del mes 1–31: dos para quincenal, uno para mensual. */
  paymentDays?: Array<number | string>;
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
  paymentFrequency?: string | null;
  paymentWeekday?: number | null;
  paymentDays?: Array<number | string>;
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
  title?: string;
  submitLabel?: string;
}

const labelCls = 'block text-[11px] font-medium leading-tight text-slate-300';
const summaryLabelCls = 'text-[11px] text-slate-400';
const summaryValueCls = 'text-[12px] font-semibold tabular-nums';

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
  title = 'Nuevo financiamiento',
  submitLabel = 'Generar Contrato',
}: LoanCreateModalProps) {
  const controlCls = `h-9 w-full min-w-0 rounded-md border px-2.5 text-[13px] leading-none focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${theme.field}`;
  const numberCls = `${controlCls} font-semibold tabular-nums`;
  // El efectivo se ofrece aunque no tenga stock: su disponibilidad depende
  // del switch Activo/Inactivo del catálogo, no del inventario.
  const inStockProducts = availableProducts.filter((p) =>
    isCashProduct(p) || (Number(p.stock) || 0) > 0);
  const selectedItem = pricedItems[0] || null;
  const selectedProduct = inStockProducts.find((p) => String(p.id) === String(selectedItem?.productId || '')) || null;
  const selectedIsCash = Boolean(selectedProduct && isCashProduct(selectedProduct));
  const selectedStock = Number(selectedProduct?.stock) || 0;
  const activePlans = selectedProduct ? getProductInstallmentPlans(selectedProduct) : [];
  const paymentFrequency = draft.frequency || 'quincenal';
  const paymentDays = Array.isArray(draft.paymentDays) ? draft.paymentDays : [];
  const paymentWeekdayValue = draft.paymentWeekday == null ? '' : String(draft.paymentWeekday);
  const selectedProductId = selectedProduct?.id ? String(selectedProduct.id) : '';
  const selectedProductSchedule = selectedProduct
    ? normalizePaymentSchedule(
        selectedProduct.paymentFrequency,
        selectedProduct.paymentWeekday,
        selectedProduct.paymentDays,
      )
    : null;

  // Si el financiamiento se abre con un producto ya preseleccionado (por
  // ejemplo, una solicitud aprobada), hereda su calendario de cobro sin
  // esperar a que el usuario vuelva a hacer clic en la fila.
  useEffect(() => {
    if (!selectedProductId || !selectedProductSchedule?.paymentFrequency) return;
    const currentDays = Array.isArray(draft.paymentDays)
      ? draft.paymentDays.map((day) => Number(day))
      : [];
    const sameFrequency = (draft.frequency || 'quincenal') === selectedProductSchedule.paymentFrequency;
    const sameWeekday =
      (draft.paymentWeekday == null ? null : Number(draft.paymentWeekday)) ===
      selectedProductSchedule.paymentWeekday;
    const sameDays = JSON.stringify(currentDays) === JSON.stringify(selectedProductSchedule.paymentDays);
    if (sameFrequency && sameWeekday && sameDays) return;
    onPatch({
      frequency: selectedProductSchedule.paymentFrequency,
      paymentWeekday: selectedProductSchedule.paymentWeekday,
      paymentDays: selectedProductSchedule.paymentDays,
    });
  }, [selectedProductId]);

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
    // En efectivo no hay costo base: el monto se captura manualmente. Al
    // cambiar a otro producto se limpia el monto anterior para no arrastrarlo.
    const switchingProduct = String(selectedProduct?.id || '') !== String(product.id);
    const nextPrincipal = cash
      ? (switchingProduct ? '' : draft.principal ?? '')
      : Number((getUnitCost(product) * qty).toFixed(2));
    // Al elegir un producto se hereda su calendario de cobro configurado.
    const productSchedule = normalizePaymentSchedule(
      product.paymentFrequency,
      product.paymentWeekday,
      product.paymentDays,
    );
    const schedulePatch = productSchedule.paymentFrequency
      ? {
          frequency: productSchedule.paymentFrequency,
          paymentWeekday: productSchedule.paymentWeekday,
          paymentDays: productSchedule.paymentDays,
        }
      : {};
    onPatch({
      type: cash ? 'dinero' : 'producto',
      productId: product.id,
      principal: nextPrincipal,
      installmentCount: cuotas,
      interestMode: 'percent',
      interestRate: rateForCuotas,
      interestRateUnlocked: false,
      ...schedulePatch,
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
      aria-label={title}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm"
    >
      <div
        className={`w-full max-w-4xl ${theme.modal} border rounded-xl shadow-2xl max-h-[90dvh] overflow-y-auto`}
      >
        <header className={`sticky top-0 z-10 flex items-center justify-between gap-3 border-b px-3 py-2 ${theme.border} ${theme.modal}`}>
          <h3 className="truncate text-sm font-bold text-slate-200">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
            title="Cerrar"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <form onSubmit={onSubmit} className="space-y-2 px-3 py-2">
          {/* Paso 1 · Cliente y producto */}
          <section className={`rounded-lg border px-2.5 py-2 ${theme.border} bg-slate-800/40`}>
            <div className="mb-1.5 flex items-center gap-1.5">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500/15 text-[10px] font-bold text-emerald-400">
                1
              </span>
              <h4 className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                Datos principales
              </h4>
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

            <div className="mt-2">
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  Catálogo ({inStockProducts.length})
                </span>
                <span className="truncate text-[10px] text-slate-500">
                  {selectedProduct ? `Seleccionado: ${selectedProduct.name}` : 'Elige un producto o efectivo'}
                </span>
              </div>
              {inStockProducts.length === 0 ? (
                <p className="py-2 text-[11px] text-slate-400">
                  No hay productos disponibles en el catálogo.
                </p>
              ) : (
                <div className="max-h-40 overflow-y-auto rounded-md border border-slate-800/80">
                  <table className="w-full text-left text-[11px]">
                    <thead className="sticky top-0 bg-slate-900/95 text-[10px] uppercase text-slate-400">
                      <tr>
                        <th className="w-7 px-2 py-1.5"></th>
                        <th className="px-2 py-1.5">Producto</th>
                        <th className="px-2 py-1.5 text-right">Stock</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {inStockProducts.map((product) => {
                        const isSelected = String(selectedProduct?.id || '') === String(product.id);
                        return (
                          <tr
                            key={product.id}
                            onClick={() => handleSelectProduct(product)}
                            className={`cursor-pointer transition-colors ${isSelected
                              ? 'bg-emerald-500/15 text-emerald-200'
                              : 'hover:bg-slate-800/60 text-slate-300'
                              }`}
                          >
                            <td className="px-2 py-1 align-middle">
                              <input
                                type="radio"
                                name="selectedProduct"
                                checked={isSelected}
                                onChange={() => handleSelectProduct(product)}
                                aria-label={`Seleccionar ${product.name}`}
                                className="h-3.5 w-3.5 accent-emerald-500"
                              />
                            </td>
                            <td className="px-2 py-1 font-medium align-middle whitespace-nowrap">
                              {product.name}
                              {isCashProduct(product) && (
                                <span className="ml-1.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                                  Efectivo
                                </span>
                              )}
                            </td>
                            <td className="px-2 py-1 text-right tabular-nums align-middle">
                              {isCashProduct(product) ? '—' : (Number(product.stock) || 0)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

          <div className="grid grid-cols-1 gap-2 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start">
            <div className="min-w-0 space-y-2">
              {/* Paso 2 · Montos */}
              <section className={`rounded-lg border px-2.5 py-2 ${theme.border} bg-slate-800/40`}>
                <div className="mb-1.5 flex items-center gap-1.5">
                  <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500/15 text-[10px] font-bold text-emerald-400">
                    2
                  </span>
                  <h4 className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                    Cálculos y montos
                  </h4>
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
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
                </div>

                {selectedProduct && (
                  <div className={`mt-1.5 grid min-w-0 gap-1.5 ${selectedIsCash ? 'grid-cols-1' : 'grid-cols-2'}`}>
                    {!selectedIsCash && (
                      <div className="min-w-0">
                        <label className={labelCls} htmlFor="create-product-qty">
                          Cantidad {selectedStock === 1 ? '(única)' : `(máx. ${selectedStock})`}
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
              </section>

              {/* Paso 3 · Interés y calendario */}
              <section className={`min-w-0 rounded-lg border px-2.5 py-2 ${theme.border} bg-slate-800/40`}>
                <div className="mb-1.5 flex items-center gap-1.5">
                  <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500/15 text-[10px] font-bold text-emerald-400">
                    3
                  </span>
                  <h4 className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                    Condiciones de pago
                  </h4>
                </div>

                <div className="space-y-2">
                  <div className="min-w-0">
                    <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      <Calendar className="h-3.5 w-3.5 text-emerald-400" /> Calendario
                    </div>
                    <div className="grid grid-cols-1 gap-1.5">
                      <div className="min-w-0">
                        <label className={labelCls} htmlFor="create-frequency">
                          Frecuencia
                        </label>
                        <select
                          id="create-frequency"
                          value={paymentFrequency}
                          onChange={(event) =>
                            onPatch({
                              frequency: event.target.value,
                              // Limpia los días que dejan de aplicar al cambiar de frecuencia.
                              paymentWeekday: null,
                              paymentDays: [],
                            })
                          }
                          className={`${controlCls} mt-0.5`}
                        >
                          <option value="semanal">Semanal</option>
                          <option value="quincenal">Quincenal</option>
                          <option value="mensual">Mensual</option>
                        </select>
                      </div>
                    </div>

                    {paymentFrequency === 'semanal' && (
                      <div className="mt-1.5 min-w-0">
                        <label className={labelCls} htmlFor="create-payment-weekday">
                          Día de cobro semanal *
                        </label>
                        <select
                          id="create-payment-weekday"
                          required
                          value={paymentWeekdayValue}
                          onChange={(event) =>
                            onPatch({
                              paymentWeekday:
                                event.target.value === '' ? null : Number(event.target.value),
                            })
                          }
                          className={`${controlCls} mt-0.5`}
                        >
                          <option value="">Selecciona el día</option>
                          {PAYMENT_WEEKDAYS.map((weekday) => (
                            <option key={weekday.value} value={weekday.value}>
                              {weekday.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {paymentFrequency === 'quincenal' && (
                      <div className="mt-1.5">
                        <div className="grid grid-cols-2 gap-1.5">
                          <div className="min-w-0">
                            <label className={labelCls} htmlFor="create-payment-day-1">
                              Primer día de cobro *
                            </label>
                            <input
                              id="create-payment-day-1"
                              type="number"
                              min="1"
                              max="31"
                              required
                              value={paymentDays[0] ?? ''}
                              onChange={(event) =>
                                onPatch({
                                  paymentDays: [event.target.value, paymentDays[1] ?? ''],
                                })
                              }
                              placeholder="1"
                              className={`${numberCls} mt-0.5`}
                            />
                          </div>
                          <div className="min-w-0">
                            <label className={labelCls} htmlFor="create-payment-day-2">
                              Segundo día de cobro *
                            </label>
                            <input
                              id="create-payment-day-2"
                              type="number"
                              min="1"
                              max="31"
                              required
                              value={paymentDays[1] ?? ''}
                              onChange={(event) =>
                                onPatch({
                                  paymentDays: [paymentDays[0] ?? '', event.target.value],
                                })
                              }
                              placeholder="15"
                              className={`${numberCls} mt-0.5`}
                            />
                          </div>
                        </div>
                        <p className="mt-1 text-[11px] leading-tight text-slate-500">
                          Deben ser días distintos, entre 1 y 31.
                        </p>
                      </div>
                    )}

                    {paymentFrequency === 'mensual' && (
                      <div className="mt-1.5 min-w-0">
                        <label className={labelCls} htmlFor="create-payment-day-1">
                          Día de cobro del mes *
                        </label>
                        <input
                          id="create-payment-day-1"
                          type="number"
                          min="1"
                          max="31"
                          required
                          value={paymentDays[0] ?? ''}
                          onChange={(event) =>
                            onPatch({ paymentDays: [event.target.value, paymentDays[1] ?? ''] })
                          }
                          placeholder="15"
                          className={`${numberCls} mt-0.5`}
                        />
                      </div>
                    )}

                    <p className="mt-1 text-[11px] leading-tight text-slate-500">
                      Si el día no existe en un mes más corto, se ajusta al último día del mes.
                    </p>
                  </div>
                </div>
              </section>
            </div>

            {/* Resumen lateral fijo en escritorio */}
            <section className="min-w-0 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-2.5 py-2 lg:sticky lg:top-12 lg:self-start">
              <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-emerald-400/80">
                Resumen financiero
              </h4>

              <div className="rounded-md bg-emerald-500/10 px-2.5 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-400/80">
                  Total del financiamiento
                </p>
                <p className="mt-0.5 text-xl font-extrabold leading-none text-slate-100 tabular-nums">
                  ${totalAPagar.toFixed(2)}
                </p>
              </div>

              <div className="mt-1.5 space-y-0.5">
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
                <div className="flex items-center justify-between gap-2 text-slate-300">
                  <span className={summaryLabelCls}>
                    Intereses {interestMode === 'fixed' ? '(fijo)' : `(${rate || 0}%)`}
                  </span>
                  <span className={`${summaryValueCls} text-teal-400`}>${interesMonto.toFixed(2)}</span>
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2 rounded-md bg-amber-500/10 px-2 py-1.5 tabular-nums">
                  <span className="text-[11px] text-slate-400">
                    {installmentCountNum} cuota(s) pactadas
                  </span>
                  <span className="text-[12px] font-bold text-amber-400">
                    ${perInstallment.toFixed(2)} / cuota
                  </span>
                </div>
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
                className="h-9 rounded-md bg-slate-800 px-3.5 text-[12px] font-semibold text-slate-300 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-emerald-500 px-4 text-[12px] font-bold text-slate-950 hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {saving && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
                {saving ? 'Guardando…' : submitLabel}
              </button>
            </div>
          </footer>
        </form>
      </div>
    </div>
  );
}
