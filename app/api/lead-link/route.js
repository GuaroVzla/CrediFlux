import { NextResponse } from 'next/server';
import {
  checkWritePermission,
  getRequestUser,
  getStateForRequest,
  normalizeDashboardState,
} from '@/modules/leads/service';
import { createLeadLinkToken } from '@/server/leads/link-token';

// La identidad depende de la sesión/cookies: nunca prerenderizar.
export const dynamic = 'force-dynamic';

/** Devuelve el token del enlace público único del usuario autenticado. */
export async function GET(request) {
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
    if (!user?.id) {
      return NextResponse.json({ success: false, error: 'No autenticado' }, { status: 401 });
    }

    const token = createLeadLinkToken(user.id);
    return NextResponse.json({
      success: true,
      token,
      path: `/solicitar?ref=${encodeURIComponent(token)}`,
      shortPath: `/solicitud?ref=${encodeURIComponent(token)}`,
      paymentPath: `/pago?ref=${encodeURIComponent(token)}`,
    });
  } catch (error) {
    console.error('Lead link GET error:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'No se pudo generar el enlace' },
      { status: 500 }
    );
  }
}
