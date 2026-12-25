import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
const base=new URL('.',import.meta.url);
const sql=fs.readFileSync(new URL('../docs/production/sql/maintenance-material-writers-v2.review.sql',base),'utf8');
const manifest=JSON.parse(fs.readFileSync(new URL('../scripts/fixtures/maintenance-material-writers-preimage.review.json',base),'utf8'));
const sections=sql.match(/CREATE OR REPLACE FUNCTION[\s\S]*?\$function\$;/g)??[];
const get=(name,needle='')=>sections.find(x=>x.startsWith('CREATE OR REPLACE FUNCTION public.'+name+'(')&&x.split('\n')[0].includes(needle));
const idx=(s,q)=>{const i=s.indexOf(q);assert.ok(i>=0,q);return i};
const ordered=(s,...needles)=>{let offset=0;for(const needle of needles){const i=s.indexOf(needle,offset);assert.ok(i>=0,needle);offset=i+needle.length}};
test('exact nine proposed replacements preserve signatures/defaults, security and search_path',()=>{
 assert.equal(sections.length,9);assert.equal(manifest.length,9);
 for(let i=0;i<manifest.length;i++){
  const x=manifest[i];const before=x.definition.split('AS $function$')[0];
  assert.equal(sections[i].split('AS $function$')[0],before,x.name);
  assert.equal(createHash('md5').update(x.definition).digest('hex'),x.checksum);
 }
 assert.ok(!sql.includes('CREATE OR REPLACE FUNCTION public.receive_purchase_order'));
 assert.doesNotMatch(sql,/\b(?:grant|revoke|alter table|drop table|truncate|delete from)\b/i);
});
test('all part installers/returns lock the tenant OT first, with unchanged parent binding',()=>{
 for(const name of ['install_work_order_part','return_work_order_part']){
  const s=get(name,'p_work_order_part_id');
  ordered(s,'select wp.work_order_id into v_parent_id','perform 1 from public.maintenance_work_orders w','for update;','select * into v_part','work_order_id = v_parent_id','for update;');
  assert.match(s,/w.id = v_parent_id and w.organization_id = p_organization_id/);
  assert.doesNotMatch(s,/status not in \('completed','cancelled','closed'\)/);
  assert.match(s,/p_quantity is null or p_quantity <= 0/);
 }
 const s=get('return_work_order_part','p_part_record_id');
 ordered(s,'perform 1 from public.maintenance_work_orders w','select * into v_part','work_order_id = p_work_order_id','select * into v_stock');
 assert.match(s,/w.id = p_work_order_id and w.organization_id = p_organization_id/);
});
test('fresh issue/reserve reject terminal OT under lock; no in_progress-only regression',()=>{
 for(const n of ['issue_work_order_part','issue_available_materials_to_work_order_v2','reserve_available_materials_to_work_order_v1']){
  const s=get(n);ordered(s,'from public.maintenance_work_orders','for update;',".status in ('completed','cancelled','closed')".replace('.status',n==='issue_work_order_part'?'v_status':'v_wo.status'));
  assert.doesNotMatch(s,/status\s*=\s*'in_progress'/i);
 }
});
test('current coverage can refresh after close without making new reservations; releasing is parent-first',()=>{
 const s=get('refresh_work_order_supply_need');
 ordered(s,'from public.maintenance_work_orders','for update;',"if v_wo.status not in ('completed','cancelled','closed')",'perform public.reserve_available_materials_to_work_order_v1','end if;\n\n  update public.work_order_material_requirements');
 const r=get('release_work_order_material_reservations_v1');ordered(r,'perform 1 from public.maintenance_work_orders w','for update;','for v_part in','update public.warehouse_stock');
});
test('voucher create replay is earlier than new OT gate, operations lock OT before voucher and delivered-state checks',()=>{
 const s=get('warehouse_voucher_command_v1');
 ordered(s,'if found then\n   if v.request_payload','return to_jsonb(v);','perform 1 from public.maintenance_work_orders','insert into public.warehouse_consumption_vouchers');
 ordered(s,'select work_order_id into v_parent_id','where organization_id=p_org and id=v_parent_id','select * into v from public.warehouse_consumption_vouchers\n','and work_order_id=v_parent_id','select * into previous');
 assert.match(s,/if p_action='cancel' then/);
 assert.match(s,/if not cfg.deliveries_enabled/);
 assert.match(s,/status not in \('completed','cancelled','closed'\)/);
});
