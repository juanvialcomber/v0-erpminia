export const dynamic='force-dynamic';

import {NextRequest,NextResponse} from 'next/server';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {MODULE_KEYS,requireModuleAccess} from '@/lib/api/module-access';
import {readDocumentedProgram} from '@/lib/production/documented-program';
import {monthEndScenario} from '@/lib/production/month-end-scenario.mjs';
import {currentChileDate} from '@/lib/production/engineering-plan-period.mjs';
import {buildMinasPlantaPeriod,EXTRACTION_METRICS,EXTRACTION_PLAN_METRICS,minasPlantaBounds,minasPlantaPinnedCut} from '@/lib/production/minas-planta-period.mjs';

const headers={'Cache-Control':'private, no-store'};
const respond=(body:unknown,status=200)=>NextResponse.json(body,{status,headers});
const limit=150;

export async function GET(request:NextRequest){
  const access=await requireModuleAccess(request,MODULE_KEYS.PROD_OPERACIONES);
  if(!access.authorized)return access.response;
  const context=await getOrganizationContext(request);
  if(!context.ok)return context.response;
  if(access.organizationId!==context.organizationId||access.user.id!==context.userId)return respond({error:'Organización no disponible.'},403);
  const months=request.nextUrl.searchParams.getAll('mes');
  const today=currentChileDate(),month=months[0]??today.slice(0,7);
  const window=minasPlantaBounds(month,today);
  const cuts=request.nextUrl.searchParams.getAll('corte');
  const pinned=cuts.length===1?minasPlantaPinnedCut(month,today,cuts[0]):null;
  if(months.length>1||!window||cuts.length>1||cuts.length===1&&!pinned)return respond({error:'Selecciona un mes válido y no futuro.'},400);
  const org=context.organizationId,db=context.supabase;
  try{
    let docQuery=db.from('production_source_documents').select('source_file,source_file_sha256,period_start,period_end')
      .eq('organization_id',org).eq('canonical_role','canonical').eq('source_kind','actual').ilike('source_file','ESTADISTICAS DE PRODUCCION %.xlsx')
      .eq('period_start',window.start).gte('period_end',window.start).lte('period_end',window.end)
      .order('period_end',{ascending:false}).order('source_file_sha256').limit(2);
    if(pinned)docQuery=docQuery.eq('period_end',pinned);
    const docs=await docQuery;
    const latest=docs.data?.[0];
    const conflict=Boolean(latest&&docs.data?.[1]?.period_end===latest.period_end);
    const doc=docs.error||conflict?null:latest??null;
    const through=pinned??latest?.period_end??window.end;
    const [extraction,plant,documentedProgram]=await Promise.all([
      doc?db.from('production_source_normalized_records').select('record_type,source_sheet,source_row,normalized_values',{count:'exact'})
        .eq('organization_id',org).eq('source_file_sha256',doc.source_file_sha256).eq('semantic_status','source_reported')
        .in('record_type',[...EXTRACTION_METRICS,...EXTRACTION_PLAN_METRICS]).limit(13):Promise.resolve({data:[],count:0,error:null}),
      db.from('production_fine_copper_v1').select('plant_shift_id,operation_date,shift_code,mineral_dry_metric_tons,source_file,head_grade_pct,recovery_pct,contained_feed_cu_metric_tons,recovered_fine_cu_metric_tons,fine_state',{count:'exact'})
        .eq('organization_id',org).gte('operation_date',window.start).lte('operation_date',through)
        .order('operation_date').order('plant_shift_id').limit(limit+1),
      readDocumentedProgram(context,through).catch(()=>({state:'unavailable' as const,code:null,start:null,end:null,source:null})),
    ]);
    const extractionState=docs.error||extraction.error||extraction.count!==extraction.data?.length?'unavailable':conflict?'conflict':doc?'available':'missing';
    const plantAvailable=!plant.error&&plant.count===plant.data?.length&&(plant.data?.length??0)<=limit;
    const snapshot=buildMinasPlantaPeriod({month,start:window.start,through,extractionDoc:doc,extractionState,
      records:extraction.data??[],plantRows:plantAvailable?plant.data??[]:[],plantAvailable,generatedAt:new Date().toISOString(),program:{state:documentedProgram.state,code:documentedProgram.code,start:documentedProgram.start,end:documentedProgram.end,source:documentedProgram.source}});
    return snapshot?respond({...snapshot,monthEnd:monthEndScenario(snapshot,today)}):respond({error:'El período de la fuente no se pudo verificar.'},503);
  }catch{return respond({error:'No se pudo verificar el corte de Minas y Planta.'},503);}
}
