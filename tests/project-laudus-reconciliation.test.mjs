import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const sql=read('supabase/migrations/20261218133000_project_control_laudus_reconciliation.sql');
const api=read('app/api/project-control/reconciliation/route.ts');
const ui=read('app/dashboard/finanzas/conciliacion-proyectos/page.tsx');

test('diagnostics cannot confirm project assignments or modify source or closure tables',()=>{
  assert.match(sql,/decision in \('observed','returned'\)/);
  assert.match(sql,/'assignment_enabled',false/);
  assert.match(sql,/'official_close_enabled',false/);
  assert.doesNotMatch(sql,/\b(?:insert into|update|delete from)\s+(?:integration|canonical)\./i);
  assert.match(api,/Object\.hasOwn\(b,'project_id'\)/);
  assert.match(ui,/sin imputación definitiva/i);
});
test('matching uses native trace item, source, product, quantities and detects inconsistent journals',()=>{
  for(const constraint of ["ol.line_external_key=t.origin_id::text","ol.source_id=i.source_id","l.product_external_id=ol.product_external_id","l.quantity<=ol.quantity","t.n<>t.distinct_origins","claims.quantity>ol.quantity","trace_over_quantity","j.debit is distinct from j.credit","b.external_count<>1","jsonb_agg(x.line order by x.ordinality)"])assert.ok(sql.includes(constraint),constraint);
});
test('scope, permissions and revisions are enforced at database and API',()=>{
  assert.match(sql,/project_control_budget_access_v1\(p_org,p_actor,true\)/);
  assert.match(sql,/old\.id is distinct from/);
  assert.match(sql,/md5\(fact::text\) is distinct from/);
  assert.match(sql,/revoke all on public.project_control_reconciliation_reviews from public,anon,authenticated,service_role/);
  assert.match(read('proxy.ts'),/path === '\/api\/project-control\/reconciliation'\) return readOnly \|\| method === 'POST'/);
  assert.match(api,/createHash\('sha256'\)/);
});
