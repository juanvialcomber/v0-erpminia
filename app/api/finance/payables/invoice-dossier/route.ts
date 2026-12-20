export const dynamic='force-dynamic';

import {NextRequest,NextResponse} from 'next/server';
import {MODULE_KEYS,requireModuleAccess} from '@/lib/api/module-access';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {uuid} from '@/lib/bodega/voucher-input.mjs';
import {currentChileDate} from '@/lib/production/engineering-plan-period.mjs';
import {invoiceOperationalDecision,invoiceTreasuryDecision,type DossierPayable,type DossierPayment,type DossierRequest,type DossierSignature} from '@/lib/finance/native-invoice-decision.mjs';

import {exactInvoiceReconciliation,invoiceReconciliationInput} from '@/lib/finance/invoice-reconciliation-action.mjs';

const headers={'Cache-Control':'private, no-store'};
const fail=(status:number,error:string)=>NextResponse.json({error},{status,headers});
const limit=200;
const verified=<T,>(part:{data:T[]|null;error:unknown;count:number|null})=>{
  if(part.error||!part.data||part.count!==part.data.length||part.data.length>limit)throw new Error('Incomplete invoice evidence');
  return part.data;
};

const deny=(response:NextResponse)=>({ok:false as const,response});

function selectReconciledMovements(payments: DossierPayment[], payable: DossierPayable|null, invoiceId: string) {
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
}

