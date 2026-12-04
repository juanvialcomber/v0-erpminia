import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { NextRequest } from 'next/server';
import { getSupabaseServerClient } from '@/lib/supabase-server';

export const LAPATAGUA_ORGANIZATION_ID = '2bd7fe06-8e4f-4a3a-b261-e3f5d8aa3dee';
export const EECC_PORTAL_COOKIE = 'lapatagua_eecc_portal';
export const EECC_PORTAL_COOKIE_MAX_AGE = 60 * 60 * 8;

export function normalizePortalRut(value: unknown) {
  return String(value ?? '').trim().replace(/[.\s]/g, '').toUpperCase();
}

export function derivePortalPassword(rutValue: unknown) {
  const rut = normalizePortalRut(rutValue);
  const body = rut.split('-')[0]?.replace(/\D/g, '') ?? '';
  if (body.length < 4) return '';
  return `lapatagua${body.slice(-4)}`;
}

function signingKey() {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) throw new Error('Portal signing key is not configured');
  return createHash('sha256').update(`motil:lapatagua-eecc-session:v1:${serviceKey}`).digest();
}

function sign(payload: string) {
  return createHmac('sha256', signingKey()).update(payload).digest('base64url');
}

export function createPortalSession(eeccId: string, rut: string) {
  const payload = Buffer.from(JSON.stringify({
    eeccId,
    rut: normalizePortalRut(rut),
    exp: Math.floor(Date.now() / 1000) + EECC_PORTAL_COOKIE_MAX_AGE,
  })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function readPortalSession(request: NextRequest) {
  const token = request.cookies.get(EECC_PORTAL_COOKIE)?.value;
  if (!token) return null;
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      eeccId?: string; rut?: string; exp?: number;
    };
    if (!decoded.eeccId || !decoded.rut || !decoded.exp || decoded.exp <= Date.now() / 1000) return null;
    return { eeccId: decoded.eeccId, rut: decoded.rut };
  } catch {
    return null;
  }
}

export function getPortalAttemptKey(rut: string, request: NextRequest) {
  const ip = request.headers.get('x-real-ip')
    || request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim()
    || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || 'unknown';
  return createHash('sha256').update(`${normalizePortalRut(rut)}|${ip}`).digest('hex');
}

export async function getPortalCompany(request: NextRequest) {
  const session = readPortalSession(request);
  if (!session) return null;
  const db = getSupabaseServerClient();
  const { data, error } = await db.from('eecc')
    .select('id, organization_id, name, rut, is_active')
    .eq('id', session.eeccId)
    .eq('organization_id', LAPATAGUA_ORGANIZATION_ID)
    .eq('is_active', true)
    .maybeSingle();
  if (error || !data || normalizePortalRut(data.rut) !== session.rut) return null;
  return data;
}
