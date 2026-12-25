import {createHash} from 'node:crypto';
import {NextRequest,NextResponse} from 'next/server';
import {getOrganizationContext,type OrganizationSuccessContext} from '@/lib/api/organization-context';
import {getUserModuleAccess,isAdminRole,MODULE_KEYS} from '@/lib/api/module-access';
import {currentChileDate} from '@/lib/production/engineering-plan-period.mjs';
import {SERVICE_ACTA_BUCKET,SERVICE_ACTA_MAX,serviceConformityInput,serviceEnrollment,serviceHandoff,type ServiceOutcome} from '@/lib/procurement/service-conformity.mjs';

export const dynamic='force-dynamic';
export const runtime='nodejs';
const headers={'Cache-Control':'private, no-store'};
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers});
const absent=(code?:string)=>['42P01','42883','PGRST202','PGRST205'].includes(code??'');

async function load(context:OrganizationSuccessContext) {
  const org=context.organizationId,actor=context.userId,db=context.supabase;
  const [actorProfile,matrix,pilot]=await Promise.all([
    db.from('profiles').select('id').eq('id',actor).eq('organization_id',org).eq('status','active').maybeSingle(),
    getUserModuleAccess(actor),
    db.from('motil_service_pilot_v1').select('order_id,receiver_id').eq('organization_id',org).maybeSingle(),
  ]);
  if(actorProfile.error||!actorProfile.data)return {ok:false as const,response:reply({error:'Perfil no disponible.'},403)};
  const admin=isAdminRole(context.role);
  const read=(key:keyof typeof MODULE_KEYS)=>['ED','LEC'].includes(matrix.access[MODULE_KEYS[key]]??'');
  const canEnroll=admin||matrix.access[MODULE_KEYS.FIN_COMPRAS]==='ED';
  const canRead=admin||read('FIN_COMPRAS')||read('FIN_FINANZAS');
  const engineering=read('PROD_TOPOGRAFIA');
  const legal=read('LEGAL_CONTRATOS');
  const assigned=pilot.data?.receiver_id===actor;
  if(!canRead&&!engineering&&!legal&&!assigned)
    return {ok:false as const,response:reply({error:'No tienes acceso a este traspaso.'},403)};
  if(absent(pilot.error?.code))
    return {ok:false as const,response:reply({available:false,canEnroll:false,canRecord:false,pilot:null})};
  if(pilot.error)return {ok:false as const,response:reply({error:'No se pudo consultar la conformidad.'},503)};
  if(!pilot.data) {
    if(!canRead&&!engineering)return {ok:false as const,response:reply({error:'No hay un caso disponible para tu perfil.'},403)};
    return {ok:true as const,canEnroll,canRecord:false,pilot:null,latest:null,view:null};
  }

  const pilotOrder=pilot.data.order_id;
  const [order,receiver,latest]=await Promise.all([
    db.from('procurement_operational_orders').select('id,order_number,status,issued_at,intake:procurement_intake_requests!inner(organization_id,evidence_scope)')
      .eq('id',pilotOrder).eq('organization_id',org).eq('intake.organization_id',org).eq('intake.evidence_scope','operational').maybeSingle(),
    db.from('profiles').select('full_name,first_name,last_name,status').eq('id',pilot.data.receiver_id).eq('organization_id',org).maybeSingle(),
    db.from('motil_service_conformity_v1').select('id,outcome,reviewed_on,detail,contractual,object_path,created_at')
      .eq('organization_id',org).eq('order_id',pilotOrder).order('sequence',{ascending:false}).limit(1).maybeSingle(),
  ]);
  if(order.error||receiver.error||latest.error||!order.data||!receiver.data)
    return {ok:false as const,response:reply({error:'El vínculo de la OC no se pudo verificar.'},503)};
  if(!assigned&&!canRead&&!(legal&&latest.data?.outcome==='observed'&&latest.data?.contractual===true))
    return {ok:false as const,response:reply({error:'No hay un caso disponible para tu perfil.'},403)};
  const name=receiver.data.full_name?.trim()||[receiver.data.first_name,receiver.data.last_name].filter(Boolean).join(' ')||'Área solicitante';
  const row=latest.data, open=order.data.status==='issued';
  const issuedOn=order.data.issued_at?new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Santiago',dateStyle:'short'}).format(new Date(order.data.issued_at)):null;
  return {ok:true as const,canEnroll:false,canRecord:assigned&&open&&receiver.data.status==='active',
    pilot:pilot.data,latest:row,
    view:{orderId:pilotOrder,orderNumber:order.data.order_number,receiverName:name,open,issuedOn,
      action:serviceHandoff((row?.outcome??null) as ServiceOutcome|null,row?.contractual===true,name),
      latest:row?{id:row.id,outcome:row.outcome,reviewedOn:row.reviewed_on,detail:row.detail,contractual:row.contractual,recordedAt:row.created_at}:null}};
}

