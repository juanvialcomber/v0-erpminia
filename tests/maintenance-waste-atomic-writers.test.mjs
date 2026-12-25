import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const route=src('app/api/maintenance/work-orders/[id]/waste/route.ts');
const sql=src('docs/production/sql/maintenance-waste-writers-v2.review.sql');
test('standalone waste generation and logistics use isolated RPCs and never split REST writes',()=>{
 const mutation=route.slice(route.indexOf('async function mutateWaste'));
 assert.ok(mutation.indexOf('atomicClosePreviewAllowed(process.env)')<mutation.indexOf('getOrganizationContext(request)'));
 assert.match(mutation,/motil_record_standalone_waste_v2/);assert.match(mutation,/motil_update_waste_logistics_v2/);
 assert.doesNotMatch(mutation,/\.from\(|\.insert\(|\.update\(|\.delete\(/);
 assert.match(mutation,/mode==='generate'&&!baseWrite&&await canSignTechnicianCloseHandoff/);
});
test('waste actor locks OT first, requires tenant, active profile, ED or assigned; handoff is add only',()=>{
 assert.match(sql,/WHERE organization_id=p_org AND id=p_ot FOR UPDATE/);
 assert.match(sql,/public\.current_application_user_id\(\)/);
 assert.match(sql,/p_mode='generate' AND r='tecnico' AND w.status='in_progress'/);
 assert.match(sql,/rm\.module_key='mant_operaciones' AND rm\.access_level='ED'/);
 assert.match(sql,/workshop_site=site/);
});
test('closed OT permits only logistics; generation facts and signature input stay immutable',()=>{
 const patch=sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.motil_update_waste_logistics_v2'));
 const update=patch.slice(patch.indexOf('UPDATE public.maintenance_waste_records SET'),patch.indexOf('INSERT INTO public.work_order_events'));
 assert.match(sql,/p_mode='logistics' AND \(assigned OR elevated\) AND w.status IN \('completed','closed'\)/);
 assert.doesNotMatch(update,/quantity\s*=|waste_code\s*=|canonical_asset_id\s*=|unit\s*=|generated_at\s*=/);
 assert.match(update,/storage_location=storage/);assert.match(patch,/CLOSE_WASTE_STATUS_REGRESSION/);
 assert.match(patch,/waste_logistics_updated/);
});
test('waste panel separates add from logistics and exact PATCH has narrow actor gate',()=>{
 const panel=src('components/maintenance/work-order-waste-panel.tsx');
 const org=src('lib/api/organization-context.ts');
 assert.match(panel,/const canAdd = !readOnly && data\?\.canAdd === true;/);
 assert.match(org,/method === 'PATCH' && .*waste\$\/\.test\(path\)/);
});
test('waste review SQL not exposed to direct authenticated client execution',()=>{
 assert.match(sql,/FROM PUBLIC,anon,authenticated,service_role;/);
 assert.match(sql,/TO service_role;/);
});

