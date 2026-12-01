import { NextResponse } from 'next/server';
import {
  computeLoanStatus, checkWritePermission, getRequestUser, canAccessRecord,
  getStateForRequest, getPartialStateForRequest, saveStateForRequest, buildPaymentsBody, normalizeDashboardState,
} from '@/modules/payments/service';
import {
  computeAbono,
  computeCashCapitalPayment,
  computeCashInterestOnlyPayment,
  computeProductFreeAbono,
  pendingBalance,
} from '@/modules/loans/abono';
import { computeInstallmentPayment } from '@/modules/loans/installment';
import { computeLoanProgress } from '@/modules/loans/progress';
import { applyLoanPayment } from '@/modules/loans/apply';

function positiveInt(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** Fecha ISO (YYYY-MM-DD) de hace N meses, usada por la ventana temporal. */
function monthsAgoIso(months) {
  const d = new Date();
  d.setMonth(d.getMonth() - months);
  return d.toISOString().slice(0, 10);
}

function paymentDate(payment) {
  return String(payment?.date || payment?.createdAt || '').slice(0, 10);
}

/**
 * GET /api/payments
 *
 * Sin parámetros devuelve todos los pagos (contrato histórico). Con `page` o
 * `pageSize` pagina en el servidor y añade `pagination` y `summary`; además
 * acepta `search` y una ventana temporal (`months`, o `from`/`to`) para que el
 * historial no dependa de cargar todo el histórico en el navegador.
 */
export async function GET(request) {
  try {
    // `loans` sólo se usa para buscar por producto; los pagos no cambian.
    const db = await getPartialStateForRequest(request, ['payments', 'loans']);
    normalizeDashboardState(db);
    const user = getRequestUser(request, db);
    if (!user) {
      return NextResponse.json({ success: false, error: 'No autenticado' }, { status: 401 });
    }

    const body = buildPaymentsBody(db, user);
    const { searchParams } = new URL(request.url);
    const pageParam = searchParams.get('page');
    const pageSizeParam = searchParams.get('pageSize');
    const search = (searchParams.get('search') || '').trim().toLowerCase();
    const months = positiveInt(searchParams.get('months'), 0);
    const from = searchParams.get('from') || (months ? monthsAgoIso(months) : '');
    const to = searchParams.get('to') || '';
    const paginated = pageParam !== null || pageSizeParam !== null;

    if (!paginated && !search && !from && !to) {
      return NextResponse.json(body);
    }

    const loansById = (db.loans || []).reduce((acc, loan) => {
      if (loan?.id != null) acc[loan.id] = loan;
      return acc;
    }, {});

    const filtered = (body.payments || []).filter((payment) => {
      const date = paymentDate(payment);
      if (from && date && date < from) return false;
      if (to && date && date > to) return false;
      if (!search) return true;
      const loan = loansById[payment.loanId];
      const haystack = [
        payment.clientName,
        payment.reference,
        payment.method,
        payment.notes,
        payment.installmentNumber,
        loan?.productName,
        loan?.clientName,
      ].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(search);
    });

    const totalUsd = filtered.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0);
    const totalBs = filtered.reduce((sum, payment) => {
      if (payment.amountBs != null) return sum + (Number(payment.amountBs) || 0);
      const rate = Number(payment.bcvRate ?? payment.metadata?.bcvRate) || 0;
      return sum + (rate > 0 ? (Number(payment.amount) || 0) * rate : 0);
    }, 0);
    const total = filtered.length;
    const summary = {
      count: total,
      totalUsd: Number(totalUsd.toFixed(2)),
      totalBs: Number(totalBs.toFixed(2)),
    };

    if (!paginated) {
      // Búsqueda o ventana sin paginación: se devuelve todo el subconjunto.
      return NextResponse.json({ ...body, payments: filtered, summary });
    }

    const page = positiveInt(pageParam, 1);
    const pageSize = Math.min(positiveInt(pageSizeParam, 50), 200);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * pageSize;

    return NextResponse.json({
      ...body,
      payments: filtered.slice(offset, offset + pageSize),
      summary,
      pagination: {
        page: safePage,
        pageSize,
        total,
        totalPages,
        from: total === 0 ? 0 : offset + 1,
        to: Math.min(offset + pageSize, total),
      },
    });
  } catch (error) {
    console.error('Payments GET error:', error);
    return NextResponse.json({ success: false, error: 'Error al obtener pagos' }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const db = await getStateForRequest(request);
    if (!Array.isArray(db.payments)) db.payments = [];
    if (!Array.isArray(db.loans)) db.loans = [];
    const perm = checkWritePermission(request, db);
    if (!perm.allowed) {
      return NextResponse.json({ success: false, error: perm.error, licenseExpired: true }, { status: 403 });
    }

    const user = perm.user || getRequestUser(request, db);
    if (!user) {
      return NextResponse.json({ success: false, error: 'No autenticado' }, { status: 401 });
    }

    const body = await request.json();
    const { loanId, installmentNumber, amount, date, payAll = false, bcvRate, cashPaymentType } = body;

    if (!loanId) {
      return NextResponse.json({ success: false, error: 'ID de financiamiento requerido' }, { status: 400 });
    }

    const loan = (db.loans || []).find(l => l.id === loanId);
    if (!loan) {
      return NextResponse.json({ success: false, error: 'Financiamiento no encontrado' }, { status: 404 });
    }
    if (!canAccessRecord(user, loan)) {
      return NextResponse.json({ success: false, error: 'No autorizado para registrar pagos en este financiamiento' }, { status: 403 });
    }
    if (loan.archived) {
      return NextResponse.json({ success: false, error: 'Este financiamiento fue dado de baja y no admite pagos' }, { status: 400 });
    }

    const payDate = date || new Date().toISOString().split('T')[0];
    const numericBcvRate = Number(bcvRate) > 0 ? Number(bcvRate) : null;
    const isTotal = payAll === true || installmentNumber === 'all' || installmentNumber === 'total';
    const mode = body.mode === 'abono' || isTotal ? 'abono' : 'cuota';

    const isCashLoan = loan.type === 'dinero';
    const validCashType = isCashLoan && (cashPaymentType === 'interest_only' || cashPaymentType === 'capital')
      ? cashPaymentType
      : null;
    // Snapshot para poder revertir el pago sin perder el capital ni las cuotas
    // de interés que se hayan extendido al continuar pagando intereses.
    const previousRemainingPrincipal = isCashLoan
      ? Number(loan.remainingPrincipal ?? loan.financedAmount ?? loan.principal ?? 0)
      : null;
    const previousInstallmentCount = isCashLoan && Array.isArray(loan.installments)
      ? loan.installments.length
      : null;

    let calculation;
    try {
      if (validCashType === 'interest_only') {
        const remainingPrincipal = Number(loan.remainingPrincipal ?? loan.financedAmount ?? loan.principal ?? 0);
        calculation = computeCashInterestOnlyPayment({
          installments: loan.installments || [],
          amount,
          remainingPrincipal,
          interestRate: Number(loan.interestRate) || 0,
          paidDate: payDate,
        });
      } else if (validCashType === 'capital') {
        const remainingPrincipal = Number(loan.remainingPrincipal ?? loan.financedAmount ?? loan.principal ?? 0);
        calculation = computeCashCapitalPayment({
          installments: loan.installments || [],
          amount,
          remainingPrincipal,
          interestRate: Number(loan.interestRate) || 0,
          paidDate: payDate,
        });
        loan.remainingPrincipal = calculation.newRemainingPrincipal;
      } else if (mode === 'abono') {
        const balance = pendingBalance(loan.installments || []);
        const abonoFn = isCashLoan ? computeAbono : computeProductFreeAbono;
        calculation = abonoFn({
          installments: loan.installments || [],
          amount: isTotal || amount == null || amount === '' ? balance : amount,
          paidDate: payDate,
        });
      } else {
        calculation = computeInstallmentPayment({
          installments: loan.installments || [],
          installmentNumber: installmentNumber || (loan.installments || []).find(i => !i.paid)?.number,
          amount,
          paidDate: payDate,
        });
      }
    } catch (error) {
      const message = error?.message || 'No se pudo calcular el pago';
      const status = /supera el saldo|ya fue cancelada|no se encontró la cuota/i.test(message) ? 409 : 400;
      return NextResponse.json({ success: false, error: message }, { status });
    }

    const progress = computeLoanProgress({ ...loan, installments: calculation.installments });
    const paidNumbers = calculation.distribution.filter(d => d.settled).map(d => d.number);
    // En dinero todo movimiento se registra como abono (interés o capital),
    // incluso si el formulario envió `mode=cuota` por defecto.
    const kind = (isCashLoan && validCashType) || mode === 'abono' ? 'abono' : 'cuota';
    const receiptRef = `${kind === 'abono' ? 'ABONO' : 'CUOTA'}-${Math.floor(1000 + Math.random() * 9000)}`;
    const partialNote = calculation.partialInstallment
      ? ` • cuota #${calculation.partialInstallment.number} queda en $${calculation.partialInstallment.remaining.toFixed(2)}`
      : '';
    const notes = validCashType === 'capital'
      ? `Abono a capital${calculation.newRemainingPrincipal != null ? ` • capital pendiente $${calculation.newRemainingPrincipal.toFixed(2)}` : ''}`
      : validCashType === 'interest_only'
        ? `Pago de intereses sobre ${paidNumbers.length || 1} cuota(s)${partialNote}`
        : kind === 'abono'
          ? `${calculation.settled ? 'Liquidación' : 'Abono'} sobre ${paidNumbers.length} cuota(s)${partialNote}`
          : `Pago de cuota #${paidNumbers[0]}`;

    const newPayment = {
      id: 'pay_' + Date.now() + '_' + Math.floor(1000 + Math.random() * 9000),
      userId: loan.userId || user?.id || 'usr_admin',
      loanId: loan.id,
      clientId: loan.clientId || null,
      clientName: loan.clientName,
      kind,
      installmentNumber: kind === 'cuota' ? paidNumbers[0] : null,
      installmentNumbers: paidNumbers,
      amount: calculation.appliedAmount,
      amountBs: numericBcvRate ? Number((calculation.appliedAmount * numericBcvRate).toFixed(2)) : null,
      bcvRate: numericBcvRate,
      date: payDate,
      method: kind === 'abono' ? 'Abono' : 'Pago de cuota',
      reference: receiptRef,
      notes,
      metadata: {
        kind,
        balanceBefore: calculation.currentBalance,
        balanceAfter: calculation.newBalance,
        appliedAmount: calculation.appliedAmount,
        previousInstallmentAmount: Number(loan.installmentAmount) || 0,
        previousInstallments: calculation.distribution.map(d => ({ number: d.number, amount: d.before })),
        appliedToInstallments: calculation.distribution,
        nextInstallments: calculation.installments.filter(i => !i.paid).map(i => ({ number: i.number, amount: i.amount })),
        settledInstallments: calculation.settledInstallments,
        partialInstallment: calculation.partialInstallment,
        settled: calculation.settled,
        ...(isCashLoan ? {
          cashPaymentType: validCashType,
          previousRemainingPrincipal,
          previousInstallmentCount,
          newRemainingPrincipal: calculation.newRemainingPrincipal ?? previousRemainingPrincipal,
          recalculatedInterestTotal: calculation.recalculatedInterestTotal ?? null,
        } : {}),
        ...progress,
      },
      createdAt: new Date().toISOString()
    };

    try {
      const { result } = await applyLoanPayment({ request, db, loan, calculation, payment: newPayment });
      const message = validCashType === 'capital'
        ? `Abono a capital de $${result.appliedAmount.toFixed(2)} registrado. Capital pendiente: $${Number(calculation.newRemainingPrincipal || 0).toFixed(2)}`
        : validCashType === 'interest_only'
          ? `Interés de $${result.appliedAmount.toFixed(2)} registrado. Interés pendiente: $${result.newBalance.toFixed(2)}`
          : calculation.settled
            ? `Financiamiento liquidado (${calculation.settledInstallments} cuota(s) cerrada(s))`
            : kind === 'abono'
              ? `Abono de $${result.appliedAmount.toFixed(2)} registrado. ${calculation.settledInstallments} cuota(s) liquidadas. Saldo: $${result.newBalance.toFixed(2)}`
              : `Cuota #${paidNumbers[0]} pagada. Saldo: $${result.newBalance.toFixed(2)}`;

      return NextResponse.json({
        success: true,
        message,
        payment: newPayment,
        preview: { ...result, ...progress },
        loanStatus: result.status
      });
    } catch (error) {
      console.error('Payments POST error:', error);
      const message = error?.message || 'No se pudo registrar el pago';
      const status = /abono|saldo|cronograma|autenticado|encontrado|instalada/i.test(message) ? 409 : 500;
      return NextResponse.json({ success: false, error: message }, { status });
    }
  } catch (error) {
    console.error('Payments POST error:', error);
    return NextResponse.json({ success: false, error: 'Error al registrar pago' }, { status: 500 });
  }
}

export async function DELETE(request) {
  try {
    const db = await getStateForRequest(request);
    if (!Array.isArray(db.payments)) db.payments = [];
    if (!Array.isArray(db.loans)) db.loans = [];
    const perm = checkWritePermission(request, db);
    if (!perm.allowed) {
      return NextResponse.json({ success: false, error: perm.error, licenseExpired: true }, { status: 403 });
    }
    const user = perm.user || getRequestUser(request, db);
    if (!user) {
      return NextResponse.json({ success: false, error: 'No autenticado' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json({ success: false, error: 'ID de pago requerido' }, { status: 400 });
    }

    const paymentIndex = (db.payments || []).findIndex(p => p.id === id);
    if (paymentIndex === -1) {
      return NextResponse.json({ success: false, error: 'Pago no encontrado' }, { status: 404 });
    }

    const payment = db.payments[paymentIndex];
    if (!canAccessRecord(user, payment)) {
      return NextResponse.json({ success: false, error: 'No autorizado para eliminar este pago' }, { status: 403 });
    }
    const loan = (db.loans || []).find(l => l.id === payment.loanId);
    if (loan && !canAccessRecord(user, loan)) {
      return NextResponse.json({ success: false, error: 'No autorizado para modificar el financiamiento asociado' }, { status: 403 });
    }

    // Revertir cuotas asociadas al pago eliminado para mantener la integridad
    // de la cartera y que los cuadros estadísticos se actualicen en tiempo real.
    if (loan && Array.isArray(loan.installments)) {
      if (payment.metadata?.kind === 'abono' || payment.metadata?.kind === 'cuota') {
        // El movimiento guardó el cronograma previo. Sólo se restaura si es el
        // más reciente: con pagos posteriores, restaurarlo sobrescribiría un
        // cronograma más nuevo.
        const isLatest = !(db.payments || []).some(p =>
          p.id !== payment.id &&
          String(p.loanId) === String(payment.loanId) &&
          new Date(p.createdAt || 0) > new Date(payment.createdAt || 0)
        );
        if (isLatest) {
          // Restaurar capital y recortar cuotas de interés extendidas por pagos
          // continuados en financiamientos de dinero.
          const previousPrincipal = payment.metadata?.previousRemainingPrincipal;
          if (previousPrincipal != null && Number.isFinite(Number(previousPrincipal))) {
            loan.remainingPrincipal = Number(previousPrincipal);
            loan.metadata = {
              ...(loan.metadata && typeof loan.metadata === 'object' ? loan.metadata : {}),
              remainingPrincipal: Number(previousPrincipal),
            };
          }
          const previousCount = Number(payment.metadata?.previousInstallmentCount);
          if (Number.isFinite(previousCount) && previousCount >= 0
            && Array.isArray(loan.installments) && loan.installments.length > previousCount) {
            loan.installments = loan.installments.slice(0, previousCount);
            loan.installmentCount = Math.max(1, previousCount);
          }

          if (Array.isArray(payment.metadata.previousInstallments)) {
            const before = new Map(payment.metadata.previousInstallments.map(i => [Number(i.number), Number(i.amount)]));
            loan.installments = loan.installments.map(inst => before.has(Number(inst.number))
              ? { ...inst, amount: before.get(Number(inst.number)), paid: false, paidDate: null, receiptRef: null }
              : inst);
            if (Number.isFinite(Number(payment.metadata.previousInstallmentAmount))) {
              loan.installmentAmount = Number(payment.metadata.previousInstallmentAmount);
            }
          }
        }
        loan.status = computeLoanStatus(loan);
        if (loan.status !== 'completado' && loan.status !== 'archivado') {
          delete loan.completedAt;
          delete loan.finalStatus;
        }
      } else {
        let targetNumbers = Array.isArray(payment.installmentNumbers)
          ? payment.installmentNumbers.map(n => parseInt(n, 10)).filter(Number.isFinite)
          : [];

        if (targetNumbers.length === 0) {
          if (payment.installmentNumber === 'total' || payment.installmentNumber === 'all') {
            targetNumbers = loan.installments
              .filter(i => i.paid && (
                (payment.reference && i.receiptRef === payment.reference) ||
                (payment.date && i.paidDate === payment.date)
              ))
              .map(i => i.number);
          } else if (payment.installmentNumber != null) {
            const n = parseInt(payment.installmentNumber, 10);
            if (Number.isFinite(n)) targetNumbers = [n];
          }
        }

        // Fallback conservador: si no se pudo identificar, buscar por ref/fecha
        if (targetNumbers.length === 0 && (payment.reference || payment.date)) {
          targetNumbers = loan.installments
            .filter(i => i.paid && (
              (payment.reference && i.receiptRef === payment.reference) ||
              (!payment.reference && payment.date && i.paidDate === payment.date)
            ))
            .map(i => i.number);
        }

        loan.installments = loan.installments.map(inst => {
          if (!targetNumbers.includes(inst.number)) return inst;
          return {
            ...inst,
            paid: false,
            paidDate: null,
            receiptRef: null
          };
        });
      }

      // Recalcular estado del préstamo; si deja de estar completado, vuelve a la cartera activa
      loan.status = computeLoanStatus(loan);
      if (loan.status !== 'completado' && loan.status !== 'archivado') {
        delete loan.completedAt;
        delete loan.finalStatus;
      }

      const progress = computeLoanProgress(loan);
      loan.progressPercent = progress.progressPercent;
      loan.coveredInstallments = progress.coveredInstallments;
      loan.remainingEquivalent = progress.remainingEquivalent;
      loan.paidAmount = progress.collectedAmount;
      loan.pendingAmount = progress.pendingAmount;
    }

    db.payments.splice(paymentIndex, 1);
    await saveStateForRequest(request, db);

    return NextResponse.json({
      success: true,
      message: 'Pago eliminado y cartera actualizada',
      loanStatus: loan?.status || null
    });
  } catch (error) {
    console.error('Payments DELETE error:', error);
    return NextResponse.json({ success: false, error: 'Error al eliminar pago' }, { status: 500 });
  }
}

