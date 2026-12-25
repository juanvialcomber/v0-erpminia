import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { isStaleWorkOrderTimer, parseTimerRecoveryTimestamp, terrainMeterPatch, formatWorkOrderMeter, workOrderMeterPair } from '../lib/maintenance/work-order-terrain-input.mjs';

const src = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
test('mobile hour meter accepts real zero and Chilean decimals, but never fabricates or reverses a reading', () => {
  assert.deepEqual(terrainMeterPatch('0', ''), { ok: true, data: { meter_reading: 0, meter_unit: 'hours' } });
  assert.deepEqual(terrainMeterPatch('123,4', '125,5').data, { meter_reading: 123.4, meter_exit_reading: 125.5, meter_unit: 'hours' });
  for (const [a,b] of [['','1'],['8','7'],['-1','2'],['0x10','17'],['2','-1']]) assert.equal(terrainMeterPatch(a,b).ok,false);
});

test('entry and exit can be saved separately without rewriting historical readings', () => {
  assert.deepEqual(terrainMeterPatch('0', '12,5', 0, null).data, { meter_exit_reading: 12.5, meter_unit: 'hours' });
  assert.deepEqual(terrainMeterPatch('3,8', '12,5', 0, 12.5).data, { meter_reading: 3.8, meter_unit: 'hours' });
  assert.equal(terrainMeterPatch('0', '', 0, 12.5).ok, false);
  assert.deepEqual(terrainMeterPatch('0', '0', 0, 0).data, { meter_unit: 'hours' });
  assert.deepEqual(workOrderMeterPair(0, 0), { ok: true, entry: 0, exit: 0 });
  assert.equal(workOrderMeterPair(null, 0).ok, false);
  assert.equal(workOrderMeterPair(15, 12).ok, false);
  assert.equal(workOrderMeterPair(false, 12).ok, false);
});

test('OT views share one editor and the report distinguishes zero, hours, kilometers and missing values', () => {
  const desktop = src('components/maintenance/work-order-execution-panel.tsx');
  assert.match(desktop, /canEditMeters && workOrder.canonical_asset_id/);
  assert.match(desktop, /<TerrainWorkOrderMeter/);
  assert.match(desktop, /id="work-order-final-report"[\s\S]*formatWorkOrderMeter\(workOrder.meter_exit_reading/);
  assert.equal(formatWorkOrderMeter(0, null), '0 h');
  assert.equal(formatWorkOrderMeter(12245.75, 'hours'), '12245,75 h');
  assert.equal(formatWorkOrderMeter(100, 'kilometers'), '100 km');
  assert.equal(formatWorkOrderMeter(null, 'hours'), 'Sin registro');
});

test('meter PATCH validates the complete saved pair and protects the authorized snapshot', () => {
  const route = src('app/api/maintenance/work-orders/[id]/route.ts');
  assert.match(route, /body.meter_exit_reading !== undefined \? body.meter_exit_reading : currentOrderState.meter_exit_reading/);
  assert.match(route, /workOrderMeterPair\(entry, exit\)/);
  assert.match(route, /update.eq\('assigned_person_id', executionAccess.personId\)/);
  assert.match(route, /currentOrderState\.status == null \? update\.is\('status', null\) : update\.eq\('status', currentOrderState\.status\)/);
  assert.match(route, /\['canonical_asset_id', 'meter_unit', 'meter_reading', 'meter_exit_reading'\]/);
  assert.match(route, /constrainMeterWrite\(\s*scopedUpdate\(updateData\)/);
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
