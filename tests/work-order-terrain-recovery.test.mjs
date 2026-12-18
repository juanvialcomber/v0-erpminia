import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { isStaleWorkOrderTimer, parseTimerRecoveryTimestamp, terrainMeterPatch } from '../lib/maintenance/work-order-terrain-input.mjs';

const src = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
test('mobile hour meter accepts real zero and Chilean decimals, but never fabricates or reverses a reading', () => {
  assert.deepEqual(terrainMeterPatch('0', ''), { ok: true, data: { meter_reading: 0, meter_exit_reading: null, meter_unit: 'hours' } });
  assert.deepEqual(terrainMeterPatch('123,4', '125,5').data, { meter_reading: 123.4, meter_exit_reading: 125.5, meter_unit: 'hours' });
  for (const [a,b] of [['','1'],['8','7'],['-1','2'],['0x10','17'],['2','-1']]) assert.equal(terrainMeterPatch(a,b).ok,false);
});

test('mechanic receives the hour meters before timer controls and can see them even if the timer fails to load', () => {
  const parent=src('components/maintenance/work-order-detail.tsx'),mobile=src('components/maintenance/mobile-work-order-flow.tsx');
  assert.match(parent, /<MobileWorkOrderFlow[\s\S]+hasCanonicalAsset=.*[\s\S]+meterExit=/);
  assert.match(mobile, /canEdit && hasCanonicalAssignee && hasCanonicalAsset/);
  assert.match(mobile, /if \(error\) return <>\{meterPanel\}/);
  assert.match(src('components/maintenance/terrain-work-order-meter.tsx'), /method: 'PATCH'/);
});

test('stale detection starts at twelve hours and timestamps require a real timezone', () => {
  const now=Date.parse('2026-12-18T19:00:00Z');
  assert.equal(isStaleWorkOrderTimer('2026-12-18T07:00:00Z',now),true);
  assert.equal(isStaleWorkOrderTimer('2026-12-18T07:00:01Z',now),false);
  assert.equal(isStaleWorkOrderTimer(null,now),false);
  assert.equal(parseTimerRecoveryTimestamp('2026-12-01T13:30:56.648717+00:00'),'2026-12-01T13:30:56.648717+00:00');
  assert.equal(parseTimerRecoveryTimestamp('2026-12-01T13:30:56'),null);
});

test('stale switch asks for an explicit past pause; recovery keeps normal permissions and does not switch or close an order', () => {
  const mobile=src('components/maintenance/mobile-work-order-flow.tsx');
  const timer=src('app/api/maintenance/work-orders/[id]/timer/route.ts');
  const change=src('app/api/maintenance/work-orders/[id]/switch/route.ts');
  const sql=src('supabase/migrations/20261218142500_reconcile_stale_work_order_timer.sql');
  assert.match(mobile, /runningElsewherePossiblyStale && runningElsewhere\.timerStartedAt \? <>[\s\S]+StaleTimerRecovery/);
  assert.ok(timer.indexOf('requireAssignedMaintenanceExecution(context, workOrderId)') < timer.indexOf("if (action === 'recover_stale')"));
  assert.ok(change.indexOf('isStaleWorkOrderTimer(sourceTimer.timer_start_time)') < change.indexOf("rpc('switch_work_order_timer'"));
  assert.match(sql, /v_order\.timer_start_time is distinct from p_expected_start/);
  assert.match(sql, /p_stopped_at-v_order\.timer_start_time/);
  assert.match(sql, /timer_status='paused',timer_start_time=null/);
  assert.match(sql, /from public,anon,authenticated/);
  assert.doesNotMatch(sql, /set status = 'completed'|now\(\)-v_order\.timer_start_time\)\)/);
});
