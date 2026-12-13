import { NextResponse } from 'next/server';
import { LeadLinkError, requireLeadLinkOwner } from '@/server/leads/link-token';
import { insertPaymentReport, lookupClientForPayment } from '@/server/payments/reports';
import { saveUpload } from '@/server/services/uploads.js';
import { normalizeImageMime, validateImageBuffer } from '@/server/security/image-signature';
import { getSupabaseAdminClientOrNull } from '@/server/supabase/admin';
import { isSupabaseConfigured } from '@/server/supabase/env';

// El enlace público consulta el estado actual del cliente: nunca prerenderizar.
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MAX_RECEIPT_BYTES = 4 * 1024 * 1024; // margen bajo el límite de Vercel

function refFromRequest(request, body = null) {
  try {
    return body?.ref ?? new URL(request?.url || 'http://localhost').searchParams.get('ref');
  } catch {
    return null;
  }
}

function publicErrorResponse(error, fallback, status = 500) {
  const invalidLink = error instanceof LeadLinkError;
  // Los mensajes de errores internos (BD, Storage, etc.) se registran en
  // servidor; al cliente sólo se le expone un texto genérico.
  return NextResponse.json(
    { success: false, error: invalidLink ? error.message : fallback },
    { status: invalidLink ? 400 : status },
  );
}

function normalizeType(value) {
  const type = String(value || '').trim();
  return ['cuota', 'abono', 'interest_only', 'capital'].includes(type) ? type : null;
}

/** Reutiliza el token del enlace de solicitudes con mensajes del flujo de pago. */
function requirePaymentOwner(token) {
  try {
    const ownerId = requireLeadLinkOwner(token);
    if (!ownerId) throw new LeadLinkError('El enlace de pago no es válido');
    return ownerId;
  } catch (error) {
    if (error instanceof LeadLinkError) {
      throw new LeadLinkError('El enlace de pago no es válido');
    }
    throw error;
  }
}

async function getLatestOwnerRate(ownerId) {
  if (!isSupabaseConfigured()) return null;
  const admin = getSupabaseAdminClientOrNull();
  if (!admin) return null;
  try {
    const { data } = await admin
      .from('exchange_rates')
      .select('rate, source, fetched_at, buy_rate, sell_rate')
      .eq('user_id', ownerId)
      .order('fetched_at', { ascending: false })
      .limit(10);
    const rows = Array.isArray(data) ? data : [];
    // Preferir BCV; si no hay, usar la tasa más reciente disponible.
    const bcv = rows.find((r) => String(r?.source || '').toLowerCase() === 'bcv');
    const picked = bcv || rows[0];
    const value = Number(picked?.rate);
    return Number.isFinite(value) && value > 0
      ? { rate: value, source: String(picked?.source || ''), fetchedAt: picked?.fetched_at || null }
      : null;
  } catch {
    return null;
  }
}

/**
 * Búsqueda pública por cédula dentro del tenant dueño del enlace.
 * Sólo devuelve financiamientos activos y un resumen sin datos internos.
 */
export async function GET(request) {
  try {
    const url = new URL(request.url);
    const ownerId = requirePaymentOwner(refFromRequest(request));
    if (!ownerId) {
      throw new LeadLinkError('El enlace de pago no es válido');
    }
    const dni = String(url.searchParams.get('dni') || '').trim();
    if (!dni) {
      return NextResponse.json({ success: false, error: 'Ingresa tu número de cédula' }, { status: 400 });
    }

    const [result, exchangeRate] = await Promise.all([
      lookupClientForPayment(ownerId, dni),
      getLatestOwnerRate(ownerId),
    ]);
    if (!result.found) {
      return NextResponse.json({
        success: true,
        found: false,
        exchangeRate,
        error: 'No encontramos un cliente con esa cédula en este enlace.',
      });
    }

    return NextResponse.json({
      success: true,
      found: true,
      client: result.client,
      loans: result.loans,
      exchangeRate,
    });
  } catch (error) {
    console.error('Payment link GET error:', error);
    return publicErrorResponse(error, 'No se pudo consultar el cliente');
  }
}

/**
 * Envío anónimo del reporte de pago. El comprobante es opcional: si el cliente
 * no lo tiene, declara el monto cancelado en bolívares. Con comprobante se
 * guarda en el bucket privado del dueño del enlace y el administrador lo ve con
 * una URL firmada.
 */
