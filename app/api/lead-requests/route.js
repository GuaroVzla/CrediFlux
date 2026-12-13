import { NextResponse } from 'next/server';
import {
  activePlans,
  canAccessRecord,
  checkWritePermission,
  computeLeadEstimate,
  getPublicLeadCatalog,
  getRequestUser,
  getStateForRequest,
  insertPublicLead,
  lookupPublicClientByDni,
  normalizeDashboardState,
  normalizeDni,
  saveStateForRequest,
  validateLeadRequest,
} from '@/modules/leads/service';
import { LeadLinkError, requireLeadLinkOwner } from '@/server/leads/link-token';
import { isLegacyAuthAllowed } from '@/server/supabase/env';

// El catálogo público y el envío no pueden prerenderizarse: leen el estado actual.
export const dynamic = 'force-dynamic';

/**
 * El enlace firmado es obligatorio en producción: sin token, la resolución del
 * dueño caería al primer administrador y expondría datos de otro tenant.
 * El fallback legado (dev/test) se conserva sólo detrás de isLegacyAuthAllowed.
 */
function requirePublicOwner(ref) {
  const ownerId = requireLeadLinkOwner(ref);
  if (!ownerId && !isLegacyAuthAllowed()) {
    throw new LeadLinkError('El enlace de solicitud no es válido');
  }
  return ownerId;
}

function refFromRequest(request) {
  try {
    return new URL(request?.url || 'http://localhost').searchParams.get('ref');
  } catch {
    return null;
  }
}

function publicErrorResponse(error, fallback) {
  const invalidLink = error instanceof LeadLinkError;
  return NextResponse.json(
    { success: false, error: invalidLink ? error.message : fallback },
    { status: invalidLink ? 400 : 500 }
  );
}

/** Catálogo público: productos activos (efectivo sin exigir existencia). */
export async function GET(request) {
  try {
    const ownerId = requireLeadLinkOwner(refFromRequest(request));
    const url = new URL(request?.url || 'http://localhost');
    const lookupDni = url.searchParams.get('lookupDni');
    if (lookupDni) {
      // Consultar la PII de un cliente exige el enlace firmado del tenant.
      if (!ownerId && !isLegacyAuthAllowed()) {
        throw new LeadLinkError('El enlace de solicitud no es válido');
      }
      const client = await lookupPublicClientByDni({ ownerId, dni: lookupDni });
      if (!client) {
        return NextResponse.json({ success: true, found: false });
      }
      return NextResponse.json({
        success: true,
        found: true,
        client,
      });
    }

    const { products } = await getPublicLeadCatalog({ ownerId });
    return NextResponse.json({
      success: true,
      products: products.map((p) => ({
        id: String(p.id),
        name: String(p.name || ''),
        costPrice: Number(p.costPrice) || 0,
        stock: Number(p.stock) || 0,
        isCash: Boolean(p.isCash),
        isActive: p.isActive !== false,
        plans: activePlans(p).map((plan) => ({
          cuotas: plan.cuotas,
          rate: plan.rate,
          total: Number((Number(p.costPrice) + Number(p.costPrice) * (plan.rate / 100) * (p.isCash ? plan.cuotas : 1)).toFixed(2)),
        })),
      })),
    });
  } catch (error) {
    console.error('Lead requests GET error:', error);
    return publicErrorResponse(error, 'No se pudo cargar el catálogo de financiamiento');
  }
}

/** Envío anónimo del formulario público. */
export async function POST(request) {
  try {
    const body = await request.json();
    const ref = body?.ref ?? refFromRequest(request);
    const ownerId = requirePublicOwner(ref);
    const { products, ownerId: catalogOwnerId } = await getPublicLeadCatalog({ ownerId });
    const validated = validateLeadRequest(body, products);
    if (!validated.ok) {
      return NextResponse.json({ success: false, error: validated.error }, { status: 400 });
    }

    const { value, product } = validated;
    const estimate = computeLeadEstimate(
      product, value.installmentCount, value.downPayment, value.quantity, value.principal
    );
    const now = new Date().toISOString();
    const lead = {
      id: `lead_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`,
      // Dueño del enlace (token firmado). Sin token se usa el administrador
      // legado para no romper el enlace público ya publicado.
      userId: catalogOwnerId || undefined,
      name: value.name,
      dni: value.dni,
      phone: value.phone,
      address: value.address,
      productId: value.productId,
      productName: String(product.name || ''),
      quantity: estimate.quantity,
      downPayment: estimate.downPayment,
      installmentCount: estimate.installmentCount,
      interestRate: estimate.interestRate,
      principal: estimate.principal,
      totalAmount: estimate.totalAmount,
      installmentAmount: estimate.installmentAmount,
      status: 'pendiente',
      notes: value.notes,
      decidedAt: null,
      decidedBy: null,
      clientId: null,
      loanId: null,
      metadata: {
        source: ref ? 'public_link' : 'public_form',
        ...(product.isCash ? { requestedAmount: estimate.principal } : {}),
      },
      createdAt: now,
      updatedAt: now,
    };

    // La persistencia puede reasignar el ID (en Supabase `lead_*` -> UUID).
    // Se devuelve el ID guardado para que el dashboard apruebe la fila real.
    const savedLead = await insertPublicLead(lead, { ownerId });
    return NextResponse.json({
      success: true,
      message: 'Solicitud enviada. Un administrador la revisará y se pondrá en contacto contigo.',
      leadId: String(savedLead?.id || lead.id),
    }, { status: 201 });
  } catch (error) {
    console.error('Lead requests POST error:', error);
    return publicErrorResponse(error, 'No se pudo enviar la solicitud');
  }
}

