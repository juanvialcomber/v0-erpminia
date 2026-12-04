import { createHash, timingSafeEqual } from 'node:crypto';
import { NextRequest } from 'next/server';

export const LAPATAGUA_ORGANIZATION_ID = '2bd7fe06-8e4f-4a3a-b261-e3f5d8aa3dee';

export function normalizePortalRut(value: unknown) {
  return String(value ?? '').trim().replace(/[.\s]/g, '').toUpperCase();
}

// The pilot is explicitly bound to a canonical company and folder. No default access.
export function getPortalPilot() {
  const eeccId = process.env.LAPATAGUA_EECC_PILOT_COMPANY_ID?.trim();
  const folderId = process.env.LAPATAGUA_EECC_PILOT_FOLDER_ID?.trim();
  const digest = process.env.LAPATAGUA_EECC_PILOT_CREDENTIAL_SHA256?.trim();
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!eeccId || !folderId || !digest || !uuid.test(eeccId) || !uuid.test(folderId) || !/^[0-9a-f]{64}$/i.test(digest)) return null;
  return { eeccId, folderId, digest };
}

export function verifyPortalCredential(value: string, digest: string) {
  if (!value || value.length > 512 || !/^[0-9a-f]{64}$/i.test(digest)) return false;
  return timingSafeEqual(createHash('sha256').update(value).digest(), Buffer.from(digest, 'hex'));
}

export function getPortalAttemptKey(rut: string, request: NextRequest) {
  const ip = request.headers.get('x-real-ip')
    || request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim()
    || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || 'unknown';
  return createHash('sha256').update(`${normalizePortalRut(rut)}|${ip}`).digest('hex');
}

