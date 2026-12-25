import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {historicalBackfillBudget} from '../lib/integrations/laudus/historical-budget.mjs';
const b=(remaining,exact=true)=>({tracked_remaining:remaining,monthly_remaining_exact:exact});
test('first day of a 31-day month reserves all scheduled operations and a login',()=>{
 const d=new Date('2027-01-01T00:00:00Z');
 assert.deepEqual(historicalBackfillBudget(b(2000),30,d),{allowed:true,reason:null,remaining:2000,reserve:1440,plannedCalls:31});
 assert.equal(historicalBackfillBudget(b(1471),30,d).allowed,true);
 assert.equal(historicalBackfillBudget(b(1470),30,d).allowed,false);
});
test('reserve reduces as UTC month progresses, including leap day and last day',()=>{
 assert.equal(historicalBackfillBudget(b(2000),30,new Date('2028-02-01T00:00:00Z')).reserve,1360);
 assert.equal(historicalBackfillBudget(b(2000),30,new Date('2027-01-31T23:59:59Z')).reserve,240);
 assert.equal(historicalBackfillBudget(b(2000),30,new Date('2027-02-01T00:00:00Z')).reserve,1320);
});
test('unknown and depleted quota fail closed; the historical cursor is not changed',()=>{
 for (const budget of [b(0),b(null),b(NaN),b(-1),b(2000,false),null])assert.equal(historicalBackfillBudget(budget,30,new Date('2026-12-25')).allowed,false);
 assert.equal(historicalBackfillBudget(b(2000),0,new Date('2026-12-25')).allowed,false);
});
test('manual, scheduled, stock fallback, and leased runner share the policy before reading Laudus',()=>{
 const route=readFileSync('app/api/cron/laudus-accounting-backfill/route.ts','utf8');
 const stock=readFileSync('app/api/cron/laudus-stock-daily/route.ts','utf8');
 const runner=readFileSync('lib/integrations/laudus/accounting-backfill.ts','utf8');
 assert.equal((route.match(/historicalBackfillBudget\(budget,MAX_CALLS_PER_RUN\)/g)||[]).length,2);
 assert.match(stock,/historicalBackfillBudget\(budget,BACKFILL_FALLBACK_CALLS\)/);
 assert.match(runner,/historicalBackfillBudget\(budget,boundedMaxCalls\)/);
 assert.ok(runner.indexOf('historicalBackfillBudget(budget,boundedMaxCalls)')<runner.indexOf("await listLaudus('/accounting/journal/entries/list'"));
 assert.match(runner,/await releaseLease\(db,organizationId,leaseToken\);\s*return \{organizationId,status:'skipped_budget'/);
 assert.match(stock,/syncLaudusStockDaily\(String\(organizationId\), db\)/);
});
