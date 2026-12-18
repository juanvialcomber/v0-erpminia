import 'server-only';

import {createHash} from 'node:crypto';
import type {OrganizationSuccessContext} from '@/lib/api/organization-context';
import {isLaudusOrderId} from './laudus-order-trace.mjs';

export const LAUDUS_CURRENCY_VIEW='laudus_purchase_invoice_payment_status_service_v1';
export const LAUDUS_CURRENCY_FIELDS='purchase_invoice_external_id,doc_number,supplier_name,issued_date,due_date,total_amount::text,currency,outstanding_amount::text,payment_status';
export const LAUDUS_CURRENCY_MISSING='currency.is.null,currency.eq."",currency.eq.XXX';
const prefix='laudus:documented_invoice_currency:';
const issueType='Moneda CLP verificada en documento original';
export type CurrencyRow={
  purchase_invoice_external_id:string;doc_number:string|null;supplier_name:string|null;
  issued_date:string|null;due_date:string|null;total_amount:string|null;currency:string|null;
  outstanding_amount:string;payment_status:string;
};
type Candidate={id:string;key:string;version:string};
type Review={issue_key:string;reviewed_at:string|null;evidence_reference:string|null};
type Db=OrganizationSuccessContext['supabase'];
const testRow=(row:CurrencyRow)=>[row.doc_number,row.supplier_name].some(v=>typeof v==='string'&&/^\s*UAT-/i.test(v));
export const isNonOperationalCurrencyRow=testRow;

export function currencyCandidate(row:CurrencyRow):Candidate|null{
  const id=row.purchase_invoice_external_id;
  if(!isLaudusOrderId(id)||testRow(row)||![null,'','XXX'].includes(row.currency)
    ||!['unpaid','partially_paid'].includes(row.payment_status)
    ||typeof row.total_amount!=='string'||!/^\d{1,30}(?:\.\d{1,12})?$/.test(row.total_amount)
    ||!row.doc_number?.trim()||!row.issued_date) return null;
  const version=createHash('sha256').update(JSON.stringify([
    id,row.doc_number,row.supplier_name,row.issued_date,row.total_amount,row.currency,
  ])).digest('hex');
  return {id,version,key:prefix+version};
}

export async function readCurrencyConfirmations(db:Db,org:string,rows:CurrencyRow[]){
  const keys=rows.flatMap(row=>{const c=currencyCandidate(row);return c?[c.key]:[];});
  const found=new Map<string,Review>();
  const groups=Array.from({length:Math.ceil(keys.length/40)},(_,i)=>keys.slice(i*40,i*40+40));
  for(let i=0;i<groups.length;i+=5){
    const replies=await Promise.all(groups.slice(i,i+5).map(group=>db.from('data_reconciliation_reviews')
      .select('issue_key,reviewed_at,evidence_reference')
      .eq('organization_id',org).eq('status','resolved').eq('entity_type','invoice')
      .eq('field_name','currency').eq('issue_type',issueType).in('issue_key',group)));
    for(const result of replies){
      if(result.error||!Array.isArray(result.data))throw result.error??new Error('No se pudieron verificar las confirmaciones.');
      for(const record of result.data as Review[]) if(record.reviewed_at&&record.evidence_reference) found.set(record.issue_key,record);
    }
  }
  return found;
}
export function confirmedSupplierRut(value:unknown){
  if(typeof value!=='string')return null;
  const rut=value.replace(/[.\s-]/g,'').toUpperCase();
  if(!/^[1-9][0-9]{6,7}[0-9K]$/.test(rut))return null;
  const digits=rut.slice(0,-1);
  const check=11-([...digits].reverse().reduce((s,d,i)=>s+Number(d)*(2+i%6),0)%11);
  return rut.at(-1)===(check===11?'0':check===10?'K':String(check))?rut:null;
}
export function makeCurrencyConfirmation(org:string,actor:string,candidate:Candidate,reference:string,documentRut:string|null=null){
  return {
    organization_id:org,issue_key:candidate.key,entity_type:'invoice',field_name:'currency',
    issue_type:issueType,status:'resolved',reviewed_by:actor,reviewed_at:new Date().toISOString(),
    evidence_reference:reference,resolution_note:'Moneda CLP confirmada con documento original. Sin conversión, sin cambios de origen y sin aprobación de pago.'+(documentRut?' RUT consignado por Finanzas en el respaldo: '+documentRut+'.':''),
  };
}