export async function POST(request) {
  try {
    const formData = await request.formData();
    const ownerId = requirePaymentOwner(refFromRequest(request, { ref: formData.get('ref') }));
    if (!ownerId) {
      throw new LeadLinkError('El enlace de pago no es válido');
    }

    const dni = String(formData.get('dni') || '').trim();
    const loanId = String(formData.get('loanId') || '').trim();
    const paymentType = normalizeType(formData.get('paymentType'));
    const amount = Number(formData.get('amount'));
    // La fecha del reporte la fija el servidor: es la fecha de registro.
    const reportedDate = new Date().toISOString().slice(0, 10);
    const notes = String(formData.get('notes') || '').trim().slice(0, 500);
    const file = formData.get('receiptFile');
    const withoutReceipt = String(formData.get('withoutReceipt') || '').toLowerCase() === 'true';
    const paidAmountBs = Number(formData.get('paidAmountBs'));
    // El buffer y el MIME real (detectado por firma) se calculan antes de tocar
    // la base de datos para descartar archivos falsos cuanto antes.
    let receiptBuffer = null;
    let receiptMime = null;
    let receiptExtension = null;

    if (!dni) {
      return NextResponse.json({ success: false, error: 'Ingresa tu número de cédula' }, { status: 400 });
    }
    if (!loanId) {
      return NextResponse.json({ success: false, error: 'Selecciona un financiamiento' }, { status: 400 });
    }
    if (!paymentType) {
      return NextResponse.json({ success: false, error: 'Selecciona el tipo de pago' }, { status: 400 });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ success: false, error: 'Ingresa un monto mayor que cero' }, { status: 400 });
    }
    if (withoutReceipt) {
      if (!Number.isFinite(paidAmountBs) || paidAmountBs <= 0) {
        return NextResponse.json({
          success: false,
          error: 'Ingresa el monto cancelado en bolívares.',
        }, { status: 400 });
      }
    } else {
      if (!file || typeof file !== 'object' || !(file.size > 0)) {
        return NextResponse.json({ success: false, error: 'Adjunta el comprobante de pago' }, { status: 400 });
      }
      if (file.size > MAX_RECEIPT_BYTES) {
        return NextResponse.json({
          success: false,
          error: `El comprobante pesa ${(file.size / (1024 * 1024)).toFixed(1)} MB y supera el máximo de 4 MB.`,
          code: 'PAYLOAD_TOO_LARGE',
        }, { status: 413 });
      }
      if (file.type && !normalizeImageMime(file.type)) {
        return NextResponse.json({
          success: false,
          error: 'El comprobante debe ser una imagen (PNG, JPG o JPEG).',
          code: 'INVALID_FILE_TYPE',
        }, { status: 415 });
      }
      receiptBuffer = Buffer.from(await file.arrayBuffer());
      const image = validateImageBuffer(receiptBuffer, file.type);
      if (!image.ok) {
        return NextResponse.json({
          success: false,
          error: image.error,
          code: 'INVALID_FILE_TYPE',
        }, { status: 415 });
      }
      receiptMime = image.mime;
      receiptExtension = image.extension;
    }

    const context = await lookupClientForPayment(ownerId, dni);
    if (!context.found) {
      return NextResponse.json(
        { success: false, error: 'No encontramos un cliente con esa cédula en este enlace.' },
        { status: 404 },
      );
    }

    const loan = context.loans.find((item) => String(item.id) === loanId);
    if (!loan) {
      return NextResponse.json(
        { success: false, error: 'El financiamiento seleccionado no está activo o no pertenece al cliente.' },
        { status: 404 },
      );
    }

    const isCash = loan.type === 'dinero';
    const validTypes = isCash ? ['interest_only', 'capital'] : ['cuota', 'abono'];
    if (!validTypes.includes(paymentType)) {
      return NextResponse.json(
        { success: false, error: 'El tipo de pago no corresponde a este financiamiento.' },
        { status: 400 },
      );
    }

    // Validaciones de monto con los datos vigentes del financiamiento.
    if (paymentType === 'cuota') {
      const expected = Number(loan.nextInstallment?.amount || 0);
      if (!expected || Math.abs(amount - expected) > 0.01) {
        return NextResponse.json(
          { success: false, error: `El monto debe coincidir con la cuota pendiente ($${expected.toFixed(2)}).` },
          { status: 400 },
        );
      }
    } else if (paymentType === 'abono') {
      if (amount > Number(loan.pendingBalance || 0) + 0.01) {
        return NextResponse.json(
          { success: false, error: 'El abono no puede superar el saldo total pendiente.' },
          { status: 400 },
        );
      }
    } else if (paymentType === 'interest_only') {
      const maxInterest = Number(loan.pendingBalance || 0);
      if (maxInterest > 0 && amount > maxInterest + 0.01) {
        return NextResponse.json(
          { success: false, error: 'El pago de intereses no puede superar el saldo de intereses pendiente.' },
          { status: 400 },
        );
      }
    } else if (paymentType === 'capital') {
      const maxCapital = Number(loan.remainingPrincipal || 0);
      if (maxCapital > 0 && amount > maxCapital + 0.01) {
        return NextResponse.json(
          { success: false, error: 'El abono a capital no puede superar el capital pendiente.' },
          { status: 400 },
        );
      }
    }

    let uploaded = null;
    if (!withoutReceipt) {
      const filename = `report_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${receiptExtension}`;
      uploaded = await saveUpload(receiptBuffer, {
        filename,
        folder: 'payment-reports',
        contentType: receiptMime,
        userId: ownerId,
      });
    }

    const report = await insertPaymentReport({
      ownerId,
      client: context.client,
      loan,
      loanType: isCash ? 'dinero' : 'producto',
      paymentType,
      amount,
      reportedDate,
      receiptUrl: uploaded?.url || null,
      receiptMime: withoutReceipt ? null : receiptMime,
      paidAmountBs: withoutReceipt ? paidAmountBs : null,
      notes: notes || null,
      metadata: {
        source: 'public_payment_link',
        withoutReceipt,
        paidAmountBs: withoutReceipt ? paidAmountBs : null,
        nextInstallment: loan.nextInstallment,
        pendingBalanceAtReport: loan.pendingBalance,
        remainingPrincipalAtReport: loan.remainingPrincipal,
      },
    });

    return NextResponse.json({
      success: true,
      message: withoutReceipt
        ? 'Reporte enviado. Un administrador verificará el pago y lo registrará.'
        : 'Reporte de pago enviado. Un administrador verificará el comprobante y lo registrará.',
      reportId: String(report.id),
    }, { status: 201 });
  } catch (error) {
    console.error('Payment link POST error:', error);
    return publicErrorResponse(error, 'No se pudo enviar el reporte de pago');
  }
}
