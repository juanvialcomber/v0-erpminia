import {isInvoiceCurrency} from '../procurement/invoice-currency.mjs';
import {isCalendarDate} from '../production/stock-reconciliation.mjs';
import {buildMotilPaymentHandoff} from './motil-payment-handoff.mjs';

export const invoiceDossierHref=id=>'/dashboard/finanzas/pagos/factura/'+encodeURIComponent(id);
const uat=value=>typeof value==='string'&&/^UAT-/i.test(value.trim());
const evidenceText=value=>typeof value==='string'&&value.trim().length>0&&value.length<=240&&!/[\p{Cc}\p{Cf}]/u.test(value)&&!uat(value);
const asCount=value=> (typeof value==='number'||typeof value==='string'&&/^\d+$/.test(value))&&Number.isSafeInteger(Number(value))&&Number(value)>=0?Number(value):null;

export function invoiceOperationalDecision(invoice,match,exceptions,servicePilot,hasReplacement=false) {
  if(!invoice?.id||!invoice.order_id||uat(invoice.invoice_number))return null;
  const exact=match?.invoice_id===invoice.id&&match.order_id===invoice.order_id?match:null;
  const open=exceptions.filter(e=>e.invoice_id===invoice.id&&e.status==='open');
  const lines=asCount(exact?.line_count);
  const matched=asCount(exact?.matched_line_count);
  const pending=asCount(exact?.pending_receipt_line_count);
  const verified=lines!==null&&matched!==null&&pending!==null&&matched<=lines&&pending<=lines;
  const states={
    closed:['Sin acción sobre esta factura','Compras','La factura está anulada o fue reemplazada. No se propone una nueva aprobación.'],
    service:['Revisar conformidad del servicio','Área receptora','La evidencia es el acta de conformidad. No se sustituye por una recepción física.'],
    treasury:['Aprobación de Compras registrada','Tesorería','La aprobación documental no acredita por sí sola un pago.'],
  };
  let key,row;
  if(['void','cancelled','canceled'].includes(invoice.status)||invoice.status==='rejected'&&hasReplacement)key='closed';
  else if(servicePilot)key='service';
  else if(invoice.status==='approved')key='treasury';
  else {
    row=buildMotilPaymentHandoff([{...invoice,replaces_invoice_id:null}],verified?[exact]:[],open)[0];
    key=row?.stage??'unverified';
  }
  const [label,owner,detail]=states[key]??[row?.label??'Verificar respaldo',row?.owner??'Compras',row?.detail??'No se pudo comprobar el expediente.'];
  const approval=['matched','accepted_exception'].includes(invoice.approval_basis)&&
    typeof invoice.approved_for_payment_at==='string'&&Number.isFinite(Date.parse(invoice.approved_for_payment_at))&&
    Boolean(invoice.approved_for_payment_by);
  return {invoiceId:invoice.id,invoiceNumber:invoice.invoice_number,orderId:invoice.order_id,orderNumber:exact?.order_number??null,
    decision:{key,label,owner,detail},evidence:{lines:verified?lines:null,matched:verified?matched:null,pending:verified?pending:null,
      openExceptions:open.length,approval:approval?invoice.approval_basis:null},invoiceCurrency:isInvoiceCurrency(invoice.currency)?invoice.currency:null};
}

function preciseMinor(value){
  if(typeof value!=='string'||!/^\d{1,18}(\.\d{1,2})?$/.test(value))return null;
  const [integer,fraction='']=value.split('.');
  return BigInt(integer)*100n+BigInt(fraction.padEnd(2,'0')||'0');
}
const clpString=value=>value%100n===0n?String(value/100n):null;

