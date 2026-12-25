import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {effectiveActionDay,isActionOverdue,summarizeCorrectiveRows} from '../lib/hse/corrective-action-summary.mjs';
const day='2026-12-21';
test('only active actions with a valid earlier date are overdue in Chile',()=>{
 assert.equal(effectiveActionDay(new Date('2026-12-21T01:00:00Z')),'2026-12-20');
 for(const status of ['verified','completed','cancelled'])assert.equal(isActionOverdue({status,scheduled_completion_date:'2026-12-20'},day),false);
 assert.equal(isActionOverdue({status:'in_progress',scheduled_completion_date:'2026-12-21'},day),false);
 assert.equal(isActionOverdue({status:'planned',scheduled_completion_date:'2026-02-30'},day),false);
 assert.equal(isActionOverdue({status:'planned',scheduled_completion_date:'2026-12-20'},day),true);
});
test('a recorded close is not evidence and empty data has no rate',()=>{
 assert.equal(summarizeCorrectiveRows([],day).recordedClosureRate,null);
 assert.equal(summarizeCorrectiveRows([{status:'cancelled'}],day).recordedClosureRate,null);
 assert.deepEqual(summarizeCorrectiveRows([{status:'verified'},{status:'completed',actual_completion_date:'2026-12-19'}],day),{inProgress:0,closed:2,closedWithoutDate:1,overdue:0,recordedClosureRate:100});
});
test('filtered page never substitutes an organization-wide metric; truncated sources do not assert totals',()=>{
 const ui=readFileSync(new URL('../components/sostenibilidad/corrective-actions-page.tsx',import.meta.url),'utf8');
 const api=readFileSync(new URL('../app/api/sostenibilidad/corrective-actions/route.ts',import.meta.url),'utf8');
 assert.doesNotMatch(ui,/corrective-actions\/stats|statsData/);
 assert.match(ui,/actions\?\.complete===true/);
 assert.match(ui,/no equivale a respaldo verificado/);
 assert.match(api,/count !== data.length/);
 assert.match(api,/complete: count === rows.length/);
 assert.match(api,/status: 503/);
});
