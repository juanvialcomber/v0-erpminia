import type { OrganizationSuccessContext } from '@/lib/api/organization-context';

export type DailyReportSummary = {
  state:'available'|'unavailable';
  reports:number|null;observations:number|null;linked:number|null;
  mines:Array<{mine:string;reports:number;observations:number;linked:number}>;
};
const unavailable:DailyReportSummary={state:'unavailable',reports:null,observations:null,linked:null,mines:[]};

// Existing maintenance source versions, not a new master or approved availability.
export async function loadDailyReportSummary(context:OrganizationSuccessContext,day:string,site:string|null):Promise<DailyReportSummary>{
  try{
    let query=context.supabase.from('maintenance_reported_availability_sources')
      .select('id,mine,source_manifest_id',{count:'exact'})
      .eq('organization_id',context.organizationId).eq('reported_date',day)
      .not('source_manifest_id','is',null)
      .or('status.eq.review_required,and(status.eq.official_source,is_current.eq.true)');
    if(site)query=query.eq('mine',site);
    const sources=await query.order('id').limit(100).abortSignal(AbortSignal.timeout(3000));
    if(sources.error||!sources.data||sources.count!==sources.data.length)return unavailable;
    const bySource=new Map(sources.data.map(row=>[row.id,row.mine as string]));
    const manifests=[...new Set(sources.data.map(row=>row.source_manifest_id).filter(Boolean))] as string[];
    if(manifests.length){
      const verified=await context.supabase.from('motil_email_source_manifest')
        .select('id',{count:'exact'}).eq('organization_id',context.organizationId)
        .eq('download_state','downloaded').in('id',manifests).limit(100).abortSignal(AbortSignal.timeout(3000));
      if(verified.error||verified.count!==manifests.length||verified.data?.length!==manifests.length)return unavailable;
    }
    const mines=new Map<string,{mine:string;reports:number;observations:number;linked:number}>();
    for(const mine of bySource.values()){
      const value=mines.get(mine)||{mine,reports:0,observations:0,linked:0};
      value.reports++;mines.set(mine,value);
    }
    if(bySource.size){
      const result=await context.supabase.from('maintenance_reported_availability_rows')
        .select('id,source_id,canonical_asset_id,reconciliation_status,validation_status',{count:'exact'})
        .eq('organization_id',context.organizationId).eq('evidence_role','reported')
        .in('source_id',[...bySource.keys()]).order('id').limit(1000).abortSignal(AbortSignal.timeout(3000));
      if(result.error||!result.data||result.count!==result.data.length)return unavailable;
      for(const row of result.data){
        const mine=bySource.get(row.source_id);
        const value=mine?mines.get(mine):undefined;
        if(!value)return unavailable;
        value.observations++;
        if(row.canonical_asset_id&&row.reconciliation_status==='matched'&&row.validation_status!=='rejected')value.linked++;
      }
    }
    const items=[...mines.values()].sort((a,b)=>a.mine.localeCompare(b.mine,'es'));
    return {state:'available',reports:bySource.size,
      observations:items.reduce((n,v)=>n+v.observations,0),linked:items.reduce((n,v)=>n+v.linked,0),mines:items};
  }catch{return unavailable;}
}
