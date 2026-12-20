import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {handoffConstanciaInput} from '../lib/gerencia/os-handoff-constancia.mjs';
const requestId='b139559b-5125-4cb6-9622-e916d2dce68e';
test('explicit agreement and a valid replay key are required; case references never mix',()=>{
  const com={caseKey:'com02',requestId,confirmed:true,folio:' VC-000042 '};
  const service={caseKey:'servicio',requestId,confirmed:true,reference:' ACTA N° 12 '};
  assert.deepEqual(handoffConstanciaInput(com),{caseKey:'com02',requestId,folio:'42',reference:null});
  assert.deepEqual(handoffConstanciaInput(service),{caseKey:'servicio',requestId,folio:null,reference:'ACTA N° 12'});
  for(const candidate of [{...com,confirmed:'true'},{...com,folio:'00'},{...com,requestId:'wrong'},{...com,reference:'X-1'},{...service,folio:'42'},
    {...service,reference:'https://example.test'}, {...service,reference:'ACTA\nQA'}, {...service,reference:'X'.repeat(181)}, {...service,caseKey:'other'}]) {
    assert.equal(handoffConstanciaInput(candidate),null);
  }
});
test('the browser cannot supply actor or organization to the write and shows reference text only to the source recorder',()=>{
  const route=readFileSync('app/api/gerencia/traspasos/constancias/route.ts','utf8');
  assert.match(route,/p_org:context.organizationId,p_actor:context.userId/);
  assert.match(route,/fields=canWrite\?'created_at,reference_label':'created_at'/);
  assert.match(route,/p_confirmed:true/);
  assert.match(route,/storageMissing\(data\.error\?\.code\).*available:false,canRecord:false/);
  assert.doesNotMatch(route,/body\.(organizationId|actorId)|select\('.*reference_label/);
});
test('migration is additive and the service-only function rechecks scoped prerequisites',()=>{
  const sql=readFileSync('supabase/migrations/20261218182103_motil_os_handoff_constancias.sql','utf8');
  assert.match(sql,/alter table public\.os_handoff_constancias_v1 enable row level security/);
  assert.match(sql,/revoke all on function[\s\S]*grant execute[\s\S]*to service_role/);
  assert.match(sql,/security invoker set search_path=''/);
  assert.match(sql,/a\.expires_at>now\(\) and \(a\.can_approve or a\.can_deliver\)/);
  assert.match(sql,/w\.organization_id=p_org/);
  assert.match(sql,/v\.decision_reason.+PRUEBA/);
  assert.match(sql,/t\.resolution_status='exact_purchase_order'/);
  assert.match(sql,/on conflict \(organization_id,actor_profile_id,request_id\) do nothing/);
  assert.doesNotMatch(sql,/update public\.|delete from public\./i);
});
