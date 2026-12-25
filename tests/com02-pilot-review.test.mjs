import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {com02PilotReview} from '../lib/bodega/com02-pilot-review.mjs';

const line={id:'line',product_code:'ABC',product_name:'Filtro',unit:'Unidad',quantity_exact:'2.000000',delivered_exact:'1.000000',stockReconciled:true};
const row={folio:42,warehouse_id:'central',work_order_id:'ot',receiver_id:'r',status:'approved',reason:'Trabajo normal',warehouse_consumption_voucher_lines:[line]};
const payload={rows:[row],warehouses:[{id:'central',code:'002'}],workOrderEvidence:{id:'ot',number:'OT-42',state:'open'},users:[{id:'r',full_name:'Receptor'}]};
const review=(changes={})=>com02PilotReview({...payload,rows:[{...row,...changes}]},'42');

test('exact Central folio is a review, never proof of receipt or stock even when marked delivered',()=>{
  const result=review({status:'delivered'});
  assert.deepEqual(result,{state:'review',workOrder:{id:'ot',number:'OT-42',state:'open'},receiver:'Receptor',lines:[{
    id:'line',sku:'ABC',name:'Filtro',unit:'Unidad',requested:'2.000000',recorded:'1.000000',pending:false,movement:null,
  }]});
  assert.equal(review({warehouse_consumption_voucher_lines:[{...line,stockReconciliationPending:true}]}).lines[0].pending,true);
  assert.equal(review({warehouse_consumption_voucher_lines:[{...line,delivered_exact:null}]}).lines[0].recorded,null);
});
test('explicit training markers are excluded before displaying operational identities or quantities',()=>{
  assert.deepEqual(review({reason:'PRUEBA MOTIL: capacitación',status:'delivered'}),{state:'training'});
  assert.deepEqual(review({decision_reason:'Caso UAT de bodega'}),{state:'training'});
  assert.equal(review({reason:'evaluar material'}).state,'review');
});
test('absence, unauthorized Central scope and inconsistent responses do not become evidence',()=>{
  assert.equal(com02PilotReview({...payload,rows:[]},'42').state,'not_found');
  assert.equal(com02PilotReview({...payload,rows:[row,row]},'42').state,'unavailable');
  assert.equal(com02PilotReview(payload,'43').state,'unavailable');
  assert.equal(com02PilotReview({...payload,warehouses:[]},'42').state,'unavailable');
  assert.equal(review({warehouse_id:'different'}).state,'outside_central');
  assert.equal(review({status:'cancelled'}).state,'closed_without_acceptance');
  assert.equal(com02PilotReview({...payload,workOrderEvidence:undefined,users:[],rows:[row]},'42').workOrder.state,'unavailable');
});
test('general Bodega page mounts an opt-in exact read; focused material pages stay unchanged',()=>{
  const page=readFileSync('app/dashboard/bodega/conciliar/page.tsx','utf8');
  const ui=readFileSync('components/bodega/com02-pilot-review.tsx','utf8');
  assert.match(page,/!focus && !invalidFocus && <Com02PilotReview/);
  assert.match(ui,/folio \? .*\/api\/bodega\/vales\?folio=/);
  assert.match(ui,/El vale por sí solo no acredita recepción de OC ni movimiento de stock/);
  assert.doesNotMatch(ui,/method:\s*['"](?:POST|PUT|DELETE|PATCH)/);
});