async function readDossier(request:NextRequest,write=false) {
  const auth=await requireModuleAccess(request,MODULE_KEYS.FIN_FINANZAS,write);
  if(!auth.authorized)return deny(auth.response);
  const context=await getOrganizationContext(request);
  if(!context.ok)return deny(context.response);
  if(auth.organizationId!==context.organizationId||auth.user.id!==context.userId)return deny(fail(403,'Organización no disponible.'));
  const focused=request.nextUrl.searchParams.getAll('invoiceId');
  if(focused.length!==1||!uuid(focused[0]))return deny(fail(400,'Se requiere la identidad exacta de la factura MOTIL.'));
  const invoiceId=focused[0].toLowerCase(),org=context.organizationId,db=context.supabase;
  try{
    const result=await db.from('procurement_supplier_invoices')
      .select('id,order_id,invoice_number,status,currency,approved_for_payment_by,approved_for_payment_at,approval_basis,order:procurement_operational_orders!inner(organization_id,intake:procurement_intake_requests!inner(organization_id,evidence_scope))')
      .eq('organization_id',org).eq('id',invoiceId).eq('order.organization_id',org)
      .eq('order.intake.organization_id',org).eq('order.intake.evidence_scope','operational').maybeSingle();
    if(result.error)throw result.error;
    const invoice=result.data;
    if(!invoice?.id||/^UAT-/i.test(String(invoice.invoice_number??'').trim()))
      return deny(fail(404,'Factura MOTIL no disponible. No se consultó otra factura ni Laudus.'));
    const [match,exceptions,pilot,replacement,procurement]=await Promise.all([
      db.from('procurement_three_way_match_summary_v1').select('invoice_id,order_id,order_number,currency,match_status,line_count,matched_line_count,pending_receipt_line_count')
        .eq('organization_id',org).eq('order_id',invoice.order_id).eq('invoice_id',invoiceId).maybeSingle(),
      db.from('procurement_match_exceptions').select('id,invoice_id,status,exception_type',{count:'exact'})
        .eq('organization_id',org).eq('invoice_id',invoiceId).eq('status','open').order('id').limit(limit+1),
      db.from('motil_service_pilot_v1').select('order_id').eq('organization_id',org).eq('order_id',invoice.order_id).maybeSingle(),
      invoice.status==='rejected'?db.from('procurement_supplier_invoices').select('id,invoice_number',{count:'exact'})
        .eq('organization_id',org).eq('order_id',invoice.order_id).eq('replaces_invoice_id',invoiceId)
        .not('status','in','(rejected,cancelled,void)').order('id').limit(limit+1):Promise.resolve({data:[],error:null,count:0}),
      requireModuleAccess(request,MODULE_KEYS.FIN_COMPRAS),
    ]);
    if(match.error||(pilot.error&&!['42P01','PGRST205'].includes(pilot.error.code)))throw new Error('Invoice evidence unavailable');
    const operational=invoiceOperationalDecision(invoice,match.data,verified(exceptions),Boolean(pilot.data?.order_id),
      verified(replacement).some(row=>!/^UAT-/i.test(String(row.invoice_number??'').trim())));
    if(!operational)throw new Error('Invoice decision unavailable');
    const canOpenProcurement=procurement.authorized&&procurement.organizationId===org&&procurement.user.id===context.userId;
    let payable:DossierPayable|null=null,payments:DossierPayment[]=[],requests:DossierRequest[]=[],signatures:DossierSignature[]=[];
    if(operational.decision.key==='treasury'){
      const obligation=await db.from('procurement_accounts_payable_v1')
        .select('id,invoice_id,currency,approved_exact:approved_amount::text,paid_exact:paid_amount::text,outstanding_exact:outstanding_amount::text,due_date,status')
        .eq('organization_id',org).eq('invoice_id',invoiceId).maybeSingle();
      if(obligation.error)throw obligation.error;
      payable=obligation.data as DossierPayable|null;
      if(payable){
        const [paid,requested]=await Promise.all([
          db.from('procurement_supplier_payments').select('id,payable_id,amount_exact:amount::text,currency,payment_date,payment_reference,reconciled_at,reconciliation_reference',{count:'exact'})
            .eq('organization_id',org).eq('payable_id',payable.id).order('id').limit(limit+1),
          db.from('finance_payment_requests').select('id,payable_id,currency,status,executed_at,created_by,required_signatures,amount_exact:amount::text,requested_payment_date',{count:'exact'})
            .eq('organization_id',org).eq('payable_id',payable.id).eq('status','approved').order('id').limit(limit+1),
        ]);
        payments=verified(paid) as DossierPayment[];
        requests=verified(requested) as DossierRequest[];
        if(requests.length){
          const signed=await db.from('finance_payment_request_signatures').select('id,request_id,signer_id,decision',{count:'exact'})
            .eq('organization_id',org).in('request_id',requests.map(row=>row.id)).order('id').limit(limit+1);
          signatures=verified(signed);
        }
      }
    }
    const treasury=invoiceTreasuryDecision(operational,payable,payments,requests,signatures,currentChileDate());
    const pendingReconciliation=exactInvoiceReconciliation(operational,treasury,payable,payments);
    return {ok:true as const,context,payload:{operational,treasury,canOpenProcurement,canReconcile:auth.canWrite,
      pendingReconciliation,reconciledMovements:write?[]:selectReconciledMovements(payments,payable,invoiceId),checkedAt:new Date().toISOString()}};
  }catch{
    return deny(fail(503,'No se pudo verificar la ficha de esta factura. No se mostró otra factura ni un saldo parcial.'));
  }
}

export async function GET(request:NextRequest){
  const dossier=await readDossier(request);
  return dossier.ok?NextResponse.json(dossier.payload,{headers}):dossier.response;
}

export async function POST(request:NextRequest){
  if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')
    return fail(415,'Se requiere una confirmación desde la ficha MOTIL.');
  const dossier=await readDossier(request,true);
  if(!dossier.ok)return dossier.response;
  const input=invoiceReconciliationInput(await request.json().catch(()=>null));
  if(!input)return fail(400,'Confirma el cotejo e ingresa una referencia bancaria o contable válida.');
  if(!dossier.payload.canReconcile||!dossier.payload.pendingReconciliation.some(p=>p.id===input.paymentId))
    return fail(409,'El movimiento ya no está disponible para conciliar en esta factura. Actualiza la ficha.');
  try{
    const {error}=await dossier.context.supabase.rpc('reconcile_supplier_payment_v2',{
      p_organization_id:dossier.context.organizationId,p_payment_id:input.paymentId,p_reference:input.bankReference,p_notes:null,
    });
    if(error)return fail(409,'No se pudo conciliar este movimiento. Actualiza la ficha y comprueba su estado.');
    return NextResponse.json({reconciled:true},{headers});
  }catch{return fail(503,'No se pudo confirmar la conciliación. Actualiza antes de reintentar.');}
}
