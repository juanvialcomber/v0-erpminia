export const dynamic='force-dynamic';

import {NextRequest,NextResponse} from 'next/server';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {getUserModuleAccess,MODULE_KEYS,requireModuleAccess} from '@/lib/api/module-access';
import {isInvoiceCurrency} from '@/lib/procurement/invoice-currency.mjs';
import {isLaudusOrderId} from '@/lib/finance/laudus-order-trace.mjs';
import {
  LAUDUS_CURRENCY_VIEW,LAUDUS_CURRENCY_FIELDS,LAUDUS_CURRENCY_MISSING,currencyCandidate,
  readCurrencyConfirmations,makeCurrencyConfirmation,confirmedSupplierRut,isNonOperationalCurrencyRow,type CurrencyRow,
} from '@/lib/finance/laudus-currency-review';

const PAGE=25;
const headers={'Cache-Control':'private, no-store'};
const reply=(body:unknown,status=200)=>NextResponse.json(body,{headers,status});
const authorizedCargo=async (userId:string)=>(await getUserModuleAccess(userId)).cargoName?.trim().toLowerCase()==='gerente de finanzas';

export async function GET(request:NextRequest){
  const access=await requireModuleAccess(request,MODULE_KEYS.FIN_FINANZAS);
  if(!access.authorized)return access.response;
  const ctx=await getOrganizationContext(request);
  if(!ctx.ok)return ctx.response;
  if(access.user.id!==ctx.userId||access.organizationId!==ctx.organizationId)return reply({error:'No se pudo verificar tu organización.'},403);
  const ids=request.nextUrl.searchParams.getAll('invoiceId');
  if(ids.length>1||(ids.length===1&&!isLaudusOrderId(ids[0])))return reply({error:'Ingresa un ID Laudus exacto.'},400);
  const exactId=ids[0]??null;
  const page=exactId?1:Number(request.nextUrl.searchParams.get('page')??'1');
  if(!Number.isSafeInteger(page)||page<1||page>10000)return reply({error:'Página inválida.'},400);
  try{
    const base=ctx.supabase.from(LAUDUS_CURRENCY_VIEW)
      .select(LAUDUS_CURRENCY_FIELDS,{count:'exact'})
      .eq('organization_id',ctx.organizationId).in('payment_status',['unpaid','partially_paid']).gt('outstanding_amount',0)
      .order('purchase_invoice_external_id');
    const [source,canConfirm]=await Promise.all([
      exactId?base.eq('purchase_invoice_external_id',exactId).range(0,1):base
        .or('and(or('+LAUDUS_CURRENCY_MISSING+'),or(doc_number.is.null,doc_number.not.ilike.UAT-%),or(supplier_name.is.null,supplier_name.not.ilike.UAT-%))')
        .range((page-1)*PAGE,page*PAGE-1),
      access.canWrite?authorizedCargo(ctx.userId):false,
    ]);
    if(source.error||!Array.isArray(source.data)||source.count===null)throw source.error??new Error('Incomplete source');
    const rows=(source.data as CurrencyRow[]).filter(row=>!isNonOperationalCurrencyRow(row));
    if(exactId&&(source.count>1||rows.some(row=>row.purchase_invoice_external_id!==exactId)))throw new Error('Non-unique invoice');
    const confirmed=await readCurrencyConfirmations(ctx.supabase,ctx.organizationId,rows);
    return reply({total:exactId?rows.length:source.count,page,pageSize:PAGE,canConfirm,exactId,rows:rows.map(row=>{
      const candidate=currencyCandidate(row);
      const proof=candidate?confirmed.get(candidate.key):null;
      return {id:row.purchase_invoice_external_id,folio:row.doc_number,supplier:row.supplier_name,
        issued:row.issued_date,invoiceTotal:row.total_amount,outstanding:row.outstanding_amount,
        sourceCurrency:isInvoiceCurrency(row.currency)?row.currency:null,
        version:canConfirm?candidate?.version??null:null,reviewedAt:proof?.reviewed_at??null,
        reference:canConfirm?proof?.evidence_reference??null:null};
    })});
  }catch{return reply({error:'No fue posible verificar la bandeja de moneda de Laudus.'},503);}
}

export async function POST(request:NextRequest){
  const access=await requireModuleAccess(request,MODULE_KEYS.FIN_FINANZAS,true);
  if(!access.authorized)return access.response;
  const ctx=await getOrganizationContext(request);
  if(!ctx.ok)return ctx.response;
  if(access.user.id!==ctx.userId||access.organizationId!==ctx.organizationId)return reply({error:'No se pudo verificar tu organización.'},403);
  if(!await authorizedCargo(ctx.userId))return reply({error:'Sólo Gerencia de Finanzas puede confirmar esta moneda.'},403);
  const body=await request.json().catch(()=>null);
  const reference=typeof body?.reference==='string'?body.reference.trim():'';
  if(!isLaudusOrderId(body?.id)||typeof body.version!=='string'||!(/^[a-f0-9]{64}$/).test(body.version)
    ||body.currency!=='CLP'||body.checkedOriginal!==true||reference.length<5||reference.length>240||/[\p{Cc}\p{Cf}]/u.test(reference)){
    return reply({error:'Confirma CLP en el original e indica una referencia concreta del documento (5–240 caracteres).'},400);
  }
  try{
    const source=await ctx.supabase.from(LAUDUS_CURRENCY_VIEW).select(LAUDUS_CURRENCY_FIELDS)
      .eq('organization_id',ctx.organizationId).eq('purchase_invoice_external_id',body.id)
      .in('payment_status',['unpaid','partially_paid']).gt('outstanding_amount',0).maybeSingle();
    if(source.error)throw source.error;
    if(!source.data)return reply({error:'No se encontró un saldo abierto para esta factura.'},404);
    const observed=source.data as CurrencyRow;
    const candidate=currencyCandidate(observed);
    if(!candidate||candidate.version!==body.version){
      return reply({error:'La factura cambió o no admite una confirmación CLP. Actualiza y revisa el original.'},409);
    }
    let documentRut:string|null=null;
    if(!observed.supplier_name?.trim()){
      documentRut=confirmedSupplierRut(body.supplierRut);
      if(!documentRut)return reply({error:'Laudus no informa el nombre del proveedor. Ingresa el RUT válido que figura en el original.'},400);
      const sourceInvoice=await ctx.supabase.schema('integration').from('laudus_purchase_invoices').select('supplier_tax_id')
        .eq('organization_id',ctx.organizationId).eq('external_id',candidate.id).maybeSingle();
      if(sourceInvoice.error||!sourceInvoice.data)throw sourceInvoice.error??new Error('Missing original identity');
      const sourceRut=confirmedSupplierRut(sourceInvoice.data.supplier_tax_id);
      if(sourceRut&&sourceRut!==documentRut)return reply({error:'El RUT del documento no coincide con el que Laudus tiene registrado. Revisa el respaldo.'},409);
    }
    const result=await ctx.supabase.from('data_reconciliation_reviews')
      .upsert(makeCurrencyConfirmation(ctx.organizationId,ctx.userId,candidate,reference,documentRut),{onConflict:'organization_id,issue_key',ignoreDuplicates:true})
      .select('reviewed_at').maybeSingle();
    if(result.error)throw result.error;
    if(!result.data)return reply({error:'Ya existe una confirmación para esta versión. Actualiza la bandeja.'},409);
    return reply({ok:true,reviewedAt:result.data.reviewed_at},201);
  }catch{return reply({error:'No se pudo guardar la confirmación. Actualiza antes de reintentar.'},503);}
}
