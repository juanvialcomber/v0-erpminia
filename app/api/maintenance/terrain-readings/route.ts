import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext, type OrganizationSuccessContext } from '@/lib/api/organization-context';
import { getUserModuleAccess, isAdminRole, MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { requireMeterAssetAssignment } from '@/lib/maintenance/meter-asset-access';
import { resolveMaintenanceViewerMode } from '@/lib/maintenance/viewer-mode';
import { isUuid, parseReading, reviewFlags, sameSubmission, type Reference } from '@/lib/maintenance/terrain-readings.mjs';

export const dynamic = 'force-dynamic';
const TABLE = 'maintenance_terrain_readings';
const FIELDS = 'id,canonical_asset_id,captured_by,captured_at,received_at,unit,meter_value,condition,operational_state,notes,reference_value,reference_at,review_flags,review_state,review_note,reviewed_at';
const ASSET_FIELDS = 'id,asset_code,name,license_plate,location,cost_center_code,operational_status,validation_status';
const reply = (data:unknown,status=200) => NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const error = (message:string,status=503) => reply({error:message},status);
const identityScope = (c:OrganizationSuccessContext) => `${c.organizationId}:${c.userId}`;

async function authorize(request:NextRequest, write=false) {
  const access = await requireModuleAccess(request,MODULE_KEYS.MANT_OPERACIONES,write);
  if (!access.authorized) return {response:access.response};
  const context = await getOrganizationContext(request);
  if (!context.ok) return {response:context.response};
  if (access.user?.id !== context.userId || access.organizationId !== context.organizationId)
    return {response:error('No autorizado',403)};
  const userAccess = await getUserModuleAccess(context.userId);
  const canReview = access.canWrite && (isAdminRole(context.role) || resolveMaintenanceViewerMode(userAccess.cargoName)==='planning');
  return {context,canCapture:access.canWrite,canReview};
}

async function getAsset(context:OrganizationSuccessContext,id:string) {
  return context.supabase.from('canonical_assets_current').select(ASSET_FIELDS)
    .eq('organization_id',context.organizationId).eq('id',id).eq('is_active',true).maybeSingle();
}

async function getReferences(context:OrganizationSuccessContext,id:string) {
  const planningReading = (unit:'h'|'km')=>context.supabase.from('planning_asset_meter_readings')
    .select('meter_value,recorded_at').eq('organization_id',context.organizationId).eq('canonical_asset_id',id)
    .eq('meter_unit',unit).not('meter_value','is',null).order('recorded_at',{ascending:false}).limit(1).maybeSingle();
  const [hours,planningH,planningKm,plans] = await Promise.all([
    context.supabase.from('asset_runtime_readings').select('meter_hours,recorded_at')
      .eq('organization_id',context.organizationId).eq('canonical_asset_id',id)
      .order('recorded_at',{ascending:false}).limit(1).maybeSingle(),
    planningReading('h'),
    planningReading('km'),
    context.supabase.from('preventive_maintenance_hour_status_v1')
      .select('task_name,last_executed_meter').eq('organization_id',context.organizationId)
      .eq('canonical_asset_id',id).eq('enabled',true).not('last_executed_meter','is',null)
      .order('last_executed_meter',{ascending:false}).limit(1).maybeSingle(),
  ] as const);
  if(hours.error||planningH.error||planningKm.error||plans.error) throw Error('REFERENCE_UNAVAILABLE');
  const h:Reference[]=[];
  if(hours.data?.meter_hours!=null) h.push({value:Number(hours.data.meter_hours),recordedAt:hours.data.recorded_at,source:'Lectura oficial MOTIL'});
  if(planningH.data?.meter_value!=null) h.push({value:Number(planningH.data.meter_value),recordedAt:planningH.data.recorded_at,source:'Maestro importado'});
  h.sort((a,b)=>Date.parse(b.recordedAt)-Date.parse(a.recordedAt));
  const references:{h:Reference|null;km:Reference|null}={
    h:h[0]??null,
    km:planningKm.data?.meter_value==null?null:{value:Number(planningKm.data.meter_value),recordedAt:planningKm.data.recorded_at,source:'Maestro importado'},
  };
  return {references,lastMaintenance:plans.data?{task:plans.data.task_name,meter:Number(plans.data.last_executed_meter)}:null};
}

export async function GET(request:NextRequest) {
  try {
    const a=await authorize(request);
    if(!a.context) return a.response!;
    const c=a.context;
    const assetId=request.nextUrl.searchParams.get('assetId');
    if(assetId!==null) {
      if(!isUuid(assetId)) return error('Equipo inválido.',400);
      const asset=await getAsset(c,assetId);
      if(asset.error) return error('No fue posible verificar el equipo.');
      if(!asset.data) return error('Equipo no disponible.',404);
      const denied=await requireMeterAssetAssignment(request,c,assetId);
      if(denied) return denied;
      return reply(await getReferences(c,assetId));
    }
    const view=request.nextUrl.searchParams.get('view')??(a.canReview?'pending':'all');
    const page=Number(request.nextUrl.searchParams.get('page')??'1');
    const limit=20;
    if(!['all','pending','validated','rejected'].includes(view)||!Number.isInteger(page)||page<1||page>1000) return error('Filtro inválido.',400);
    let rowsQuery=c.supabase.from(TABLE).select(FIELDS,{count:'exact'}).eq('organization_id',c.organizationId);
    if(!a.canReview) rowsQuery=rowsQuery.eq('captured_by',c.userId);
    if(view!=='all') rowsQuery=rowsQuery.eq('review_state',view);
    const [assets,rows]=await Promise.all([
      c.supabase.from('canonical_assets_current').select(ASSET_FIELDS).eq('organization_id',c.organizationId)
        .eq('is_active',true).order('asset_code').limit(1000),
      rowsQuery.order('received_at',{ascending:a.canReview&&view==='pending'}).range((page-1)*limit,page*limit-1),
    ]);
    if(assets.error) return error('No se pudo consultar el catálogo vigente.');
    if(rows.error) return error('La bandeja de terreno aún no está disponible. No se modificaron las lecturas oficiales.');
    return reply({scope:identityScope(c),canCapture:a.canCapture,canReview:a.canReview,assets:assets.data??[],rows:rows.data??[],limit,total:rows.count??0,page,view});
  } catch { return error('No se pudo cargar el registro de terreno.'); }
}

export async function POST(request:NextRequest) {
  try {
    const a=await authorize(request,true);
    if(!a.context) return a.response!;
    const c=a.context;
    const input=parseReading(await request.json().catch(()=>null));
    if(!input) return error('Revisa los campos, fecha, unidad y justificación.',400);
    if(input.scope!==identityScope(c)) return error('La captura pertenece a otra sesión. Inicia sesión con el usuario que la guardó.',403);
    // Exact UUID replay before catalog/reference checks: reconnecting must not create another observation.
    const existing=await c.supabase.from(TABLE).select(FIELDS).eq('id',input.id)
      .eq('organization_id',c.organizationId).eq('captured_by',c.userId).maybeSingle();
    if(existing.error) return error('No fue posible comprobar la captura. Conserva el registro local.');
    if(existing.data) return sameSubmission(existing.data,input)
      ?reply({receipt:existing.data,replayed:true}):error('Identificador reutilizado con datos distintos. Conserva el registro.',409);
    const asset=await getAsset(c,input.assetId);
    if(asset.error) return error('No fue posible verificar el equipo.');
    if(!asset.data) return error('El equipo no pertenece al catálogo activo de tu organización.',404);
    const denied=await requireMeterAssetAssignment(request,c,input.assetId);
    if(denied) return denied;
    const {references}=await getReferences(c,input.assetId);
    const prior=input.unit==='annual'?null:references[input.unit];
    const knownUnits=Object.entries(references).filter(([,value])=>value!==null).map(([unit])=>unit);
    const flags=reviewFlags(input,prior,knownUnits);
    if(input.value!==null) {
      const staged=await c.supabase.from(TABLE).select('meter_value,captured_at').eq('organization_id',c.organizationId)
        .eq('canonical_asset_id',input.assetId).eq('unit',input.unit).not('meter_value','is',null)
        .neq('review_state','rejected').order('captured_at',{ascending:false}).limit(1).maybeSingle();
      if(staged.error) return error('No se pudo contrastar la observación anterior. Conserva la captura.');
      if(staged.data && input.value<=Number(staged.data.meter_value)) flags.push('terrain_equal_or_lower');
      if(staged.data && Date.parse(input.capturedAt)<=Date.parse(staged.data.captured_at)) flags.push('terrain_older_capture');
    }
    if(asset.data.validation_status!=='valid') flags.push('asset_identity_review');
    const {data:row,error:insertError}=await c.supabase.from(TABLE).insert({
      id:input.id,organization_id:c.organizationId,canonical_asset_id:input.assetId,
      captured_by:c.userId,captured_at:input.capturedAt,unit:input.unit,meter_value:input.value,
      condition:input.condition,operational_state:input.state,notes:input.notes,
      reference_value:prior?.value??null,reference_at:prior?.recordedAt??null,review_flags:flags,
    }).select(FIELDS).single();
    if(insertError?.code==='23505') {
      const duplicate=await c.supabase.from(TABLE).select(FIELDS).eq('id',input.id)
        .eq('organization_id',c.organizationId).eq('captured_by',c.userId).maybeSingle();
      return duplicate.data&&sameSubmission(duplicate.data,input)?reply({receipt:duplicate.data,replayed:true})
        :error('La captura ya existe o tiene un conflicto.',409);
    }
    if(insertError||!row) return error('No se pudo guardar la evidencia. Conserva y reintenta la captura local.');
    return reply({receipt:row,replayed:false},201);
  } catch { return error('No se pudo sincronizar. La captura debe permanecer en el teléfono.'); }
}

export async function PATCH(request:NextRequest) {
  try {
    const a=await authorize(request,true);
    if(!a.context) return a.response!;
    if(!a.canReview) return error('La revisión requiere permiso de Planificación.',403);
    const c=a.context;
    const body=await request.json().catch(()=>null);
    const note=typeof body?.note==='string'?body.note.trim():'';
    if(!isUuid(body?.id)||!['validated','rejected'].includes(body?.decision)||note.length<3||note.length>1000)
      return error('Selecciona una decisión e indica el motivo.',400);
    const row=await c.supabase.from(TABLE).select(FIELDS).eq('organization_id',c.organizationId).eq('id',body.id).maybeSingle();
    if(row.error) return error('No fue posible comprobar la evidencia.');
    if(!row.data) return error('Evidencia no disponible.',404);
    if(row.data.captured_by===c.userId) return error('Otro revisor debe validar esta captura.',403);
    if(row.data.review_state!=='pending') return error('La evidencia ya fue revisada. Actualiza la bandeja.',409);
    const updated=await c.supabase.from(TABLE).update({
      review_state:body.decision,reviewed_by:c.userId,reviewed_at:new Date().toISOString(),review_note:note,
    }).eq('id',body.id).eq('organization_id',c.organizationId).eq('review_state','pending')
      .neq('captured_by',c.userId).select(FIELDS).maybeSingle();
    if(updated.error) return error('No se pudo guardar la decisión.');
    if(!updated.data) return error('Otra revisión cambió el estado. Actualiza la bandeja.',409);
    return reply({receipt:updated.data,canonicalUpdated:false});
  } catch { return error('No se pudo completar la revisión.'); }
}
