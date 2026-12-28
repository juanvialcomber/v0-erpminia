import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const mobile = await readFile(new URL('../components/maintenance/mobile-work-order-flow.tsx', import.meta.url), 'utf8');
const desktop = await readFile(new URL('../components/maintenance/work-order-timer.tsx', import.meta.url), 'utf8');
const timerRoute = await readFile(new URL('../app/api/maintenance/work-orders/[id]/timer/route.ts', import.meta.url), 'utf8');
const closeRoute = await readFile(new URL('../app/api/maintenance/work-orders/[id]/close/route.ts', import.meta.url), 'utf8');
const atomic = await readFile(new URL('../docs/production/sql/maintenance-close-atomic-v2.review.sql', import.meta.url), 'utf8');
const transport = await readFile(new URL('../lib/maintenance/atomic-close-api.mjs', import.meta.url), 'utf8');
const reviewRoute = await readFile(new URL('../app/api/maintenance/work-orders/[id]/review/route.ts', import.meta.url), 'utf8');
const closeQueue = await readFile(new URL('../components/maintenance/progressive-work-order-close-queue.tsx', import.meta.url), 'utf8');
const evidenceRoute = await readFile(new URL('../app/api/maintenance/work-orders/[id]/evidence/route.ts', import.meta.url), 'utf8');
const migration = await readFile(new URL('../supabase/migrations/20261005193000_work_order_timer_seconds_and_closure_evidence.sql', import.meta.url), 'utf8');

test('OT timer keeps second precision in database and APIs', () => {
  assert.match(migration, /total_timer_seconds integer not null default 0/);
  assert.match(migration, /extract\(epoch from \(v_now - v_new_start\)\)/);
  assert.match(timerRoute, /total_timer_seconds/);
  assert.match(timerRoute, /total_seconds: totalSeconds/);
});

test('mobile and desktop timers visibly tick every second', () => {
  assert.match(mobile, /setInterval\(\(\) => setNowMs\(Date\.now\(\)\), 1000\)/);
  assert.match(mobile, /workOrderTimerPresentation\(baseSeconds, timerStatus, timerStartTime, nowMs\)/);
  assert.match(mobile, /duration\(timerView\.runningSeconds\)/);
  assert.match(mobile, /duration\(timerView\.displaySeconds\)/);
  assert.match(desktop, /setInterval\(\(\) => setNowMs\(Date\.now\(\)\), 1000\)/);
  assert.match(desktop, /workOrderTimerPresentation\(totalSeconds, timerStatus, startTime, nowMs\)/);
  assert.match(desktop, /formatDuration\(timerView\.runningSeconds\)/);
  assert.match(desktop, /formatDuration\(timerView\.displaySeconds\)/);
  assert.match(mobile, /no está sumado al total consolidado/);
  assert.match(desktop, /no está sumado al total consolidado/);
  assert.match(desktop, /String\(seconds\)\.padStart\(2, '0'\)/);
});

test('closure UI requires a camera or image evidence and uses dedicated close endpoint', () => {
  assert.doesNotMatch(closeQueue, /capture="environment"/);
  assert.match(closeQueue, /accept="image\/jpeg,image\/png,image\/webp,image\/heic,image\/heif"/);
  assert.match(closeQueue, /uploadEvidence/);
  assert.match(closeQueue, /Agregar fotos/);
  assert.match(closeQueue, /multiple/);
  assert.match(closeQueue, /fallbackForm = new FormData\(\)/);
  assert.match(closeQueue, /fallbackForm\.append\('file', file\)/);
  assert.match(closeQueue, /evidenceCount/);
  assert.match(closeQueue, /\/evidence/);
  assert.match(closeQueue, /submitAtomicClose\(current.work_order_id/);
  assert.doesNotMatch(closeQueue, /patchCurrent\(\{ status:'completed'/);
});

test('server stores private photo evidence and blocks closure without it', () => {
  assert.match(migration, /work_order_evidence_files/);
  assert.match(migration, /maintenance-work-order-evidence/);
  assert.match(migration, /revoke all on table public\.work_order_evidence_files from anon, authenticated/);
  assert.match(evidenceRoute, /ALLOWED_TYPES/);
  assert.match(evidenceRoute, /12 \* 1024 \* 1024/);
  assert.match(atomic, /work_order_evidence_files/);
  assert.match(atomic, /e.evidence_type='photo'/);
  assert.match(atomic, /CLOSE_PHOTO_REQUIRED/);
  assert.match(transport, /Agrega al menos una foto de evidencia/);
});

test('dedicated closure terminates a running or paused timer before final close', () => {
  assert.match(atomic, /w.timer_status IN \('running','paused'\)/);
  assert.match(atomic, /PERFORM public.update_work_order_timer\(w.organization_id,w.id,'terminate'/);
  assert.match(atomic, /v_closed:=public.close_work_order_safely/);
  assert.doesNotMatch(closeRoute,/rpc\('update_work_order_timer'/);
});


test('paused calendar time never inflates mechanic execution duration at close', () => {
  assert.match(atomic, /v_hours:=CASE WHEN v_delegated THEN coalesce\(v_timer_hours,0\) ELSE greatest\(coalesce\(v_timer_hours,0\),coalesce\(p_actual_duration_hours,0\)\)/);
  assert.match(atomic, /v_timer_hours::text IN \('NaN','Infinity','-Infinity'\)/);
  assert.doesNotMatch(atomic.match(/v_hours:=.*;/)?.[0]||'',/downtime/);
});

test('completed OT can be approved by either canonical maintenance approver', () => {
  assert.match(reviewRoute, /Ariel López/);
  assert.match(reviewRoute, /Mauricio Astudillo/);
  assert.match(reviewRoute, /authorizedReviewers\.has/);
});
