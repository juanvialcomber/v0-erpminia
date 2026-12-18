import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {FINANCE_RADAR_PROMPT,buildFinanceReviewRadar,financeRadarHref,isFinanceRadarQuestion,renderFinanceReviewRadar,verifyFinanceRadarLink} from '../lib/intelligence/finance-review-radar.mjs';
const cutoff='2026-12-18';
const row=(id,due_date,amount='100.000001',currency='CLP',rest={})=>({
 purchase_invoice_external_id:id,doc_number:'F'+id,supplier_name:'Proveedor QA',due_date,outstanding_amount:amount,currency,payment_status:'partially_paid',...rest,
});
test('radar separates overdue, today, mutually exclusive windows and missing dates without mixing currency',()=>{
 const rows=[row('1','2026-12-17'),row('2',cutoff),row('3','2026-12-25'),row('4','2026-12-26'),row('5','2027-01-17'),row('6','2027-01-18'),
   row('7',null),row('8','2026-02-30'),row('9',cutoff,'12.345678','USD'),
   row('10',cutoff,'99999','CLP',{doc_number:'UAT-FOO'})];
 const a=buildFinanceReviewRadar(cutoff,rows,rows.length,'2026-12-18T15:00:00Z');
 assert.equal(a.state,'available');assert.equal(a.testExcluded,1);assert.equal(a.invalidDueCount,1);
 const [clp,usd]=a.currencies;
 assert.deepEqual(Object.values(clp.buckets).map(x=>x.count),[1,1,1,2,1,2]);
 assert.equal(clp.buckets.month.amount,'CLP 200,000002');assert.equal(usd.buckets.today.amount,'USD 12,345678');
 assert.deepEqual(a.review.map(x=>x.id),['2','1','3']);
 assert.match(renderFinanceReviewRadar(a),/No se suman monedas/);
 assert.match(renderFinanceReviewRadar(a),/no acredita que todas las partidas tengan el mismo corte/i);
});
test('first review is representative of different documentary signals and never an order of payment',()=>{
 const r=[row('4','2026-12-10','100'),row('5','2026-12-16','300'),row('6',cutoff,'1'),
   row('7',null,'999'),row('8','2026-12-19','50','EUR')];
 const a=buildFinanceReviewRadar(cutoff,r,r.length,null);
 assert.deepEqual(a.review.map(x=>x.id),['6','5','7']);
 const text=renderFinanceReviewRadar(a);
 assert.match(text,/No es un orden de pago/);
 assert.match(text,/fecha sin verificar/);
 assert.doesNotMatch(text,/ID Laudus 8/);
});
test('no partial sample, duplicates, unknown money, credit or bad cut produce a certified zero',()=>{
 const r=row('1',cutoff);
 for(const [day,rows,count] of [
   [cutoff,[r],2],[cutoff,[r,r],2],['bad',[],0],[cutoff,null,0],
   [cutoff,[{...r,outstanding_amount:null}],1],
   [cutoff,[{...r,payment_status:'credit_adjustment'}],1],
 ]) {
   const result=buildFinanceReviewRadar(day,rows,count,null);assert.equal(result.state,'unavailable');
   assert.match(renderFinanceReviewRadar(result),/No pude verificar todos/);
 }
 const empty=buildFinanceReviewRadar(cutoff,[],0,null);
 assert.equal(empty.state,'available');assert.match(renderFinanceReviewRadar(empty),/consulta completa no encontró/);
});
test('unknown currency is counted separately and never silently treated as CLP or zero',()=>{
 const a=buildFinanceReviewRadar(cutoff,[row('1',cutoff,'10'),row('2',cutoff,'999',null)],2,null);
 assert.equal(a.unknownCurrencyCount,1);
 assert.equal(a.currencies[0].buckets.today.amount,'CLP 10');
 const report=renderFinanceReviewRadar(a);
 assert.match(report,/Inconsistencias graves de Laudus/);
 assert.match(report,/1 factura con saldo abierto/);
 assert.match(report,/no se registra la factura por Compras/);
 assert.deepEqual(a.currencyCases,[{id:'2',folio:'F2'}]);
 assert.doesNotMatch(report,/999/);
 const blocked=buildFinanceReviewRadar(cutoff,[row('3',null,'500',null)],1,null);
 assert.match(renderFinanceReviewRadar(blocked),/Hay saldos abiertos, pero ninguno tiene moneda verificable/);
});
test('natural radar questions are accepted but single invoices stay in case-specific paths',()=>{
 assert.equal(isFinanceRadarQuestion(FINANCE_RADAR_PROMPT),true);
 assert.equal(isFinanceRadarQuestion('¿Qué facturas vencidas reviso hoy?'),true);
 assert.equal(isFinanceRadarQuestion('Radar de tesorería'),true);
 assert.equal(isFinanceRadarQuestion("¿Cuáles son las inconsistencias graves de Laudus?"),true);
 assert.equal(isFinanceRadarQuestion("Inconsistencias de inventario en MOTIL"),false);
 assert.equal(isFinanceRadarQuestion('Ver factura 55 de RPR y vencimientos hoy'),false);
 assert.equal(isFinanceRadarQuestion('Resumen de costos sin fecha'),false);
});
test('only exact positive Laudus invoice IDs produce navigation references',()=>{
 const href=financeRadarHref('49312');
 assert.equal(href,'/dashboard/finanzas/compras?facturaId=49312#consulta-laudus');
 assert.equal(verifyFinanceRadarLink({source:'motil_finance_radar_invoice',href}).label,'Abrir factura Laudus 49312');
 for(const url of [href+'&x=1','//x.example'+href,'https://motil.app'+href,href.replace('49312','049312')]) assert.equal(verifyFinanceRadarLink({source:'motil_finance_radar_invoice',href:url}),null);
});
test('reader verifies exact bounded pages and runtime keeps the mutation gate first',()=>{
 const reader=readFileSync('lib/intelligence/read-finance-review-radar.ts','utf8');
 const runtime=readFileSync('lib/intelligence/operational-domain-assistant.ts','utf8');
 assert.match(reader,/\.eq\('organization_id',org\)\.in\('payment_status',\['unpaid','partially_paid'\]\)\.gt\('outstanding_amount',0\)/);
 assert.match(reader,/result.count===expected&&result.data\?\.length===Math.min/);
 assert.doesNotMatch(reader,/\.(insert|update|delete|rpc)\(|api\.openai/);
 assert.ok(runtime.indexOf('route.requiresExplicitAuthorization')<runtime.indexOf("args.allowedDomains.includes('finance') && isFinanceRadarQuestion"));
});

test('grave section precedes normal review and samples no more than three exact, non-UAT IDs',()=>{
 const rows=[...['1','2','3','4'].map(id=>row(id,cutoff,'999','XXX')),row('5',cutoff,'41','CLP'),row('6',cutoff,'999',null,{doc_number:'UAT-6'})];
 const radar=buildFinanceReviewRadar(cutoff,rows,rows.length,null);
 assert.equal(radar.unknownCurrencyCount,4);
 assert.deepEqual(radar.currencyCases.map(x=>x.id),['1','2','3']);
 assert.deepEqual(radar.review.map(x=>x.id),['5']);
 const report=renderFinanceReviewRadar(radar);
 assert.match(report,/^Inconsistencias graves de Laudus/);
 assert.match(report,/documento original.*factura por factura/);
 assert.doesNotMatch(report,/999|ID Laudus 4|UAT-6/);
 assert.doesNotMatch(renderFinanceReviewRadar(buildFinanceReviewRadar(cutoff,[rows[4]],1,null)),/Inconsistencias graves/);
});

test('documented CLP stays distinguishable from ordinary source amounts and the queue link is exact',()=>{
 const radar=buildFinanceReviewRadar(cutoff,[row('1',cutoff,'100','CLP',{verifiedClp:true}),row('2',cutoff,'75','USD')],2,null,1);
 assert.match(renderFinanceReviewRadar(radar),/CLP confirmado con respaldo en MOTIL: 1/);
 assert.match(renderFinanceReviewRadar(radar),/CLP 100 \(moneda confirmada en MOTIL\)/);
 assert.match(renderFinanceReviewRadar(radar),/USD 75/);
 const src='motil_finance_currency_queue', href='/dashboard/finanzas/conciliacion#moneda-laudus';
 assert.equal(verifyFinanceRadarLink({source:src,href})?.href,href);
 assert.equal(verifyFinanceRadarLink({source:src,href:href+'-other'}),null);
});

test('severe currency cases open the specific correction queue, not a generic invoice or guessed folio',()=>{
 const source='motil_finance_currency_case';
 const href='/dashboard/finanzas/conciliacion?monedaFactura=123#moneda-laudus';
 assert.equal(verifyFinanceRadarLink({source,href})?.label,'Revisar moneda · ID 123');
 for(const invalid of [href.replace('123','0123'),href.replace('123','123&monedaFactura=124'),href.replace('monedaFactura','folio'),'https://example.com'+href]){
   assert.equal(verifyFinanceRadarLink({source,href:invalid}),null);
 }
});