export async function GET(request:NextRequest) {
  const context=await getOrganizationContext(request);
  if(!context.ok)return context.response;
  const state=await load(context);
  if(!state.ok)return state.response;

  const docs=request.nextUrl.searchParams.getAll('acta');
  if(docs.length) {
    if(docs.length!==1||!state.latest||docs[0]!==state.latest.id)return reply({error:'Acta vigente no encontrada.'},404);
    const object=await context.supabase.storage.from(SERVICE_ACTA_BUCKET).download(state.latest.object_path);
    if(object.error||!object.data)return reply({error:'El PDF no está disponible. No se pudo verificar su respaldo.'},503);
    return new NextResponse(object.data,{headers:{...headers,'Content-Type':'application/pdf',
      'Content-Disposition':'attachment; filename="acta-conformidad.pdf"','X-Content-Type-Options':'nosniff','Content-Security-Policy':'sandbox'}});
  }
  return reply({available:true,canEnroll:state.canEnroll,canRecord:state.canRecord,pilot:state.view});
}

const known:Record<string,string>={
  service_pilot_already_selected:'Ya hay una OC activa en el piloto.',
  service_order_not_unique_or_operational:'La OC debe existir una sola vez en MOTIL, estar emitida y ser operacional.',
  service_order_ineligible:'La OC requiere un solicitante activo, líneas, y no puede tener recepciones físicas previas ni una factura aprobada.',
  service_version_conflict:'La conformidad cambió. Actualiza el expediente antes de guardar.',
  service_request_conflict:'Este intento ya corresponde a otros datos. Actualiza el expediente.',
  service_conformity_invalid:'Revisa la fecha, el resultado y el acta PDF.',
  service_evidence_missing:'No se encontró el PDF; no se registró la conformidad.',
};
function failure(error:{code?:string;message:string}) {
  if(absent(error.code))return reply({error:'La conformidad de servicios aún no está habilitada.'},503);
  if(error.code==='42501')return reply({error:'Tu perfil no puede registrar este cambio.'},403);
  return reply({error:known[error.message]||'No se pudo confirmar el registro. Revisa el expediente antes de reintentar.'},
    error.code==='23505'?409:error.code==='22023'?422:503);
}

export async function POST(request:NextRequest) {
  const origin=request.headers.get('origin');
  if(origin&&origin!==request.nextUrl.origin)return reply({error:'Origen no permitido.'},403);
  const context=await getOrganizationContext(request);
  if(!context.ok)return context.response;
  const state=await load(context);
  if(!state.ok)return state.response.status===200?reply({error:'La conformidad de servicios aún no está habilitada.'},503):state.response;
  const db=context.supabase,org=context.organizationId,actor=context.userId;
  const contentType=request.headers.get('content-type')??'';
  if(contentType.startsWith('application/json')) {
    if(!state.canEnroll&&!state.pilot)return reply({error:'Solo Compras puede activar la OC de servicio.'},403);
    const input=serviceEnrollment(await request.json().catch(()=>null));
    if(!input)return reply({error:'Indica la OC exacta y declara que corresponde solo a servicios.'},400);
    const result=await db.rpc('motil_enroll_service_order_v1',{
      p_org:org,p_actor:actor,p_order_number:input.orderNumber,p_service_only:true,
    });
    if(result.error)return failure(result.error);
    return reply({saved:true},201);
  }
  if(!contentType.startsWith('multipart/form-data'))return reply({error:'Formato no válido.'},415);
  if(!state.canRecord||!state.pilot)return reply({error:'Solo el solicitante asignado puede registrar la conformidad.'},403);
  const length=Number(request.headers.get('content-length'));
  if(length>SERVICE_ACTA_MAX+65536)return reply({error:'Adjunta un PDF de hasta 4 MB.'},413);
  const form=await request.formData().catch(()=>null);
  const input=form&&serviceConformityInput(form,currentChileDate());
  const file=form?.get('acta');
  if(!input||input.orderId!==state.pilot.order_id||!(file instanceof File)||file.type!=='application/pdf'||file.size<8||file.size>SERVICE_ACTA_MAX)
    return reply({error:'Confirma el resultado, la fecha y el acta PDF de hasta 4 MB.'},400);
  const bytes=Buffer.from(await file.arrayBuffer());
  if(bytes.subarray(0,5).toString('ascii')!=='%PDF-')return reply({error:'El archivo no es un PDF válido.'},400);
  const path=[org,input.orderId,actor,input.requestId+'-'+createHash('sha256').update(bytes).digest('hex')+'.pdf'].join('/');
  const storage=db.storage.from(SERVICE_ACTA_BUCKET);
  const upload=await storage.upload(path,bytes,{contentType:'application/pdf',cacheControl:'0',upsert:false});
  if(upload.error&&!['409','Duplicate','ResourceAlreadyExists'].includes(String(upload.error.statusCode??upload.error.status??'')))
    return reply({error:'No se confirmó la carga del PDF. No se guardó la conformidad.'},503);
  const saved=await db.rpc('motil_record_service_conformity_v1',{
    p_org:org,p_actor:actor,p_order:input.orderId,p_request:input.requestId,p_previous:input.previousId,
    p_outcome:input.outcome,p_reviewed_on:input.reviewedOn,p_detail:input.detail,p_contractual:input.contractual,p_object_path:path,p_confirmed:true,
  });
  // Never remove an object after an ambiguous RPC result: an idempotent
  // concurrent request could have registered it. Unlinked files stay private.
  if(saved.error)return failure(saved.error);
  return reply({saved:true},201);
}
