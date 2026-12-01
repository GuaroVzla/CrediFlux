import { NextResponse } from 'next/server';
import {
  canAccessRecord,
  checkWritePermission,
  getRequestUser,
  getPaymentReportsForRequest,
  getStateForRequest,
  normalizeDashboardState,
} from '@/modules/payments/service';
import { buildPaymentReportsBody } from '@/server/dashboard/builders';
import { resolveUploadUrls } from '@/server/services/uploads.js';
import { registerReportedPayment } from '@/modules/payments/reports';
import { updatePaymentReportDecision } from '@/server/payments/reports';

export const dynamic = 'force-dynamic';

/** Bandeja administrativa de reportes de pago (admin dueño del enlace). */
export async function GET(request) {
  try {
    // Sondeo frecuente: se lee sólo la bandeja de reportes, no las 16 tablas
    // del estado completo (el PATCH sí necesita loans/payments).
    const db = await getPaymentReportsForRequest(request);
    normalizeDashboardState(db);
    const user = getRequestUser(request, db);
    if (!user) {
      return NextResponse.json({ success: false, error: 'No autenticado' }, { status: 401 });
    }

    const body = buildPaymentReportsBody(db, user);
    const urls = body.paymentReports.map((report) => report.receiptUrl);
    const resolved = urls.length ? await resolveUploadUrls(urls) : [];
    return NextResponse.json({
      ...body,
      paymentReports: body.paymentReports.map((report, index) => ({
        ...report,
        receiptUrl: resolved[index] || report.receiptUrl,
      })),
    });
  } catch (error) {
    console.error('Payment reports GET error:', error);
    return NextResponse.json({ success: false, error: 'Error al obtener los reportes de pago' }, { status: 500 });
  }
}

/**
 * Aprobar un reporte registra el pago real en el financiamiento con los mismos
 * cálculos de la caja; rechazar sólo cierra el reporte sin tocar la cartera.
 */
export async function PATCH(request) {
  try {
    const db = await getStateForRequest(request);
    normalizeDashboardState(db);
    const perm = checkWritePermission(request, db);
    if (!perm.allowed) {
      return NextResponse.json({ success: false, error: perm.error, licenseExpired: true }, { status: 403 });
    }
    const user = perm.user || getRequestUser(request, db);
    if (!user) {
      return NextResponse.json({ success: false, error: 'No autenticado' }, { status: 401 });
    }

    const body = await request.json();
    const reportId = String(body?.id || '').trim();
    const decision = body?.decision === 'approve' || body?.decision === 'reject' ? body.decision : null;
    if (!reportId) {
      return NextResponse.json({ success: false, error: 'Identificador de reporte requerido' }, { status: 400 });
    }
    if (!decision) {
      return NextResponse.json({ success: false, error: 'Decisión inválida: usa aprobar o rechazar' }, { status: 400 });
    }

    const report = (db.paymentReports || []).find((item) => String(item.id) === reportId);
    if (!report) {
      return NextResponse.json({ success: false, error: 'Reporte de pago no encontrado' }, { status: 404 });
    }
    if (!canAccessRecord(user, report)) {
      return NextResponse.json({ success: false, error: 'No autorizado para resolver este reporte' }, { status: 403 });
    }
    if (report.status !== 'pendiente') {
      return NextResponse.json({
        success: false,
        error: `El reporte ya fue resuelto (${report.status}).`,
        status: report.status,
      }, { status: 409 });
    }

    const notes = String(body?.notes || '').trim().slice(0, 1000) || null;

    if (decision === 'reject') {
      await updatePaymentReportDecision({
        ownerId: user.id,
        reportId,
        status: 'rechazado',
        decidedBy: user.id,
        notes: notes ? `Rechazo: ${notes}` : null,
        metadataPatch: { ...(report.metadata || {}) },
      });
      return NextResponse.json({
        success: true,
        message: 'Reporte de pago rechazado.',
        report: { ...report, status: 'rechazado' },
      });
    }

    const loan = (db.loans || []).find((item) => String(item.id) === String(report.loanId));
    if (!loan) {
      return NextResponse.json({
        success: false,
        error: 'El financiamiento del reporte ya no existe o no está disponible.',
      }, { status: 404 });
    }
    if (loan.archived) {
      return NextResponse.json({
        success: false,
        error: 'El financiamiento está dado de baja y no admite pagos.',
      }, { status: 409 });
    }

    let result;
    try {
      const applied = await registerReportedPayment({
        request,
        db,
        loan,
        report,
        userId: user.id,
      });
      result = applied.result;
    } catch (error) {
      const message = error?.message || 'No se pudo registrar el pago reportado';
      const status = /saldo|cuota|monto|supera|cancelada|no se encontró/i.test(message) ? 409 : 400;
      return NextResponse.json({ success: false, error: message }, { status });
    }

    await updatePaymentReportDecision({
      ownerId: user.id,
      reportId,
      status: 'aprobado',
      decidedBy: user.id,
      notes: notes ? `Aprobación: ${notes}` : null,
      metadataPatch: {
        ...(report.metadata || {}),
        paymentId: result.paymentId,
        appliedAmount: result.appliedAmount,
        loanStatus: result.status,
      },
    });

    return NextResponse.json({
      success: true,
      message: `Pago reportado registrado por $${Number(result.appliedAmount || 0).toFixed(2)}.`,
      report: { ...report, status: 'aprobado' },
      preview: result,
      loanStatus: result.status,
    });
  } catch (error) {
    console.error('Payment reports PATCH error:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'No se pudo resolver el reporte de pago' },
      { status: 500 },
    );
  }
}
