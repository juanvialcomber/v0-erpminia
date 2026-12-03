export const dynamic='force-dynamic';

import {NextRequest,NextResponse} from 'next/server';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {MODULE_KEYS,requireModuleAccess} from '@/lib/api/module-access';
import {summarizeStockPeriod} from '@/lib/production/stock-reconciliation.mjs';

// This is a partial, source-reported snapshot of mine extraction and mineral
// stock, NOT a replacement for assayed plant shifts or certified Cu-fine data.
type NormalizedRecord={record_type:string;period_start:string|null;source_sheet:string;source_row:number;
  normalized_values:Record<string,unknown>|null};
type SourceDoc={source_file:string;source_file_sha256:string;period_start:string|null;period_end:string|null};
const finite=(input:unknown):number|null=>
  typeof input==='number'&&Number.isFinite(input)?input:null;
const values=(r:NormalizedRecord|undefined):Record<string,unknown>=>
  r?.normalized_values&&typeof r.normalized_values==='object'?r.normalized_values:{};
const value=(r:NormalizedRecord|undefined):number|null=>finite(values(r).value);
export async function GET(request:NextRequest){
  const access=await requireModuleAccess(request,MODULE_KEYS.PROD_OPERACIONES);
  if(!access.authorized)return access.response;
  const ctx=await getOrganizationContext(request);
  if(!ctx.ok)return ctx.response;
  const db=ctx.supabase;
  const [statsDocs,stockDocs]=await Promise.all([
    db.from('production_source_documents')
      .select('source_file,source_file_sha256,period_start,period_end')
      .eq('organization_id',ctx.organizationId).eq('canonical_role','canonical').eq('source_kind','actual')
      .ilike('source_file','ESTADISTICAS DE PRODUCCION %.xlsx')
      .not('period_end','is',null).order('period_end',{ascending:false}).limit(2),
    db.from('production_source_documents')
      .select('source_file,source_file_sha256,period_start,period_end')
      .eq('organization_id',ctx.organizationId).eq('canonical_role','canonical').eq('source_kind','actual')
      .ilike('source_file','Nueva stock %.xlsx')
      .not('period_end','is',null).order('period_end',{ascending:false}).limit(2),
  ]);
  if(statsDocs.error||stockDocs.error)return NextResponse.json({
    error:'No fue posible consultar los documentos de origen'},
    {status:503,headers:{'Cache-Control':'private, no-store'}});
  const duplicateCutoff=(docs:SourceDoc[])=>docs.length>1&&docs[0].period_end===docs[1].period_end;
  if(duplicateCutoff((statsDocs.data??[]) as SourceDoc[])||duplicateCutoff((stockDocs.data??[]) as SourceDoc[]))return NextResponse.json({error:'Hay fuentes canónicas con el mismo corte; revisar la versión antes de comparar.'},{status:409,headers:{'Cache-Control':'private, no-store'}});
  const statsDoc=(statsDocs.data?.[0]||null) as SourceDoc|null;
  const stockDoc=(stockDocs.data?.[0]||null) as SourceDoc|null;
  const read=async(doc:SourceDoc|null, extraction=false)=>{
    if(!doc)return {data:[] as NormalizedRecord[],error:null};
    const query=db.from('production_source_normalized_records')
      .select('record_type,period_start,source_sheet,source_row,normalized_values')
      .eq('organization_id',ctx.organizationId)
      .eq('source_file',doc.source_file).eq('source_file_sha256',doc.source_file_sha256)
      .eq('semantic_status','source_reported');
    if(extraction)query.neq('record_type','sector_monthly_actual_plan_source');
    return query.limit(101);
  };
  const [statsResult,stockResult]=await Promise.all([read(statsDoc,true),read(stockDoc)]);
  if(statsResult.error||stockResult.error||(statsResult.data?.length??0)>100||(stockResult.data?.length??0)>100)return NextResponse.json({
    error:'No fue posible verificar los registros normalizados'},
    {status:503,headers:{'Cache-Control':'private, no-store'}});
  const stats=(statsResult.data||[]) as NormalizedRecord[];
  const stock=(stockResult.data||[]) as NormalizedRecord[];
  const stat=new Map<string,NormalizedRecord>();
  const duplicateTypes=new Set<string>();
  for(const row of stats.filter(r=>values(r).cutoff===statsDoc?.period_end)){
    if(stat.has(row.record_type)){duplicateTypes.add(row.record_type);stat.delete(row.record_type);}
    else if(!duplicateTypes.has(row.record_type))stat.set(row.record_type,row);
  }
  const monthPeumo=value(stat.get('extraction_actual_peumo'));
  const monthJaime=value(stat.get('extraction_actual_don_jaime'));
  const planPeumo=value(stat.get('extraction_plan_peumo'));
  const planJaime=value(stat.get('extraction_plan_don_jaime'));
  const monthPlanPeumo=value(stat.get('extraction_month_plan_peumo'));
  const monthPlanJaime=value(stat.get('extraction_month_plan_don_jaime'));
  const monthTotal=monthPeumo===null||monthJaime===null?null:monthPeumo+monthJaime;
  const planToDate=planPeumo===null||planJaime===null?null:planPeumo+planJaime;
  const monthPlan=monthPlanPeumo===null||monthPlanJaime===null?null:monthPlanPeumo+monthPlanJaime;
  const forecastEndMonth=value(stat.get('forecast_end_month_reported'));
  const fineExtracted=value(stat.get('fine_extracted_reported'));

  const summary=summarizeStockPeriod(stock,stockDoc);
  const daily=[...summary.daily].reverse().map(row=>({
    date:row.date,peumoTons:row.peumoTons,donJaimeTons:row.donJaimeTons,transportedTons:row.transportedTons,
    stockConsumptionDeltaTons:row.consumptionTons===null?null:-row.consumptionTons,
    plantStockTons:row.plantStockTons,adjustmentTons:row.adjustmentTons,status:row.status,
  }));
  const totalSnapshots=stock.filter(r=>values(r).cutoff===stockDoc?.period_end&&values(r).role==='snapshot_total');
  const totalMineralStockTons=totalSnapshots.length===1?value(totalSnapshots[0]):null;
  const endDay=summary.end?new Date(summary.end+'T12:00:00Z'):null;
  const weekStart=endDay?new Date(endDay.getTime()-((endDay.getUTCDay()+6)%7)*86400000).toISOString().slice(0,10):null;
  const weekRows=summary.daily.filter(row=>weekStart&&row.date>=weekStart);
  const transportedWeekTons=weekRows.length&&weekRows.every(row=>row.transportedTons!==null)?weekRows.reduce((s,row)=>s+(row.transportedTons??0),0):null;
  const snapshot={
    stats:{
      cutoff:statsDoc?.period_end||null,source:statsDoc?.source_file||null,
      periodStart:stats.find(r=>r.record_type==='extraction_actual_peumo')?.period_start||null,
      peumoExtractedTons:monthPeumo,donJaimeExtractedTons:monthJaime,
      totalExtractedTons:monthTotal,plannedToDateTons:planToDate,plannedMonthTons:monthPlan,
      forecastEndMonthTons:forecastEndMonth,fineExtractedTons:fineExtracted,
    },
    stock:{
      cutoff:stockDoc?.period_end||null,source:stockDoc?.source_file||null,
      plantStockTons:summary.closingTons,
      totalMineralStockTons,transportedWeekTons,
      daily,summary,
    },
    coverage:'partial_source_reported',
    note:'Extracción minera y stock informados; no equivalen a tratamiento real, ley, recuperación ni turnos ensayados.',
  };
  return NextResponse.json(snapshot,{headers:{'Cache-Control':'private, no-store'}});
}
