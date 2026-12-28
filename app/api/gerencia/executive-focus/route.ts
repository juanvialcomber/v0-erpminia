export const dynamic='force-dynamic';
import {NextRequest,NextResponse} from 'next/server';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {getUserModuleAccess} from '@/lib/api/module-access';
import {isGeneralManagerCargo} from '@/lib/dashboard/general-management.mjs';
import {mineTripPlans,dispatchSignals,equipmentReports} from '@/lib/gerencia/executive-source-signals.mjs';
import {chileDate} from '@/lib/production/plant-report-review.mjs';
import {groupPermittedForMode} from '@/lib/messages/whatsapp-operational-projection.mjs';
import {environmentalWatch,latestGrade,latestLawReport,recentLawMessages,latestReportedGrades,type ManagementFocus} from '@/lib/gerencia/executive-focus.mjs';

const headers={'Cache-Control':'private, no-store'};
const response=(body:unknown,status=200)=>NextResponse.json(body,{status,headers});
const limit=120;
export async function GET(request:NextRequest){
  const ctx=await getOrganizationContext(request);
  if(!ctx.ok)return ctx.response;
  const scope=await getUserModuleAccess(ctx.userId);
  const identity=await ctx.supabase.from('profiles').select('organization_id,cargo_id,status').eq('id',ctx.userId).maybeSingle();
  if(identity.error)return response({error:'No se pudo verificar el perfil'},503);
  if(identity.data?.organization_id!==ctx.organizationId||identity.data?.cargo_id!==scope.cargoId||identity.data?.status!=='active')return response({error:'Perfil de Gerencia no verificable'},403);
  if(!scope.hasCargo||!scope.cargoId||!isGeneralManagerCargo(scope.cargoName))return response({error:'Vista reservada a Gerencia General'},403);
  const read=(key:string)=>scope.access[key]==='LEC'||scope.access[key]==='ED';
  const operationsAllowed=read('prod_operaciones');
  const environmentAllowed=operationsAllowed&&read('sos_medio_ambiente');
  const metallurgyAllowed=read('prod_operaciones')&&read('prod_quimica');
  const now=Date.now();
  const result:ManagementFocus={generatedAt:new Date(now).toISOString(),
    operations:{status:operationsAllowed?'unavailable':'not_enabled'},
    environment:{status:environmentAllowed?'unavailable':'not_enabled'},
    metallurgy:{status:metallurgyAllowed?'unavailable':'not_enabled'},budget:{status:'unavailable'}};
  const budget=ctx.supabase.from('budget_workbook_read_grants').select('profile_id',{head:true,count:'exact'})
    .eq('organization_id',ctx.organizationId).eq('profile_id',ctx.userId);
  const groupQuery=(operationsAllowed||environmentAllowed||metallurgyAllowed)?ctx.supabase.from('motil_whatsapp_groups')
    .select('id,display_name,chat_id,enabled').eq('organization_id',ctx.organizationId).eq('enabled',true).limit(51):null;
  const [budgetResult,groups]=await Promise.all([budget,groupQuery]);
  if(!budgetResult.error&&budgetResult.count!==null)result.budget={status:budgetResult.count===1?'available':'not_enabled'};
  const groupIds=groups&&!groups.error&&groups.data&&groups.data.length<=50?groups.data.filter(g=>groupPermittedForMode(g,'plant')).map(g=>g.id):[];
  const begin=new Date(now-10*86400000).toISOString();
  // The feed is filtered server-side to relevant plant evidence; no raw chat,
  // sender, filenames or attachment paths reach the browser. No paid calls.
  if(environmentAllowed&&groupIds.length){
    const messages=await ctx.supabase.from('motil_whatsapp_messages').select('id,body,occurred_at')
      .eq('organization_id',ctx.organizationId).in('group_id',groupIds).gte('occurred_at',begin)
      .or('body.ilike.%piscin%,body.ilike.%canalet%,body.ilike.%canala%,body.ilike.%relave%,body.ilike.%mataquito%')
      .order('occurred_at',{ascending:false}).limit(limit+1);
    if(!messages.error&&messages.data)result.environment=environmentalWatch(messages.data.slice(0,limit),now,messages.data.length>limit);
  }
  if(operationsAllowed){
    const permitted=groups&&!groups.error&&groups.data&&groups.data.length<=50?groups.data:null;
    const today=chileDate(new Date(now).toISOString());
    const from=chileDate(new Date(now-10*86400000).toISOString());
    if(permitted&&today&&from){
      const mineIds=permitted.filter(g=>groupPermittedForMode(g,'mine')).map(g=>g.id);
      const dispatchIds=permitted.filter(g=>groupPermittedForMode(g,'dispatch')).map(g=>g.id);
      const readMessages=(ids:string[])=>ids.length?ctx.supabase.from('motil_whatsapp_messages').select('body,occurred_at')
        .eq('organization_id',ctx.organizationId).in('group_id',ids).gte('occurred_at',begin)
        .in('message_type',['textMessage','extendedTextMessage']).order('occurred_at',{ascending:false}).limit(limit+1):null;
      // These are operational source-report counts, NOT equipment availability
      // calculated from downtime. Do not return asset IDs, names or horometers.
      const [mine,dispatch,manifest]=await Promise.all([readMessages(mineIds),readMessages(dispatchIds),
        ctx.supabase.from('motil_email_source_manifest').select('id,source_cutoff_date,source_sha256,email_sent_at,download_state,ingest_state,source_profile',{count:'exact'})
          .eq('organization_id',ctx.organizationId).eq('domain','maintenance_equipment')
          .eq('download_state','downloaded').eq('ingest_state','staged').gte('source_cutoff_date',from).lte('source_cutoff_date',today).limit(100)]);
      let equipment:ReturnType<typeof equipmentReports>|null=null;
      if(!manifest.error&&manifest.data&&manifest.count===manifest.data.length){
        if(!manifest.data.length)equipment=equipmentReports([],[],today);
        else{
          const reports=await ctx.supabase.from('motil_email_equipment_meter_stage')
            .select('source_manifest_id,source_file_sha256,mine_name,report_date,source_sheet,source_row,asset_name_raw,reported_equipment_status,reported_issue,evidence_status',{count:'exact'})
            .eq('organization_id',ctx.organizationId).in('source_manifest_id',manifest.data.map(r=>r.id)).limit(1000);
          if(!reports.error&&reports.data&&reports.count===reports.data.length)equipment=equipmentReports(manifest.data,reports.data,today);
        }
      }
      result.operations={status:'available',
        minePlans:mine&&!mine.error&&mine.data&&mine.data.length<=limit?mineTripPlans(mine.data,now):null,
        dispatch:dispatch&&!dispatch.error&&dispatch.data&&dispatch.data.length<=limit?dispatchSignals(dispatch.data,now):null,equipment};
    }
  }
  if(metallurgyAllowed){
    const [canonical,reports]=await Promise.all([
      ctx.supabase.from('production_metallurgy_deterministic_v2').select('operation_date,shift_code,head_grade,plant_validation_status,metallurgy_state')
        .eq('organization_id',ctx.organizationId).eq('plant_validation_status','valid').in('metallurgy_state',['assayed','partial'])
        .not('head_grade','is',null).order('operation_date',{ascending:false}).order('shift_code',{ascending:true}).limit(12),
      groupIds.length?ctx.supabase.from('motil_whatsapp_messages').select('id,organization_id,group_id,body,occurred_at,message_type')
        .eq('organization_id',ctx.organizationId).in('group_id',groupIds).gte('occurred_at',begin).eq('message_type','imageMessage')
        .or('body.ilike.%leyes%,body.ilike.%ley%').order('occurred_at',{ascending:false}).limit(limit):null,
    ]);
    const grade=canonical.error||!canonical.data?null:latestGrade(canonical.data,now);
    let report:ReturnType<typeof latestLawReport>=null;
    let reportSource:'available'|'unavailable'='unavailable';
    let reportedGrades:ReturnType<typeof latestReportedGrades>|null=null;
    if(reports&&!reports.error&&reports.data){
      const reportRows=reports.data;
      const evidence=reportRows.length?await ctx.supabase.from('motil_whatsapp_attachments').select('message_id,download_status,scan_status')
        .eq('organization_id',ctx.organizationId).in('message_id',reportRows.map(m=>m.id)).limit(500):{error:null,data:[]};
      if(!evidence.error&&evidence.data&&evidence.data.length<500){report=latestLawReport(reportRows,evidence.data,now);reportSource='available';}
      const recent=recentLawMessages(reportRows,now).slice(0,3);
      if(recent.length){
        const details=await ctx.supabase.from('motil_whatsapp_attachments')
          .select('id,message_id,organization_id,group_id,mime_type,download_status,scan_status,sha256,storage_path,extraction_json')
          .eq('organization_id',ctx.organizationId).in('group_id',groupIds).in('message_id',recent.map(m=>m.id)).limit(13);
        if(!details.error&&details.data&&details.data.length<=12)reportedGrades=latestReportedGrades(recent,details.data,ctx.organizationId,groupIds,now);
      }
    }
    if(grade||reportSource==='available')result.metallurgy={status:'available',grade,report,reportedGrades,reportSource};
  }
  return response(result);
}
