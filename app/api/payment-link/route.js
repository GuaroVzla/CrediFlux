import { NextResponse } from 'next/server';
import path from 'path';
import { LeadLinkError, requireLeadLinkOwner } from '@/server/leads/link-token';
import { insertPaymentReport, lookupClientForPayment } from '@/server/payments/reports';
import { saveUpload } from '@/server/services/uploads.js';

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
  return NextResponse.json(
    { success: false, error: invalidLink ? error.message : (error?.message || fallback) },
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

    const result = await lookupClientForPayment(ownerId, dni);
    if (!result.found) {
      return NextResponse.json({
        success: true,
        found: false,
        error: 'No encontramos un cliente con esa cédula en este enlace.',
      });
    }

    return NextResponse.json({
      success: true,
      found: true,
      client: result.client,
      loans: result.loans,
    });
  } catch (error) {
    console.error('Payment link GET error:', error);
    return publicErrorResponse(error, 'No se pudo consultar el cliente');
  }
}

/**
 * Envío anónimo del reporte de pago. El comprobante es obligatorio y se guarda
 * en el bucket privado del dueño del enlace; el administrador lo visualiza con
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
    if (file.type && !String(file.type).startsWith('image/')) {
      return NextResponse.json({
        success: false,
        error: 'El comprobante debe ser una imagen (PNG, JPG o JPEG).',
        code: 'INVALID_FILE_TYPE',
      }, { status: 415 });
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

    const buffer = Buffer.from(await file.arrayBuffer());
    const extension = path.extname(file.name || '') || '.png';
    const filename = `report_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${extension}`;
    const uploaded = await saveUpload(buffer, {
      filename,
      folder: 'payment-reports',
      contentType: file.type || undefined,
      userId: ownerId,
    });

    const report = await insertPaymentReport({
      ownerId,
      client: context.client,
      loan,
      loanType: isCash ? 'dinero' : 'producto',
      paymentType,
      amount,
      reportedDate,
      receiptUrl: uploaded.url,
      receiptMime: file.type || null,
      notes: notes || null,
      metadata: {
        source: 'public_payment_link',
        nextInstallment: loan.nextInstallment,
        pendingBalanceAtReport: loan.pendingBalance,
        remainingPrincipalAtReport: loan.remainingPrincipal,
      },
    });

    return NextResponse.json({
      success: true,
      message: 'Reporte de pago enviado. Un administrador verificará el comprobante y lo registrará.',
      reportId: String(report.id),
    }, { status: 201 });
  } catch (error) {
    console.error('Payment link POST error:', error);
    return publicErrorResponse(error, 'No se pudo enviar el reporte de pago');
  }
}
