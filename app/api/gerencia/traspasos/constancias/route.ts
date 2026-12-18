import {NextRequest,NextResponse} from 'next/server';
import {getOrganizationContext,type OrganizationSuccessContext} from '@/lib/api/organization-context';
import {getUserModuleAccess,isAdminRole} from '@/lib/api/module-access';
import {projectHandoffPilots} from '@/lib/gerencia/os-handoff-pilots.mjs';
import {handoffPilotKey,type HandoffKey} from '@/lib/gerencia/os-handoff-view.mjs';
import {handoffConstanciaInput} from '@/lib/gerencia/os-handoff-constancia.mjs';

export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store'};
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers});

async function gate(request:NextRequest,key:HandoffKey) {
  const context=await getOrganizationContext(request);
  if (!context.ok) return context;
  const access=await getUserModuleAccess(context.userId);
  const allowed=projectHandoffPilots({
    organizationId:context.organizationId,matrix:access.access,cargo:access.cargoName,
    admin:isAdminRole(context.role),manager:context.role==='manager',
  }).some(item=>item.key===key);
  if (!allowed) return {ok:false as const,response:reply({error:'No tienes acceso a este traspaso.'},403)};
  return {ok:true as const, context, access};
}

async function canRecord(key:HandoffKey,context:OrganizationSuccessContext,access:Awaited<ReturnType<typeof getUserModuleAccess>>) {
  if (key==='servicio') return access.cargoName==='JEFE INGENIERIA Y PROYECTOS'&&['ED','LEC'].includes(access.access.prod_topografia??'');
  if (access.access.bodega_inventario!=='ED') return false;
  const [permissions,settings]=await Promise.all([
    context.supabase.from('warehouse_voucher_access').select('can_approve,can_deliver')
      .eq('organization_id',context.organizationId).eq('profile_id',context.userId)
      .gt('expires_at',new Date().toISOString()).maybeSingle(),
    context.supabase.from('warehouse_voucher_settings').select('enabled')
      .eq('organization_id',context.organizationId).maybeSingle(),
  ]);
  return !permissions.error&&!settings.error&&settings.data?.enabled===true
    && (permissions.data?.can_approve===true||permissions.data?.can_deliver===true);
}

function storageMissing(code:string|undefined) {return ['42P01','PGRST205','PGRST202','42883'].includes(code??'');}

export async function GET(request:NextRequest) {
  const key=handoffPilotKey(request.nextUrl.searchParams.getAll('caso'));
  if (!key) return reply({error:'Caso no válido.'},400);
  const result=await gate(request,key);
  if (!result.ok) return result.response;
  const {context,access}=result;
  const canWrite=await canRecord(key,context,access);
  const fields=canWrite?'created_at,reference_label':'created_at';
  const data=await context.supabase.from('os_handoff_constancias_v1').select(fields)
    .eq('organization_id',context.organizationId).eq('case_key',key)
    .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(1).maybeSingle();
  if (storageMissing(data.error?.code)) return reply({available:false,canRecord:false,record:null});
  if (data.error) return reply({error:'No se pudo verificar la constancia.'},503);
  // A receiving module sees the date a reference was logged, not its contents.
  const latest=data.data as {created_at:string;reference_label?:string}|null;
  return reply({available:true,canRecord:canWrite,record:latest?{
    recordedAt:latest.created_at,
    ...(canWrite&&latest.reference_label?{reference:latest.reference_label}:{}),
  }:null});
}

export async function POST(request:NextRequest) {
  const origin=request.headers.get('origin');
  if (origin&&origin!==request.nextUrl.origin) return reply({error:'Origen no permitido.'},403);
  const input=handoffConstanciaInput(await request.json().catch(()=>null));
  if (!input) return reply({error:'Revisa la referencia y confirma la comprobación.'},400);
  const result=await gate(request,input.caseKey);
  if (!result.ok) return result.response;
  const {context,access}=result;
  if (!await canRecord(input.caseKey,context,access)) return reply({error:'Tu perfil no puede registrar esta constancia.'},403);
  const saved=await context.supabase.rpc('motil_record_handoff_constancia_v1',{
    p_org:context.organizationId,p_actor:context.userId,p_case:input.caseKey,
    p_request:input.requestId,p_folio:input.folio,p_ref:input.reference,p_confirmed:true,
  });
  if (storageMissing(saved.error?.code)) return reply({error:'El registro de constancias aún no está habilitado.'},503);
  if (saved.error?.code==='42501') return reply({error:'Tu perfil no puede registrar esta constancia.'},403);
  if (saved.error?.code==='22023') return reply({error:input.caseKey==='com02'
    ?'El vale debe ser de Bodega Central, estar asociado a una OT abierta y no estar marcado como prueba.'
    :'No se pudo comprobar el vínculo de la factura 55 con la OC o la referencia no es válida.'},422);
  if (saved.error?.code==='23505') return reply({error:'Esta solicitud ya corresponde a otra referencia. Revisa e intenta de nuevo.'},409);
  if (saved.error||!saved.data) return reply({error:'No se pudo guardar la constancia. Reintenta sin cambiar la referencia.'},503);
  return reply({saved:true},201);
}