/**
 * Decisión del administrador. Aprobar da de alta al cliente (o reutiliza el
 * existente por cédula) y devuelve los datos para precargar el financiamiento.
 * Rechazar conserva la solicitud como rechazada sin crear cliente ni préstamo.
 */
export async function PATCH(request) {
  try {
    const db = await getStateForRequest(request);
    normalizeDashboardState(db);
    const perm = checkWritePermission(request, db);
    if (!perm.allowed) {
      return NextResponse.json(
        { success: false, error: perm.error, licenseExpired: true },
        { status: 403 }
      );
    }
    const user = perm.user || getRequestUser(request, db);
    if (!user) {
      return NextResponse.json({ success: false, error: 'No autenticado' }, { status: 401 });
    }

    const body = await request.json();
    const isUpdate = body?.action === 'update';
    const decision = body?.decision === 'approve' || body?.decision === 'reject' ? body.decision : null;
    if (!body?.id) {
      return NextResponse.json(
        { success: false, error: 'Identificador de solicitud requerido' },
        { status: 400 }
      );
    }
    if (!isUpdate && !decision) {
      return NextResponse.json(
        { success: false, error: 'Decisión inválida: usa aprobar o rechazar' },
        { status: 400 }
      );
    }

    const requestedId = String(body.id);
    const lead = (db.leads || []).find((l) => String(l.id) === requestedId);
    const dniKey = normalizeDni(lead?.dni ?? body?.dni);
    if (!lead) {
      // Un ID desfasado (p. ej. el `lead_*` interno frente al UUID persistido)
      // debe explicarse; si la cédula ya tiene una decisión, se reporta ese estado.
      const resolvedByDni = dniKey
        ? (db.leads || []).find((l) => normalizeDni(l.dni) === dniKey && l.status !== 'pendiente')
        : null;
      return NextResponse.json({
        success: false,
        error: resolvedByDni
          ? `La solicitud de ${resolvedByDni.name || 'este solicitante'} ya fue resuelta (${resolvedByDni.status}). Recarga la vista para ver el estado actual.`
          : `No se encontró la solicitud con ID ${requestedId}. Puede haber sido eliminada, ya procesada o no pertenecer a tu usuario; recarga la vista e inténtalo de nuevo.`,
        ...(resolvedByDni ? { leadId: resolvedByDni.id, status: resolvedByDni.status } : {}),
      }, { status: resolvedByDni ? 409 : 404 });
    }
    if (!canAccessRecord(user, lead)) {
      return NextResponse.json({ success: false, error: 'No autorizado para resolver esta solicitud' }, { status: 403 });
    }
    if (lead.status !== 'pendiente') {
      return NextResponse.json({
        success: false,
        error: `La solicitud ya fue resuelta (${lead.status}). Recarga la vista para ver el estado actual.`,
        leadId: lead.id,
        status: lead.status,
      }, { status: 409 });
    }

    const now = new Date().toISOString();

    if (isUpdate) {
      const nextProductId = body.productId ? String(body.productId) : String(lead.productId || '');
      const product = (db.products || []).find((p) => String(p.id) === nextProductId && canAccessRecord(user, p));
      if (!product) {
        return NextResponse.json({ success: false, error: 'Producto no encontrado para la solicitud' }, { status: 400 });
      }
      const quantity = Math.max(1, Number(body.quantity ?? (Array.isArray(body.items) ? body.items[0]?.quantity : lead.quantity)) || 1);
      const installmentCount = Math.max(1, Number(body.installmentCount) || Number(lead.installmentCount) || 1);
      const downPayment = Math.max(0, Number(body.downPayment) || 0);
      const principal = Math.max(0, Number(body.principal) || 0);
      const interestRate = Number.isFinite(Number(body.interestRate)) ? Number(body.interestRate) : Number(lead.interestRate) || 0;
      const estimate = computeLeadEstimate(product, installmentCount, downPayment, quantity, principal);
      const scheduleFrequency = String(body.frequency || lead.metadata?.frequency || 'quincenal');
      const scheduleWeekday = body.paymentWeekday ?? lead.metadata?.paymentWeekday ?? null;
      const scheduleDays = Array.isArray(body.paymentDays) ? body.paymentDays : (lead.metadata?.paymentDays || []);

      lead.clientId = body.clientId ? String(body.clientId) : (lead.clientId || null);
      lead.productId = String(product.id);
      lead.productName = String(product.name || lead.productName || '');
      lead.quantity = estimate.quantity;
      lead.downPayment = estimate.downPayment;
      lead.installmentCount = estimate.installmentCount;
      lead.interestRate = Number.isFinite(Number(body.interestRate)) ? Number(body.interestRate) : estimate.interestRate;
      lead.principal = estimate.principal;
      lead.totalAmount = estimate.totalAmount;
      lead.installmentAmount = estimate.installmentAmount;
      lead.notes = String(body.notes ?? lead.notes ?? '').trim().slice(0, 1000);
      lead.metadata = {
        ...(lead.metadata && typeof lead.metadata === 'object' ? lead.metadata : {}),
        frequency: scheduleFrequency,
        paymentWeekday: scheduleWeekday,
        paymentDays: scheduleDays,
      };
      lead.updatedAt = now;

      const saved = await saveStateForRequest(request, db);
      if (saved === false) {
        return NextResponse.json(
          { success: false, error: 'La solicitud se actualizó en memoria pero no se pudo guardar. Inténtalo de nuevo.' },
          { status: 500 }
        );
      }
      return NextResponse.json({ success: true, message: 'Solicitud actualizada', lead });
    }

    const decisionNotes = String(body?.notes || '').trim().slice(0, 1000);
    let client = null;

    if (decision === 'approve') {
      if (dniKey && (db.blacklist || []).some((b) => canAccessRecord(user, b) && normalizeDni(b.dni) === dniKey)) {
        return NextResponse.json(
          { success: false, error: 'El solicitante está en la lista negra', blacklisted: true },
          { status: 409 }
        );
      }
      client = (db.clients || []).find((c) => canAccessRecord(user, c) && dniKey && normalizeDni(c.dni) === dniKey);
      if (!client) {
        client = {
          id: `cli_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`,
          userId: user.id,
          name: String(lead.name || '').trim(),
          dni: String(lead.dni || '').trim(),
          phone: String(lead.phone || '').trim(),
          address: String(lead.address || '').trim(),
          trustLevel: 'Medio',
          creditLimit: 500,
          notes: `Registrado desde solicitud pública${lead.id ? ` #${lead.id}` : ''}`,
          createdAt: now,
        };
        db.clients.unshift(client);
      }
      // No se pasa a 'aprobada' todavía: la solicitud debe seguir visible en
      // el KPI de pendientes hasta que se genere el contrato (POST /api/loans
      // con leadId) o se rechace explícitamente.
      lead.status = 'pendiente';
      lead.clientId = client.id;
    } else {
      lead.status = 'rechazada';
      if (decisionNotes) lead.notes = `${lead.notes || ''}\nRechazo: ${decisionNotes}`.trim();
    }

    lead.decidedAt = now;
    lead.decidedBy = user.id;
    lead.updatedAt = now;

    const product = (db.products || []).find((p) => String(p.id) === String(lead.productId));
    const plan = product
      ? activePlans(product).find((p) => p.cuotas === Number(lead.installmentCount)) || null
      : null;

    const saved = await saveStateForRequest(request, db);
    if (saved === false) {
      return NextResponse.json(
        { success: false, error: 'La solicitud se resolvió en memoria pero no se pudo guardar. Inténtalo de nuevo.' },
        { status: 500 }
      );
    }
    return NextResponse.json({
      success: true,
      message: decision === 'approve'
        ? 'Solicitud aprobada. Completa la frecuencia de pago para generar el contrato.'
        : 'Solicitud rechazada y retirada de pendientes.',
      lead,
      client,
      product: product ? {
        id: String(product.id),
        name: String(product.name || ''),
        costPrice: Number(product.costPrice) || 0,
        isCash: Boolean(product.isCash),
        stock: Number(product.stock) || 0,
      } : null,
      plan: plan ? { cuotas: plan.cuotas, rate: plan.rate } : null,
    });
  } catch (error) {
    console.error('Lead requests PATCH error:', error);
    return NextResponse.json(
      { success: false, error: 'No se pudo resolver la solicitud' },
      { status: 500 }
    );
  }
}
