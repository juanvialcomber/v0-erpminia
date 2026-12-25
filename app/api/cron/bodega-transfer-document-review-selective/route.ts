import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { runTransferV2Selective } from '@/lib/bodega/historical-transfer-selective.mjs';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 24 || request.headers.get('authorization') !== 'Bearer ' + secret) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  if (process.env.VERCEL_ENV !== 'production') {
    return NextResponse.json({ error: 'production_only' }, { status: 403 });
  }
  if (request.method !== 'GET') {
    return NextResponse.json({ error: 'method_not_allowed' }, { status: 405 });
  }
  if (request.nextUrl.searchParams.toString() !== '') {
    return NextResponse.json({ error: 'unsupported_parameters' }, { status: 400 });
  }
  const selective = await runTransferV2Selective(getSupabaseServerClient(), Date.now());
  return NextResponse.json(
    { selective, readOnlyEvidence: true, stockChanged: false },
    { status: selective.error ? 503 : 200 },
  );
}
