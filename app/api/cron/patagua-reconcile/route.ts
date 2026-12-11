export const dynamic = 'force-dynamic';
export const maxDuration = 60;

import { NextRequest, NextResponse } from 'next/server';
import { greenDb, GREEN_NO_STORE } from '@/lib/messages/greenapi';
import { syncGreenApiGroupHistory } from '@/lib/messages/greenapi-history-sync';
import { minasMailConfig, runMinasMailIntake } from '@/lib/production/minas-mail-intake';
import { runDailyMaintenanceMailStage } from '@/lib/maintenance/daily-maintenance-mail-stage';

// Existing twice-daily reconciliation: Gmail prepares source evidence only.
// Operational promotion remains behind the existing authenticated importer.
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 24 || request.headers.get('authorization') !== 'Bearer ' + secret)
    return NextResponse.json({ error: 'No autorizado' }, { status: 401, headers: GREEN_NO_STORE });

  // Mail runs hourly; WhatsApp combined reconciliation remains at 08:00 and 20:00 Chile.
  const chileHour = Number(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Santiago', hour: '2-digit', hourCycle: 'h23',
  }).format(new Date()));
  const db = greenDb();
  const intake = await runMinasMailIntake(db);
  const config = minasMailConfig();
  const maintenance = await runDailyMaintenanceMailStage(db, config?.org ?? null);
  console.info('[patagua-reconcile] mail intake', { status: intake.status, discovered: intake.discovered, accounted: intake.accounted, remaining: intake.remaining, errors: intake.errors, maintenance });
  if (chileHour !== 8 && chileHour !== 20) {
    const complete = (intake.status === 'checked' || intake.status === 'review_required') && maintenance.status === 'checked';
    return NextResponse.json({ ok: complete, mode: 'mail_only', minas_mail_intake: intake, maintenance },
      { status: complete ? 200 : (intake.status === 'backlog' || maintenance.status === 'backlog') && maintenance.status !== 'partial' ? 202 : 503, headers: GREEN_NO_STORE });
  }
  const [email, whatsapp, attachments] = await Promise.all([
    db.from('motil_email_source_manifest').select('email_sent_at,ingest_state,download_state')
      .order('email_sent_at', { ascending: false }).limit(1),
    db.from('motil_whatsapp_messages').select('occurred_at')
      .order('occurred_at', { ascending: false }).limit(1),
    db.from('motil_whatsapp_attachments').select('id', { count: 'exact', head: true })
      .in('download_status', ['unavailable', 'unsupported']),
  ]);
  if (email.error || whatsapp.error || attachments.error) {
    console.error('[patagua-reconcile] source query failed', {
      email: email.error?.code, whatsapp: whatsapp.error?.code, attachments: attachments.error?.code,
    });
    return NextResponse.json({ ok: false, error: 'source_query_failed' },
      { status: 503, headers: GREEN_NO_STORE });
  }

  let recovery: Awaited<ReturnType<typeof syncGreenApiGroupHistory>> | null = null;
  let recoveryError: string | null = null;
  try { recovery = await syncGreenApiGroupHistory(); }
  catch (error) {
    recoveryError = error instanceof Error ? error.message : 'recovery_failed';
  }

  const latestEmail = email.data?.[0]?.email_sent_at || null;
  const latestWhatsapp = whatsapp.data?.[0]?.occurred_at || null;
  const now = Date.now();
  const ageHours = (date: string | null) => date ? Math.round((now - Date.parse(date)) / 3600000 * 10) / 10 : null;
  const emailLagHours = ageHours(latestEmail);
  const whatsappLagHours = ageHours(latestWhatsapp);
  const staleEmail = emailLagHours === null || emailLagHours > 36;
  const staleWhatsapp = whatsappLagHours === null || whatsappLagHours > 36;
  const mailChecked = (intake.status === 'checked' || intake.status === 'review_required') && maintenance.status === 'checked';
  const ok = !staleEmail && !staleWhatsapp && !recoveryError && recovery?.failures === 0 && mailChecked;
  const result = {
    ok, checked_at: new Date(now).toISOString(),
    email: { latest_source_at: latestEmail, lag_hours: emailLagHours,
      status: staleEmail ? 'stale_manifest_requires_gmail_backfill' : 'fresh_manifest' },
    minas_mail_intake: intake,
    maintenance,
    whatsapp: { latest_event_at: latestWhatsapp, lag_hours: whatsappLagHours,
      status: staleWhatsapp ? 'stale' : 'fresh', recovery },
    attachments: { unavailable_or_unsupported: attachments.count ?? null },
    recovery_error: recoveryError,
    note: 'This reconciles freshness, prepares verified Minas Gmail originals and recovers WhatsApp history; it does not promote canonical operational records.',
  };
  const progressing = (intake.status === 'backlog' || maintenance.status === 'backlog') && maintenance.status !== 'partial' && !staleWhatsapp && !recoveryError && recovery?.failures === 0;
  if (!ok && !progressing) console.error('[patagua-reconcile] degraded', JSON.stringify(result));
  return NextResponse.json(result, { status: ok ? 200 : progressing ? 202 : 503, headers: GREEN_NO_STORE });
}
