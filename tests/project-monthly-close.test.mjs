import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const sql=readFileSync('supabase/migrations/20261218121000_project_control_monthly_preliminary_close.sql','utf8');
const route=readFileSync('app/api/project-control/monthly-close/route.ts','utf8');
const ui=readFileSync('components/project-control/monthly-close-workspace.tsx','utf8');
const proxy=readFileSync('proxy.ts','utf8');
test('the user explicitly blocked formal accounting closure at every boundary',()=>{
  assert.match(sql,/project_control_monthly_official_block check\(project_id is null or status<>'closed'\)/);
  assert.doesNotMatch(sql,/set status='closed'/);
  assert.match(sql,/'official_close_enabled',false/);
  assert.match(route,/\['start','finance','progress','submit','review'\]\.includes\(b.action\)/);
  assert.match(ui,/Cierre oficial bloqueado/);
  assert.doesNotMatch(ui,/mutate\('close'/);
});
test('tenant and cargo scope, source bytes and frozen review fingerprint are mandatory',()=>{
  assert.match(route,/getOrganizationContext\(request\)/);
  assert.match(route,/\.eq\('organization_id',context.organizationId\)/);
  assert.match(route,/\.download\(data.storage_path\)/);
  assert.match(route,/sha===data.sha256/);
  assert.match(sql,/p.status='active'/);
  assert.match(sql,/m.access_level in \('ED','LEC'\)/);
  assert.match(sql,/pg_advisory_xact_lock/);
  assert.match(sql,/c\.snapshot_digest is distinct from p_payload->>'snapshot_digest'/);
  assert.match(sql,/coalesce\(chosen.snapshot,public.project_control_monthly_snapshot_v1/);
  assert.match(proxy,/path === '\/api\/project-control\/monthly-close'\) return readOnly \|\| method === 'POST'/);
});
test('budget validity, exact numeric comparisons and evidence gaps are explicit, not inferred from cost centers',()=>{
  assert.match(sql,/b\.approval_decision_date<t\.next_period/);
  assert.match(sql,/a\.project_id=p_project/);
  assert.match(sql,/count\(distinct e.event_id\)/);
  assert.match(sql,/f->'no_overlap_confirmed' is distinct from 'true'::jsonb/);
  assert.match(sql,/s\.annual_clp::numeric-\(s.fin->>'actual_ytd_clp'\)::numeric/);
  assert.match(sql,/annual_allocated_clp' is null/);
  assert.match(ui,/nunca se suman automáticamente al costo del proyecto/);
  assert.match(ui,/no una curva mensual/);
  assert.match(ui,/Sin respaldo/);
});
