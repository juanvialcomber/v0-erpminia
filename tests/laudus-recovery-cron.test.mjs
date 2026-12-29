import fs from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {needsLaudusRecovery} from '../lib/integrations/laudus/recovery-policy.mjs';

const route = fs.readFileSync('app/api/cron/laudus-recovery/route.ts','utf8');
const vercel = JSON.parse(fs.readFileSync('vercel.json','utf8'));

test('Laudus recovery targets the five overdue core domains plus suppliers and never runs backfill',()=>{
  assert.match(route,/syncLaudusProducts/);
  assert.match(route,/syncLaudusProcurement/);
  assert.match(route,/syncLaudusBankStatements/);
  assert.match(route,/syncLaudusAccountingEntries/);
  assert.match(route,/syncLaudusPurchaseWaybills/);
  assert.match(route,/syncLaudusSuppliers/);
  assert.match(route,/needsLaudusRecovery/);
  assert.match(route,/'products', 'waybills', 'bank_statements', 'accounting_entries', 'procurement', 'suppliers'/);
  assert.doesNotMatch(route,/runLaudusAccountingBackfill/);
});

test('recovery policy recovers freshness-degraded rows with consecutive_failures=0 and respects cooldown/running guards',()=>{
  const now = Date.parse('2026-12-29T14:00:00Z');
  const staleCore = (domain) => ({organization_id:'o',domain,health_status:'degraded',consecutive_failures:0,last_failure_at:null,next_due_at:'2026-12-11T05:20:00Z'});
  for (const domain of ['products','waybills','bank_statements','accounting_entries','procurement']) {
    assert.equal(needsLaudusRecovery(staleCore(domain),now),true,domain);
  }
  // Not overdue and zero failures: a healthy-ish degraded flag must not be retried blindly.
  assert.equal(needsLaudusRecovery({...staleCore('products'),next_due_at:'2026-12-30T05:00:00Z'},now),false);
  // Consecutive failures still recoverable once cooldown passes; blocked during cooldown.
  assert.equal(needsLaudusRecovery({...staleCore('accounting_entries'),consecutive_failures:2,last_failure_at:'2026-12-29T13:00:00Z',next_due_at:null},now),true);
  assert.equal(needsLaudusRecovery({...staleCore('accounting_entries'),consecutive_failures:2,last_failure_at:'2026-12-29T13:50:00Z',next_due_at:null},now),false);
  // Running domain: only stale runs (>30 min), never fresh runs.
  assert.equal(needsLaudusRecovery({...staleCore('products'),health_status:'running',last_started_at:'2026-12-29T13:55:00Z'},now),false);
  assert.equal(needsLaudusRecovery({...staleCore('products'),health_status:'running',last_started_at:'2026-12-29T13:00:00Z'},now),true);
  // Non-recoverable domains stay excluded (stock, financial_masters, warehouses).
  for (const domain of ['stock','financial_masters','warehouses']) assert.equal(needsLaudusRecovery(staleCore(domain),now),false);
});

test('Laudus recovery preserves cooldown and monthly reserve with wider core batch budget',()=>{
  assert.match(route,/COOLDOWN_MINUTES/);
  assert.match(route,/STALE_RUNNING_MINUTES/);
  assert.match(route,/RECOVERY_CALL_BUDGET = 45/);
  assert.match(route,/MINIMUM_MONTHLY_RESERVE = 200/);
  assert.match(route,/monthly_remaining_exact/);
  assert.match(route,/remaining - RECOVERY_CALL_BUDGET < MINIMUM_MONTHLY_RESERVE/);
});

test('Laudus recovery remains protected by CRON_SECRET',()=>{
  assert.match(route,/CRON_SECRET/);
  assert.match(route,/authorization/);
  assert.match(route,/Bearer/);
  assert.match(route,/No autorizado/);
});

test('Laudus recovery uses tracked domain operations and isolates failures',()=>{
  assert.match(route,/withLaudusApiUsageTracking/);
  assert.match(route,/status: 'failed'/);
});

test('Laudus recovery schedule remains staggered away from stock and backfill crons',()=>{
  const recovery=vercel.crons.find((cron)=>cron.path==='/api/cron/laudus-recovery');
  assert.ok(recovery);
  assert.equal(recovery.schedule,'50 * * * *');
  const stock=vercel.crons.find((cron)=>cron.path==='/api/cron/laudus-stock-daily');
  const backfill=vercel.crons.find((cron)=>cron.path==='/api/cron/laudus-accounting-backfill');
  assert.notEqual(recovery.schedule,stock?.schedule);
  assert.notEqual(recovery.schedule,backfill?.schedule);
  assert.equal(backfill.schedule,'35 2,14 * * *');
});
