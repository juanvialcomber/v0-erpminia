import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {workOrderVoucherDecision} from '../lib/bodega/work-order-voucher-decision.mjs';

const now=Date.parse('2026-12-18T16:00:00Z');
const req={status:'pending',work_order_id:'ot',canonical_product_id:'part',requested:'5.000001'};
const order={id:'ot',created_by:'creator',status:'open'};
const product={id:'part',unit:'u',is_active:true,validation_status:'valid'};
const selection={canonical_product_id:'part',count_id:'count',verified:true};
const stock={count_id:'count',unit:'u',onHand:'4.000001',reserved:'2',available:'2.000001'};
const one=(status='delivered',expires_at='2026-12-19T16:00:00Z')=>({id:'v',folio:'18',work_order_id:'ot',expires_at,status,
  lines:[{id:'line',canonical_product_id:'part',unit:'u',requested:'5.000001',delivered:'3'}]});
const movement={stock_movement_id:'move',reference_id:'v',unit:'u',quantity:'3'};
const go=(patch={})=>workOrderVoucherDecision({requirement:req,order,product,selection,stock,vouchers:[],movements:[],pending:[],deliveryEnabled:true,now,...patch});

test('verified Central availability uses exact decimals and excludes reserved units',()=>{
  const raw=go();
  assert.equal(raw.key,'partial');
  assert.equal(raw.values.available,'2.000001');
  assert.equal(raw.values.reserved,'2');
  assert.equal(raw.values.remaining,'5.000001');
  const partial=go({vouchers:[one()],movements:[movement]});
  assert.equal(partial.key,'available');
  assert.equal(partial.values.posted,'3');
  assert.equal(partial.values.remaining,'2.000001');
  assert.equal(go({vouchers:[one('approved')],movements:[movement]}).key,'existing');
  assert.equal(go({vouchers:[one('approved','2026-12-17T15:00:00Z')],movements:[movement]}).key,'available');
  const empty=go({stock:{...stock,onHand:'2',available:'0'}});
  assert.equal(empty.key,'shortage');
  assert.equal(empty.values.available,'0');
});

test('unreconciled handover and unknown stock never produce a new withdrawal suggestion',()=>{
  const queued={id:'q',voucher_id:'v',voucher_line_id:'line',quantity:'3',unit:'u'};
  const partial=go({vouchers:[one()],pending:[queued]});
  assert.equal(partial.key,'reconcile');
  assert.equal(partial.values.handed,'3');
  assert.equal(partial.values.posted,'0');
  assert.equal(partial.values.pendingReconciliation,'3');
  assert.equal(partial.values.remaining,null);
  assert.equal(partial.values.available,null);
  for(const patch of [{selection:null},{selection:{...selection,canonical_product_id:'other'}}]){
    const out=go(patch);assert.equal(out.key,'opening');assert.equal(out.values.available,null);
  }
  assert.equal(go({stock:{...stock,count_id:'old'}}).key,'unverified');
  assert.equal(go({stock:{...stock,available:'4.000001'}}).key,'unverified');
  assert.equal(go({stock:{...stock,reserved:'5'}}).key,'unverified');
  assert.equal(go({deliveryEnabled:false}).key,'disabled');
  assert.equal(go({order:{...order,status:'completed'}}).key,'inactive');
  assert.equal(go({requirement:{...req,status:'fulfilled'}}).key,'closed_requirement');
});

test('a different order, different unit, mismatched line or duplicate ledger movement is never counted',()=>{
  const v=one();
  assert.equal(go({vouchers:[{...v,work_order_id:'other'}]}).key,'unverified');
  assert.equal(go({vouchers:[v],movements:[movement,movement]}).key,'unverified');
  assert.equal(go({vouchers:[v],movements:[{...movement,unit:'kg'}]}).key,'unverified');
  assert.equal(go({vouchers:[v],movements:[{...movement,reference_id:'other'}]}).key,'unverified');
  assert.equal(go({vouchers:[v],pending:[{id:'q',voucher_id:'v',voucher_line_id:'other-line',unit:'u',quantity:'3'}]}).key,'unverified');
  const covered=go({requirement:{...req,requested:'3'},vouchers:[v],movements:[movement]});
  assert.equal(covered.key,'covered');
  assert.equal(covered.values.remaining,'0');
});

test('API requires both Bodega and voucher review permission and stays within Central and the exact OT',()=>{
  const source=readFileSync('app/api/bodega/maintenance-supply/voucher-decision/route.ts','utf8');
  assert.match(source,/MODULE_KEYS\.BODEGA_INVENTARIO/);
  assert.match(source,/!voucherAccess.can_approve&&!voucherAccess.can_deliver/);
  assert.match(source,/\.eq\('code','002'\)/);
  assert.match(source,/\.eq\('organization_id',org\)\.eq\('warehouse_id',wh\)\.eq\('work_order_id',ot\)/);
  assert.match(source,/\.eq\('posting_state','posted'\)\.eq\('movement_kind','delivery'\)/);
  assert.match(source,/reqPeers.count>1/);
  assert.doesNotMatch(source,/\.(insert|update|delete|rpc)\(|function POST|qr_reference|\.from\('laudus/i);
  const card=readFileSync('components/bodega/work-order-voucher-decision-panel.tsx','utf8');
  assert.match(card,/open&&session\?/);
  assert.match(card,/No modifica existencias, no abre compras/);
});

test('partial delivery keeps the exact folio, posted amount, queue and untracked remainder separate',()=>{
  const delivered=one('approved');
  const other={...one(),id:'v2',folio:'19',lines:[{...one().lines[0],id:'line2',delivered:'0.000001'}]};
  const r=go({vouchers:[delivered,other],movements:[{...movement,quantity:'1.5'}],
    pending:[{id:'q',voucher_id:'v',voucher_line_id:'line',unit:'u',quantity:'1.499999'}]});
  assert.equal(r.key,'reconcile');
  assert.deepEqual(r.values.deliveryFolios,[
    {folio:'18',handed:'3',posted:'1.5',pending:'1.499999',untracked:'0.000001'},
    {folio:'19',handed:'0.000001',posted:'0',pending:'0',untracked:'0.000001'}
  ]);
  assert.equal(r.values.available,null);
  assert.equal(r.values.remaining,null);
});
test('folio detail cannot link a delivery to an ambiguous or unidentifiable voucher',()=>{
  assert.equal(go({vouchers:[one(),{...one(),id:'other'}]}).key,'unverified');
  assert.equal(go({vouchers:[{...one(),folio:'unknown'}]}).key,'unverified');
  assert.deepEqual(go().values.deliveryFolios,[]);
});
