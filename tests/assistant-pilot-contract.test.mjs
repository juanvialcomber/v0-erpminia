import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ASSISTANT_PILOT_PROMPTS,assistantPilotIntent,assistantPilotSources,constanciaSignal,renderPilotRead,verifiedAssistantPilotLink} from '../lib/intelligence/assistant-pilot-contract.mjs';
test('questions are explicit and module-specific; an unrelated folio 55 does not become RPR',()=>{
 assert.deepEqual(assistantPilotIntent('inventory',ASSISTANT_PILOT_PROMPTS.inventory),{kind:'com02'});
 assert.deepEqual(assistantPilotIntent('procurement',ASSISTANT_PILOT_PROMPTS.procurement),{kind:'com02'});
 assert.deepEqual(assistantPilotIntent('finance',ASSISTANT_PILOT_PROMPTS.finance),{kind:'rpr'});
 assert.equal(assistantPilotIntent('finance','¿Qué pasó con la factura 55?'),null);
 assert.equal(assistantPilotIntent('procurement',ASSISTANT_PILOT_PROMPTS.finance),null);
 assert.equal(assistantPilotIntent('finance',ASSISTANT_PILOT_PROMPTS.inventory),null);
});
test('Bodega requires one canonical folio; malformed and multiple folios do not choose the first',()=>{
 assert.deepEqual(assistantPilotIntent('inventory','Revisar vale VC-000042.'),{kind:'voucher',folio:'42'});
 assert.deepEqual(assistantPilotIntent('inventory','¿Cuál es el estado del vale 42?'),{kind:'voucher',folio:'42'});
 assert.deepEqual(assistantPilotIntent('inventory','Revisa VC-42 y VC-43'),{kind:'voucher',folio:null});
 assert.deepEqual(assistantPilotIntent('inventory','Revisa VC-42.5'),{kind:'voucher',folio:null});
 assert.equal(assistantPilotIntent('procurement','Revisar vale VC-12'),null);
});
test('only exact allowlisted paths become evidence links, with fixed labels',()=>{
 assert.equal(assistantPilotSources('rpr',true)[0].href,'/dashboard/finanzas/compras?facturaId=49312#consulta-laudus');
 assert.deepEqual(assistantPilotSources('rpr',false),[]);
 assert.deepEqual(verifiedAssistantPilotLink({source:'motil_exact_voucher',href:'/dashboard/bodega/vales?folio=42',label:'external text'}),
 {source:'motil_exact_voucher',href:'/dashboard/bodega/vales?folio=42',label:'Abrir el vale en Bodega'});
 for(const href of ['/dashboard/bodega/vales?folio=042','/dashboard/bodega/vales?folio=42&qr=other','//other.example','https://motil.app/dashboard/bodega/vales?folio=42']){
   assert.equal(verifiedAssistantPilotLink({source:'motil_exact_voucher',href}),null);
 }
});
test('available, absent and invalid constancias produce different guidance, not an approval',()=>{
 assert.equal(constanciaSignal({data:null,error:null}),'not_recorded');
 assert.equal(constanciaSignal({data:null,error:{code:'503'}}),'unavailable');
 assert.equal(constanciaSignal({data:{created_at:'invalid'}}),'unavailable');
 assert.equal(constanciaSignal({data:{created_at:'2026-12-18T18:00:00Z'}}),'recorded');
 assert.match(renderPilotRead('com02','recorded'),/Compras y Bodega contrastan/);
 assert.match(renderPilotRead('rpr','not_recorded'),/Puede existir evidencia fuera/);
 assert.match(renderPilotRead('rpr','recorded'),/no acreditan la conformidad/);
 assert.match(renderPilotRead('voucher','unavailable',{movement:null}),/no se pudo verificar/);
 assert.match(renderPilotRead('voucher','unavailable',{movement:0}),/No se encontró una salida vinculada/);
});
test('guided cases use explicit original questions, preserve the action gate and stay read-only',()=>{
 const persistent=readFileSync('lib/intelligence/persistent-operational-domain-assistant.ts','utf8');
 const runtime=readFileSync('lib/intelligence/operational-domain-assistant.ts','utf8');
 const reader=readFileSync('lib/intelligence/read-assistant-pilot.ts','utf8');
 assert.match(persistent,/exactPilotQuestion\?\?await rewriteFollowUp/);
 assert.match(persistent,/exactPilotQuestion\s*\?\s*\[\]\s*:\s*await loadSupportAdvisoryHandoffs/);
 assert.ok(runtime.indexOf('route.requiresExplicitAuthorization')<runtime.indexOf('const pilot=args.exactPilotQuestion'));
 assert.match(reader,/voucherContext\(request\)/);
 assert.match(reader,/\.eq\('requested_by',context.userId\)/);
 assert.match(reader,/\.eq\('warehouse.organization_id',org\)\.eq\('warehouse.code','002'\)/);
 assert.doesNotMatch(reader,/\.insert\(|\.update\(|\.delete\(|api\.openai\.com/);
});