export function invoiceTreasuryDecision(operational,payable,payments,requests,signatures,today) {
  const state=(key,label,detail,amounts=null)=>({key,label,owner:'Tesorería',detail,amounts});
  if(operational.decision.key!=='treasury')return state('not_applicable','No habilitada para Tesorería','Primero corresponde resolver el expediente operativo.');
  if(!payable||payable.invoice_id!==operational.invoiceId||!operational.evidence.approval||payable.status==='cancelled')
    return state('unverified','Verificar obligación aprobada','El respaldo de la aprobación o la cuenta por pagar exacta no es verificable.');
  if(!operational.invoiceCurrency||!isInvoiceCurrency(payable.currency)||payable.currency!==operational.invoiceCurrency)
    return state('unverified','Moneda sin verificar','Comprueba que factura, obligación y pagos usen la misma moneda. No se muestran montos.');
  const approved=preciseMinor(payable.approved_exact), reportedPaid=preciseMinor(payable.paid_exact), outstanding=preciseMinor(payable.outstanding_exact);
  const seen=new Set(), references=new Set();
  let paid=0n, proof=true, reconciled=true;
  for(const row of payments){
    if(row.payable_id!==payable.id||!row.id||seen.has(row.id)||row.currency!==payable.currency||uat(row.payment_reference)) {
      return state('unverified','Verificar registros de pago','Hay registros de pago cuyo vínculo o moneda no pudo comprobarse.');
    }
    seen.add(row.id);
    const part=preciseMinor(row.amount_exact);
    if(part===null||part<=0n)return state('unverified','Verificar registros de pago','No se pudo comprobar el importe de una parte registrada.');
    paid+=part;
    const reference=evidenceText(row.payment_reference)?row.payment_reference.trim().toUpperCase():null;
    proof&&=Boolean(reference&&!references.has(reference)&&isCalendarDate(row.payment_date)&&row.payment_date<=today);
    if(reference)references.add(reference);
    reconciled&&=evidenceText(row.reconciliation_reference)&&typeof row.reconciled_at==='string'&&Number.isFinite(Date.parse(row.reconciled_at));
  }
  if(approved===null||approved<=0n||paid!==reportedPaid||outstanding===null||paid>approved||approved-paid!==outstanding)
    return state('unverified','Verificar saldo y respaldo','El saldo de la obligación no concuerda con los registros exactos.');
  const amounts=(payable.currency==='CLP'&&[approved,paid,outstanding].every(v=>clpString(v)!==null))
    ?{approved:clpString(approved),paid:clpString(paid),outstanding:clpString(outstanding)}:null;
  if(paid>0n&&!proof)
    return state('unverified','Pago con respaldo por verificar','Hay registros con referencia ausente o repetida, o fecha no verificable. No se presentan como pago comprobado.');
  if(outstanding===0n)
    return state(reconciled?'reconciled':'paid_recorded',reconciled?'Pago registrado y conciliado':'Pago registrado con referencia',
      reconciled?'Las referencias de registro y conciliación están presentes.':'El saldo está cubierto por registros fechados con referencia. La conciliación es un paso separado.',amounts);
  if(paid>0n)
    return state('partial','Pago parcial registrado','Hay un pago con referencia, pero todavía queda saldo pendiente.',amounts);
  if(['paid','reconciled','partially_paid'].includes(payable.status))
    return state('unverified','Verificar estado de pago','El estado registrado no coincide con los movimientos de esta obligación.');
  if(!isCalendarDate(payable.due_date))return state('due','Completar vencimiento','Comprueba la fecha real de vencimiento antes de programar un pago.',amounts);

  const approvedRequest=requests.some(request=>{
    if(request.payable_id!==payable.id||request.status!=='approved'||request.executed_at||request.currency!==payable.currency||
      !request.id||!request.created_by||!isCalendarDate(request.requested_payment_date))return false;
    const amount=preciseMinor(request.amount_exact), required=asCount(request.required_signatures);
    if(amount===null||amount<=0n||amount>outstanding||required===null||required<1)return false;
    const votes=signatures.filter(vote=>vote.request_id===request.id);
    if(votes.some(vote=>vote.decision==='rejected'||!vote.signer_id||vote.signer_id===request.created_by))return false;
    return new Set(votes.filter(vote=>vote.decision==='approved').map(vote=>vote.signer_id)).size>=required;
  });
  if(approvedRequest)return state('ready','Solicitud aprobada, ejecución pendiente','Constan firmas suficientes para una solicitud de esta obligación. No acredita transferencia ni pago.',amounts);
  return state('review_plan','Revisar programación en Tesorería','Hay una obligación con vencimiento, pero no se verificó una solicitud lista para ejecutar.',amounts);
}
