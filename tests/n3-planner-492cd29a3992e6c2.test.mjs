import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const sha=s=>createHash('sha256').update(s).digest('hex');
const root=process.env.N3_PLANNER_BASELINE==='1'?new URL('file:///tmp/n3-preflight/base/'):new URL('../',import.meta.url);
const [api,ui]=["app/api/finance/payables/invoice-dossier/route.ts","components/dashboard/native-invoice-dossier-page.tsx"].map(path=>readFileSync(new URL(path,root),'utf8'));
const project=function selectReconciledMovements(payments,payable,invoiceId) {
  if(!payable)return [];
  if(payable.invoice_id!==invoiceId)throw Error('Invoice evidence unavailable');
  const seen=new Set();
  const rows=[];
  for(const payment of payments){
    if(payment.reconciled_at===null)continue;
    const at=payment.reconciled_at;
    if(payment.payable_id!==payable.id||typeof payment.id!=='string'||!(/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(payment.id))||seen.has(payment.id)||
      payment.currency!=='CLP'||payable.currency!=='CLP'||
      typeof payment.amount_exact!=='string'||!/^\d{1,18}(?:\.0{1,2})?$/.test(payment.amount_exact)||
      typeof at!=='string'||!/^\d{4}-\d{2}-\d{2}T/.test(at)||!Number.isFinite(Date.parse(at)))
      throw Error('Reconciliation evidence unavailable');
    seen.add(payment.id);
    rows.push({id:payment.id,reconciledAt:new Date(at).toISOString(),amountClp:BigInt(payment.amount_exact.split('.')[0]).toString()});
  }
  return rows.sort((a,b)=>b.reconciledAt.localeCompare(a.reconciledAt)||a.id.localeCompare(b.id));
};
test('invoice API has the exact reviewed read projection; POST is unchanged',()=>{assert.equal(sha(api),"7c070fc0d585bb0d74033e7e28496744ff0adfe8c6c7be0d2a617b63d565a10a");assert.ok(api.includes("function selectReconciledMovements(payments: DossierPayment[], payable: DossierPayable|null, invoiceId: string) {\n  if(!payable)return [];\n  if(payable.invoice_id!==invoiceId)throw Error('Invoice evidence unavailable');\n  const seen=new Set();\n  const rows=[];\n  for(const payment of payments){\n    if(payment.reconciled_at===null)continue;\n    const at=payment.reconciled_at;\n    if(payment.payable_id!==payable.id||typeof payment.id!=='string'||!(/^[\\da-f]{8}-[\\da-f]{4}-[\\da-f]{4}-[\\da-f]{4}-[\\da-f]{12}$/i.test(payment.id))||seen.has(payment.id)||\n      payment.currency!=='CLP'||payable.currency!=='CLP'||\n      typeof payment.amount_exact!=='string'||!/^\\d{1,18}(?:\\.0{1,2})?$/.test(payment.amount_exact)||\n      typeof at!=='string'||!/^\\d{4}-\\d{2}-\\d{2}T/.test(at)||!Number.isFinite(Date.parse(at)))\n      throw Error('Reconciliation evidence unavailable');\n    seen.add(payment.id);\n    rows.push({id:payment.id,reconciledAt:new Date(at).toISOString(),amountClp:BigInt(payment.amount_exact.split('.')[0]).toString()});\n  }\n  return rows.sort((a,b)=>b.reconciledAt.localeCompare(a.reconciledAt)||a.id.localeCompare(b.id));\n}\n"));assert.equal(sha(api.slice(api.indexOf("export async function POST("))),"017587c1d81c527d69f839a083c282f0319f9ecc6035b4fa67d781a2dd8c2d0e");});
test('exact invoice screen uses the reviewed GET and keeps the write action unchanged',()=>{
  assert.ok(ui.includes("access.ready&&access.canView('fin_finanzas')&&access.organizationId&&access.userId?[access.organizationId,access.userId]"));
  assert.ok(ui.includes("'/api/finance/payables/invoice-dossier?invoiceId='+encodeURIComponent(invoiceId),...session"));
  assert.ok(ui.includes("fetch(url,{credentials:'include',cache:'no-store'})"));
  assert.ok(ui.includes("const exact=!error&&data?.operational?.invoiceId===invoiceId.toLowerCase()?data:null;"));
  assert.ok(ui.includes('{exact.canReconcile&&access.canEdit(\'fin_finanzas\')&&<InvoiceReconciliationAction key={invoiceId} invoiceId={invoiceId} payments={exact.pendingReconciliation??[]} onSaved={()=>void mutate()}/>}'));
  assert.ok(ui.includes('Movimientos conciliados'));
  assert.ok(ui.includes('exact.reconciledMovements.map(row=>'));
  assert.ok(ui.includes('reconciliationAmount.format(BigInt(row.amountClp))'));
});
test('only reconciled movements on the bill, with exact CLP and no bank reference',()=>{const p={id:'payable',invoice_id:'invoice',currency:'CLP'},v={id:'11111111-1111-4111-8111-111111111111',payable_id:p.id,currency:'CLP',amount_exact:'9007199254740993.00',reconciled_at:'2026-12-19T12:30:00-03:00',payment_reference:'private',reconciliation_reference:'private'};assert.deepEqual(project([{...v,reconciled_at:null},v],p,'invoice'),[{id:v.id,reconciledAt:'2026-12-19T15:30:00.000Z',amountClp:'9007199254740993'}]);assert.throws(()=>project([{...v,payable_id:'other'}],p,'invoice'));assert.throws(()=>project([v,v],p,'invoice'));});
