import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {openingWorkGroup, summarizeOpeningWork, filterOpeningWork} from '../lib/bodega/central-opening-worklist.mjs';
const row = (sku,family,count_state,description='Filtro motor') => ({sku,family,count_state,description});
const rows=[row('EPP01','epp','pending_count'),row('REP02','repuesto','approved_recorded'),row('FIL03','filtro','historical_count'),row('FIL04','filtro','recount_required'),row('SON05','sondaje','count_recorded'),row('REP06','repuesto','review_count')];
test('all count states are grouped without treating stale or ambiguous receipts as approvals',()=>{
 assert.deepEqual(summarizeOpeningWork(rows),{pending:1,review:4,approved:1});
 assert.equal(openingWorkGroup('unknown'),'review');
 assert.deepEqual(summarizeOpeningWork([]),{pending:0,review:0,approved:0});
});
test('state, family and text filters intersect and preserve exact records',()=>{
 assert.deepEqual(filterOpeningWork(rows,{family:'filtro',group:'review',query:'  FIL03 '}),[rows[2]]);
 assert.deepEqual(filterOpeningWork(rows,{group:'approved'}),[rows[1]]);
 assert.deepEqual(filterOpeningWork(rows,{family:'epp',group:'approved'}),[]);
 assert.equal(filterOpeningWork(rows,{query:'motor'}).length,6);
});
test('both operational landing views show the task before secondary content, without nested repetition',()=>{
 const landing=readFileSync('app/dashboard/bodega/page.tsx','utf8');
 const today=readFileSync('components/bodega/warehouse-workspace.tsx','utf8');
 const sources=readFileSync('components/bodega/central-stock-canonicalization-preview.tsx','utf8');
 assert.ok(landing.indexOf('<CentralOpeningPriority />')<landing.indexOf('Resumen para reunión'));
 assert.ok(today.indexOf('<CentralOpeningPriority />')<today.indexOf('<MotilCommitments'));
 assert.doesNotMatch(sources,/<CentralOpeningPriority/);
});
