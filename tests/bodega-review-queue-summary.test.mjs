import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {summarizeReviewQueue,reconciliationView} from '../lib/bodega/review-queue-summary.mjs';
const row=(id,kind,productId)=>({id:String(id),kind,productId});
test('exact open total is case count, not products or operational blockers',()=>{
 const rows=[...Array.from({length:8},(_,i)=>row(i,'inventory_mismatch',i<3?null:'p'+i)),...Array.from({length:3},(_,i)=>row(8+i,'negative_stock','n'+i))];
 assert.deepEqual(summarizeReviewQueue(11,rows),{pending:11,loaded:11,mismatches:8,negativeStock:3,missingIdentityVisible:3,externalSourceVisible:0});
 assert.deepEqual(reconciliationView({pending:11},false),{pending:11,status:'pending'});
 const ext={...row(99,'inventory_mismatch',null),entityType:'external_source'};assert.equal(summarizeReviewQueue(1,[ext]).missingIdentityVisible,0);assert.equal(summarizeReviewQueue(1,[ext]).externalSourceVisible,1);
});
test('bounded list cannot be mistaken for total, and incomplete evidence fails closed',()=>{
 const rows=Array.from({length:100},(_,i)=>row(i,'inventory_mismatch','p'+i));
 assert.equal(summarizeReviewQueue(130,rows).pending,130);
 assert.throws(()=>summarizeReviewQueue(130,rows.slice(0,99)));
 assert.throws(()=>summarizeReviewQueue(null,[]));
 assert.throws(()=>summarizeReviewQueue(2,[rows[0],rows[0]]));
 assert.deepEqual(reconciliationView({pending:0},false),{pending:0,status:'clear'});
 assert.equal(reconciliationView({pending:0},true).pending,null);
 assert.equal(reconciliationView(undefined,false).status,'unavailable');
});
test('same scoped data source feeds the summary and the worklist and failures never become zero',()=>{
 const route=readFileSync('app/api/integrations/laudus/inventory-reconciliation-review/route.ts','utf8');
 const ui=readFileSync('components/integrations/laudus-inventory-reconciliation-queue.tsx','utf8');
 const page=readFileSync('app/dashboard/bodega/page.tsx','utf8');
 assert.match(route,/select\('id,issue_key,entity_id,entity_type,issue_type,status,evidence_reference,created_at,updated_at', \{count:'exact'\}\)/);
 assert.match(route,/summary: summarizeReviewQueue\(count, rows\)/);
 assert.match(page,/useInventoryReviewQueue\(null,!negativeStockMode\)/);
 assert.match(ui,/useInventoryReviewQueue\(focus, !invalidFocus\)/);
 assert.match(page,/number\(queueState.pending\)\+' casos por conciliar'/);
 assert.match(page,/productos bloqueantes por regla operativa/);
 assert.doesNotMatch(page,/blockingReviews\)\+' casos por conciliar'/);
 assert.match(ui,/No hay un producto enlazado a este caso/);
 const get=route.slice(route.indexOf('export async function GET'),route.indexOf('export async function POST'));
 assert.doesNotMatch(get,/\.(insert|update|delete|upsert)\(/);
});
