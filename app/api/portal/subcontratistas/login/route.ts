export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { getPortalPilot, getPortalAttemptKey, verifyPortalCredential } from '@/lib/api/lapatagua-eecc-portal';
import {
  buildSubcontractorSessionPayload,
  createSubcontractorCookieValue,
  ensurePortalCarpeta,
  findMatchingEeccRecords,
  normalizeRutDigits,
} from '@/lib/subcontractor-session';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const rutInput = String(body.rut || '').trim();
    const password = String(body.password || '');
    const rut = normalizeRutDigits(rutInput);

    if (!rut) {
      return NextResponse.json({ error: 'El RUT es obligatorio' }, { status: 400 });
    }

    const pilot = getPortalPilot();
    if (!pilot) return NextResponse.json({ error: 'Portal no habilitado' }, { status: 503 });
    const supabase = getSupabaseServerClient();
    const attemptKey = getPortalAttemptKey(rut, request);
    const { data: attempts, error: attemptError } = await supabase.rpc('eecc_portal_login_attempt', {
      p_attempt_key: attemptKey, p_success: false,
    });
    if (attemptError) return NextResponse.json({ error: 'Acceso no disponible' }, { status: 503 });
    const attempt = Array.isArray(attempts) ? attempts[0] : attempts;
    if (!attempt?.allowed) return NextResponse.json({ error: 'Demasiados intentos' }, {
      status: 429, headers: { 'Retry-After': String(attempt?.retry_after_seconds || 1800) },
    });
    if (!verifyPortalCredential(password, pilot.digest)) {
      return NextResponse.json({ error: 'Credenciales inválidas' }, { status: 401 });
    }
    const eeccList = await findMatchingEeccRecords(supabase, rut);

    if (eeccList.length === 0) {
      return NextResponse.json(
        { error: 'No existe una EECC registrada para este RUT' },
        { status: 404 }
      );
    }

    const eecc = eeccList.find((item) => item.is_active) || eeccList[0];
    const carpetaResult = await ensurePortalCarpeta(supabase, eecc, rut);
    if (!carpetaResult.carpeta) return NextResponse.json({ error: 'Carpeta piloto no habilitada' }, { status: 403 });
    const { error: resetError } = await supabase.rpc('eecc_portal_login_attempt', {
      p_attempt_key: attemptKey, p_success: true,
    });
    if (resetError) return NextResponse.json({ error: 'Acceso no disponible' }, { status: 503 });

    const sessionPayload = buildSubcontractorSessionPayload({
      rut,
      eeccId: eecc.id,
      eeccName: eecc.name,
      contactoEmail: eecc.email || undefined,
      maxAgeSeconds: 8 * 60 * 60,
    });

    const cookieValue = await createSubcontractorCookieValue(sessionPayload);
    const isProduction = process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production';

    const response = NextResponse.json({
      success: true,
      session: {
        rut,
        eecc: {
          id: eecc.id,
          name: eecc.name,
          rut: eecc.rut,
          representative: eecc.representative,
          email: eecc.email,
          phone: eecc.phone,
          is_active: eecc.is_active,
          notes: eecc.notes,
        },
        carpeta: carpetaResult.carpeta,
        can_upload: Boolean(carpetaResult.carpeta),
        warning: carpetaResult.warning,
      },
    });

    response.cookies.set('subcontractor_token', cookieValue, {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'lax',
      path: '/',
      maxAge: 8 * 60 * 60,
    });

    return response;
  } catch (error) {
    console.error('[portal-subcontratistas] login error:', error);
    return NextResponse.json({ error: 'No se pudo iniciar sesion' }, { status: 500 });
  }
}
