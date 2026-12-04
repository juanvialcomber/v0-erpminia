import { NextRequest, NextResponse } from 'next/server';
import {
  createPortalSession, derivePortalPassword, EECC_PORTAL_COOKIE, EECC_PORTAL_COOKIE_MAX_AGE,
  getPortalAttemptKey, LAPATAGUA_ORGANIZATION_ID, normalizePortalRut,
} from '@/lib/api/lapatagua-eecc-portal';
import { getSupabaseServerClient } from '@/lib/supabase-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const token = request.cookies.get(EECC_PORTAL_COOKIE)?.value;
  if (!token) return NextResponse.json({ authenticated: false }, { headers: { 'Cache-Control': 'no-store' } });
  const { readPortalSession } = await import('@/lib/api/lapatagua-eecc-portal');
  const session = readPortalSession(request);
  if (!session) return NextResponse.json({ authenticated: false }, { headers: { 'Cache-Control': 'no-store' } });

  const db = getSupabaseServerClient();
  const { data, error } = await db.from('eecc')
    .select('id, organization_id, name, rut, is_active')
    .eq('id', session.eeccId)
    .eq('organization_id', LAPATAGUA_ORGANIZATION_ID)
    .eq('is_active', true)
    .maybeSingle();
  if (error || !data || normalizePortalRut(data.rut) !== session.rut) {
    const response = NextResponse.json({ authenticated: false }, { headers: { 'Cache-Control': 'no-store' } });
    response.cookies.delete(EECC_PORTAL_COOKIE);
    return response;
  }
  return NextResponse.json({ authenticated: true, company: { name: data.name } }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: NextRequest) {
  let body: { rut?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Ingresa tu RUT y clave.' }, { status: 400 });
  }

  const rut = normalizePortalRut(body.rut);
  const password = String(body.password ?? '');
  const attemptKey = getPortalAttemptKey(rut || 'unknown', request);
  const db = getSupabaseServerClient();
  const { data: attemptRows, error: attemptError } = await db.rpc('eecc_portal_login_attempt', {
    p_attempt_key: attemptKey,
    p_success: false,
  });
  if (attemptError) {
    return NextResponse.json({ error: 'El acceso no está disponible en este momento.' }, { status: 503 });
  }
  const attempt = Array.isArray(attemptRows) ? attemptRows[0] : attemptRows;
  if (!attempt?.allowed) {
    return NextResponse.json({ error: 'Demasiados intentos. Espera antes de volver a ingresar.' }, {
      status: 429, headers: { 'Retry-After': String(attempt?.retry_after_seconds || 1800), 'Cache-Control': 'no-store' },
    });
  }

  const { data: companies, error } = await db.from('eecc')
    .select('id, organization_id, name, rut, is_active')
    .eq('organization_id', LAPATAGUA_ORGANIZATION_ID)
    .eq('is_active', true)
    .limit(500);
  if (error) return NextResponse.json({ error: 'El acceso no está disponible en este momento.' }, { status: 503 });

  const company = (companies || []).find((item) => normalizePortalRut(item.rut) === rut);
  const expected = derivePortalPassword(company?.rut);
  if (!company || !expected || password !== expected) {
    return NextResponse.json({ error: 'RUT o clave incorrectos.' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }

  await db.rpc('eecc_portal_login_attempt', { p_attempt_key: attemptKey, p_success: true });
  const response = NextResponse.json({ authenticated: true, company: { name: company.name } }, {
    headers: { 'Cache-Control': 'no-store' },
  });
  response.cookies.set(EECC_PORTAL_COOKIE, createPortalSession(company.id, company.rut), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/lapatagua/proveedores',
    maxAge: EECC_PORTAL_COOKIE_MAX_AGE,
  });
  return response;
}

export async function DELETE() {
  const response = NextResponse.json({ authenticated: false }, { headers: { 'Cache-Control': 'no-store' } });
  response.cookies.set(EECC_PORTAL_COOKIE, '', {
    httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/api/lapatagua/proveedores', maxAge: 0,
  });
  return response;
}
