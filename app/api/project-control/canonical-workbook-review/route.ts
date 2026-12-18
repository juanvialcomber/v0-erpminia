import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { CONTRACT_WORKBOOK_SHA, projectWorkbookCases } from '@/lib/project-control/canonical-workbook-review.mjs';
import { rprRetentionIndication } from '@/lib/legal/rpr-retention-indication.mjs';
import { RPR_CASE_CODE, RPR_LAUDUS_KEYS, RPR_WORKBOOK_SHEET, rprLaudusTrace, rprWorkbookExcerpt } from '@/lib/legal/rpr-contract-dossier.mjs';

export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store'};
export async function GET(request:NextRequest){
  const context=await getOrganizationContext(request);
  if(!context.ok)return context.response;
  const org=context.organizationId,db=context.supabase;
  const access=await db.rpc('project_control_portfolio_v1',{p_organization_id:org,p_actor_id:context.userId,p_year:2027});
  if(access.error?.code==='42501')return NextResponse.json({error:'Sin acceso a la revisión de proyectos.'},{status:403,headers});
  if(access.error||!access.data)return NextResponse.json({error:'No se pudo verificar el acceso a proyectos.'},{status:503,headers});
  const area=access.data.area;
  if(!['finance','legal','engineering'].includes(area))return NextResponse.json({error:'Sin acceso a esta fuente.'},{status:403,headers});
  const selected=request.nextUrl.searchParams.getAll('case');
  if(selected.length && (selected.length!==1 || selected[0]!==RPR_CASE_CODE)){
    return NextResponse.json({error:'Expediente no disponible.'},{status:404,headers});
  }
  if(selected.length && area!=='legal')return NextResponse.json({error:'Expediente reservado a Legal.'},{status:403,headers});
  const [source,manifest,sheets,rows]=await Promise.all([
    db.from('production_source_documents').select('source_file,canonical_role,row_count,formula_count')
      .eq('organization_id',org).eq('source_file_sha256',CONTRACT_WORKBOOK_SHA).maybeSingle(),
    db.from('motil_email_source_manifest').select('sheet_count,source_profile,source_cutoff_date,ingest_state')
      .eq('organization_id',org).eq('source_sha256',CONTRACT_WORKBOOK_SHA).eq('domain','legal_contract_progress').maybeSingle(),
    db.from('production_source_sheet_registry').select('id',{count:'exact',head:true})
      .eq('organization_id',org).eq('source_file_sha256',CONTRACT_WORKBOOK_SHA).eq('row_level_materialized',true),
    db.from('production_source_normalized_records').select('id',{count:'exact',head:true})
      .eq('organization_id',org).eq('source_file_sha256',CONTRACT_WORKBOOK_SHA).eq('record_type','daniel_contract_workbook_raw_row'),
  ]);
  const cases=projectWorkbookCases(manifest.data?.source_profile?.exelito_source_audit,area);
  if([source,manifest,sheets,rows].some(result=>result.error)||!source.data||source.data.canonical_role!=='canonical'||
     !manifest.data||manifest.data.ingest_state!=='staged'||!cases||sheets.count!==manifest.data.sheet_count||
     rows.count!==source.data.row_count){
    return NextResponse.json({error:'No se pudo verificar la cobertura completa de la fuente contractual.'},{status:503,headers});
  }
  const verifiedSource={name:source.data.source_file,
    sheets:sheets.count,rows:rows.count,formulas:source.data.formula_count,cutoff:manifest.data.source_cutoff_date};
  if(selected.length){
    const dossier=cases.find((item)=>item.code===RPR_CASE_CODE);
    if(!dossier)return NextResponse.json({error:'La fuente no incluye este expediente para Legal.'},{status:404,headers});
    const [invoice,origins,excerpt,balance]=await Promise.all([
      db.schema('integration').from('laudus_purchase_invoices').select('external_id,doc_number')
        .eq('organization_id',org).eq('external_id',RPR_LAUDUS_KEYS.invoiceId).maybeSingle(),
      db.from('motil_laudus_order_trace_service_v1').select('invoice_external_id',{count:'exact',head:true})
        .eq('organization_id',org).eq('invoice_external_id',RPR_LAUDUS_KEYS.invoiceId)
        .eq('purchase_order_external_id',RPR_LAUDUS_KEYS.orderId).eq('resolution_status','exact_purchase_order'),
      db.from('production_source_normalized_records')
        .select('source_row,scope_text:source_values->cells->B71->>value,advance_fraction:source_values->cells->F80->>value,invoice_text:source_values->cells->A83->>value,retention_formula:source_values->cells->C83->>formula,retention_cached:source_values->cells->C83->>value')
        .eq('organization_id',org).eq('source_file_sha256',CONTRACT_WORKBOOK_SHA)
        .eq('source_sheet',RPR_WORKBOOK_SHEET).eq('record_type','daniel_contract_workbook_raw_row')
        .eq('semantic_status','reference_only').in('source_row',[71,80,83]),
      db.schema('integration').from('laudus_purchase_invoice_payment_status_v1')
        .select('purchase_invoice_external_id,currency,payment_status,outstanding:outstanding_amount::text')
        .eq('organization_id',org).eq('purchase_invoice_external_id',RPR_LAUDUS_KEYS.invoiceId).maybeSingle(),
    ]);
    const trace=rprLaudusTrace(invoice,origins);
    const safeExcerpt=rprWorkbookExcerpt(excerpt);
    const workbookAmount=excerpt.data?.find((row)=>row.source_row===83)?.retention_cached;
    return NextResponse.json({readOnly:true,area,source:verifiedSource,dossier,trace,excerpt:safeExcerpt,
      retentionIndication:rprRetentionIndication(trace,safeExcerpt,workbookAmount,balance)},{headers});
  }
  return NextResponse.json({readOnly:true,area,source:verifiedSource,cases},{headers});
}
