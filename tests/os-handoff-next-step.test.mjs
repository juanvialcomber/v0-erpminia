import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {HANDOFF_PILOT_ORG,projectHandoffPilots} from '../lib/gerencia/os-handoff-pilots.mjs';
import {handoffNextStep,handoffBrief} from '../lib/gerencia/os-handoff-view.mjs';
const [com,service]=projectHandoffPilots({organizationId:HANDOFF_PILOT_ORG,admin:true,matrix:{},cargo:null});
const saved={available:true,record:{recordedAt:'2026-12-18T18:01:00Z',reference:'REFERENCIA PRIVADA QA'}};
test('a recorded timestamp moves the next step to the receiving team without approval',()=>{
  const comNext=handoffNextStep(com,{data:saved}), legalNext=handoffNextStep(service,{data:saved});
  assert.equal(comNext.owner,'Compras y Bodega');
  assert.match(comNext.action,/Mantenimiento verifica la asignación/);
  assert.equal(legalNext.owner,'Legal');
  assert.match(legalNext.action,/Finanzas revisa la factura y el pago por separado/);
  const timestampOnly=handoffNextStep(service,{data:{available:true,record:{recordedAt:saved.record.recordedAt}}});
  assert.deepEqual(timestampOnly,legalNext);
  assert.equal(legalNext.status,'Referencia registrada · respaldo por revisar');
  assert.doesNotMatch(JSON.stringify(legalNext),/REFERENCIA PRIVADA|aprobado|confirmado/);
});
test('empty verified history keeps initial role; no response or stale error cannot advance a case',()=>{
  assert.equal(handoffNextStep(com,{data:{available:true,record:null}}).owner,'Esteban y responsable de la OT');
  assert.equal(handoffNextStep(service,{data:{available:true,record:null}}).status,'Conformidad por verificar');
  for(const state of [{}, {error:new Error('503'),data:saved},{data:{...saved,available:false}},
    {data:{available:true,record:{recordedAt:'???'}}},{data:{available:true}},{isValidating:true}]){
    const next=handoffNextStep(service,state);
    assert.equal(next.label,'Paso inicial previsto');
    assert.equal(next.owner,'Ingeniería y área solicitante');
    assert.doesNotMatch(next.status,/Referencia registrada/);
  }
});
test('the copyable summary uses the same current action without serializing the record',()=>{
  const summary=handoffBrief(service,handoffNextStep(service,{data:saved}));
  assert.match(summary,/Siguiente responsable: Legal/);
  assert.match(summary,/Referencia registrada · respaldo por revisar/);
  assert.match(summary,/No acredita aceptación/);
  assert.doesNotMatch(summary,/REFERENCIA PRIVADA|2026-12-18|49312/);
});
test('the header and form reuse one hook and refetch after the existing write',()=>{
  const form=readFileSync('components/operations/os-handoff-constancia.tsx','utf8');
  const page=readFileSync('components/operations/os-handoff-workspace.tsx','utf8');
  assert.match(page,/const constancia=useOsHandoffConstancia\(model.key,scope\)/);
  assert.match(page,/<OsHandoffConstancia caseKey=\{model.key\} result=\{constancia\}/);
  assert.match(form,/void mutate\(\)/);
});
