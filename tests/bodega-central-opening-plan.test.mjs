import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {centralOpeningPlan,isPositiveOpeningCandidate} from '../lib/bodega/central-opening-plan.mjs';
test('opening plan partitions known positive and zero references without counting physical stock',()=>{
 const s={existing_zero_rows_to_assign:8318,opening_rows_to_create:141};
 assert.deepEqual(centralOpeningPlan(s,5452,3007),{positiveCandidates:5452,zeroCandidates:3007});
 assert.throws(()=>centralOpeningPlan(s,5452,0),/Inconsistent/);
 assert.throws(()=>centralOpeningPlan(s,null,3007),/Incomplete/);
});
test('only exact positive supported candidate links to the official count',()=>{
 const row={canonicalization_state:'candidate_assign_zero_row',source_identity_count:1,source_position_count:1,source_quantity:4,has_negative_position:false,has_fractional_position:false,source_cutoff:'2026-12-25'};
 assert.equal(isPositiveOpeningCandidate(row),true);
 for(const v of [{source_quantity:0},{source_quantity:-1},{source_position_count:0},{source_identity_count:2},{has_fractional_position:true},{has_negative_position:true},{source_cutoff:null},{canonicalization_state:'review_stale_source'}])
  assert.equal(isPositiveOpeningCandidate({...row,...v}),false);
});
test('read-only central API offers exact positive/zero count and scoped search; UI routes to actual count',()=>{
 const api=readFileSync('app/api/bodega/central-canonicalization/route.ts','utf8');
 const ui=readFileSync('components/bodega/central-stock-canonicalization-preview.tsx','utf8');
 assert.match(api,/access.organizationId!==context.organizationId/);
 assert.match(api,/candidates\(\).gt\('source_quantity',0\),candidates\(\).eq\('source_quantity',0\)/);
 assert.match(api,/stockSearchPattern\(searchRaw\)/);
 assert.match(api,/rowsResult.count===null/);
 assert.doesNotMatch(api,/\.(insert|update|upsert|delete|rpc)\(/);
 assert.match(ui,/useState\('opening_positive'\)/);
 assert.match(ui,/isPositiveOpeningCandidate\(row\)\?<Link href=\{'\/dashboard\/bodega\/conteo-motil\?productId='/);
 assert.match(ui,/row.source_position_count>0\?fmt\(row.source_quantity\):'Sin posición'/);
});
