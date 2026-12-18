export const dynamic='force-dynamic';
export const runtime='nodejs';

import {NextRequest,NextResponse} from 'next/server';
import {createHash} from 'node:crypto';
import {getOrganizationContext,type OrganizationSuccessContext} from '@/lib/api/organization-context';

const headers={'Cache-Control':'private, no-store'};
type Area='finance'|'engineering'|'legal';
const documentArea:Record<Area,string>={finance:'finanzas',engineering:'ingenieria',legal:'legal-contratos'};
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const period=(v:unknown):v is string=>typeof v==='string'&&/^(202[7-9]|20[3-9][0-9]|2100)-(0[1-9]|1[0-2])-01$/.test(v);
const digest=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const ref=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=500;
const integer=(v:unknown,signed=false):v is string=>typeof v==='string'&&(signed?/^-?\d{1,15}$/:/^\d{1,15}$/).test(v);
const fail=(error:string,status=400)=>NextResponse.json({error},{status,headers});
function rpcError(error:{code?:string}|null) {
  if(error?.code==='42501')return fail('Sin permiso para esta operación; el cierre oficial está bloqueado.',403);
  if(error?.code==='55000'||error?.code==='23505')return fail('Se modificó el cierre o sus fuentes. Actualiza antes de continuar.',409);
  if(['22023','22P02','22007','22008','23514'].includes(error?.code??''))return fail('Verifica período, presupuesto autorizado, asignación, montos y documentos requeridos.');
  return fail('El servicio de cierre mensual aún no está disponible.',503);
}
function workspace(context:OrganizationSuccessContext,month:string,project:string|null,close:string|null){
  return context.supabase.rpc('project_control_monthly_workspace_v1',{p_org:context.organizationId,p_actor:context.userId,p_period:month,p_project:project,p_close:close});
}
async function verifyDocument(context:OrganizationSuccessContext,area:Area,id:unknown):Promise<string|null>{
  if(!uuid(id))return null;
  const {data,error}=await context.supabase.from('document_intake_items').select('storage_bucket,storage_path,sha256,file_size_bytes')
    .eq('organization_id',context.organizationId).eq('id',id).eq('storage_bucket','document-intake').eq('area',documentArea[area])
    .in('status',['classified','linked']).maybeSingle();
  if(error||!data||Number(data.file_size_bytes)<1||Number(data.file_size_bytes)>20*1024*1024)return null;
  const bytes=await context.supabase.storage.from(data.storage_bucket).download(data.storage_path);
  if(bytes.error||!bytes.data||bytes.data.size!==Number(data.file_size_bytes))return null;
  const sha=createHash('sha256').update(new Uint8Array(await bytes.data.arrayBuffer())).digest('hex');
  return sha===data.sha256?sha:null;
}

export async function GET(request:NextRequest){
  const auth=await getOrganizationContext(request);
  if(!auth.ok)return auth.response;
  const month=request.nextUrl.searchParams.get('period'),project=request.nextUrl.searchParams.get('project'),close=request.nextUrl.searchParams.get('close');
  if(!period(month)||(project!==null&&!uuid(project))||(close!==null&&(!uuid(close)||!project)))return fail('Selecciona un período y proyecto válidos.');
  const {data,error}=await workspace(auth,month,project,close);
  if(error||!data)return rpcError(error);
  return NextResponse.json(data,{headers});
}

export async function POST(request:NextRequest){
  const auth=await getOrganizationContext(request);
  if(!auth.ok)return auth.response;
  if(Number(request.headers.get('content-length')??0)>32*1024)return fail('Solicitud demasiado grande.',413);
  const b=await request.json().catch(()=>null);
  if(!b||typeof b!=='object'||Array.isArray(b)||!period(b.period)||!uuid(b.project_id))return fail('Solicitud inválida.');
  if(!['start','finance','progress','submit','review'].includes(b.action))return fail('El cierre oficial está bloqueado.',403);
  if(b.action!=='start'&&!uuid(b.close_id))return fail('Selecciona una revisión.');
  const {data,error}=await workspace(auth,b.period,b.project_id,b.action==='start'?null:b.close_id);
  if(error||!data)return rpcError(error);
  const area=data.area as Area;
  if(!data.can_edit||!Object.hasOwn(documentArea,area))return fail('Solo lectura.',403);
  if(['start','finance','submit'].includes(b.action)&&area!=='finance')return fail('Operación reservada a Finanzas.',403);
  if(b.action==='progress'&&area!=='engineering')return fail('Operación reservada a Ingeniería.',403);
  const selected=data.selected;
  if(b.action!=='start'&&selected?.id!==b.close_id)return fail('La revisión seleccionada no existe.',409);
  if(['finance','progress','submit'].includes(b.action)&&(selected?.status!=='draft'||!uuid(b.edit_token)||selected.edit_token!==b.edit_token))return fail('El borrador cambió. Actualiza.',409);
  let payload:Record<string,unknown>;
  if(b.action==='start'){
    if(!uuid(b.request_id)||(b.base_close_id!==null&&!uuid(b.base_close_id)))return fail('Indica la revisión de origen.');
    payload={request_id:b.request_id,base_close_id:b.base_close_id};
  }else if(b.action==='finance'){
    if(!data.month_ended)return fail('Los saldos de cierre se registran una vez terminado el mes.');
    if(!integer(b.actual_month_clp,true)||!integer(b.actual_ytd_clp,true)||!integer(b.open_commitments_clp)||!ref(b.accounting_reference)||!ref(b.commitment_reference)
      ||(b.bridge_reference!==undefined&&(typeof b.bridge_reference!=='string'||b.bridge_reference.length>500))||b.no_overlap_confirmed!==true)return fail('Completa los montos conciliados y referencias; confirma que no hay doble contabilización.');
    const [accounting,commitment]=await Promise.all([verifyDocument(auth,'finance',b.accounting_document_id),verifyDocument(auth,'finance',b.commitment_document_id)]);
    if(!accounting||!commitment)return fail('El respaldo contable o de compromisos no está disponible o no coincide con sus bytes almacenados.',409);
    payload={close_id:b.close_id,edit_token:b.edit_token,finance:{
      actual_month_clp:b.actual_month_clp,actual_ytd_clp:b.actual_ytd_clp,open_commitments_clp:b.open_commitments_clp,
      accounting_document_id:b.accounting_document_id,accounting_sha256:accounting,accounting_reference:b.accounting_reference.trim(),
      commitment_document_id:b.commitment_document_id,commitment_sha256:commitment,commitment_reference:b.commitment_reference.trim(),
      bridge_reference:b.bridge_reference??'',no_overlap_confirmed:true,
    }};
  }else if(b.action==='progress'){
    if(typeof b.progress_pct!=='string'||!/^\d{1,3}(\.\d{1,2})?$/.test(b.progress_pct)||Number(b.progress_pct)>100||
      typeof b.observed_on!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(b.observed_on)||!ref(b.reference))return fail('Registra avance 0–100 %, fecha y referencia.');
    const source=await verifyDocument(auth,'engineering',b.document_id);
    if(!source)return fail('El respaldo de Ingeniería no coincide con sus bytes almacenados.',409);
    payload={close_id:b.close_id,edit_token:b.edit_token,progress_pct:b.progress_pct,observed_on:b.observed_on,reference:b.reference.trim(),document_id:b.document_id,document_sha256:source};
  }else if(b.action==='submit'){
    if(!data.month_ended||!digest(b.expected_digest)||data.live_digest!==b.expected_digest)return fail('El período no ha terminado o las fuentes cambiaron. Actualiza.',409);
    const d=data.detail;
    if(!d?.budget||d.annual_allocated_clp==null||!d.finance||!d.progress)return fail('Requiere presupuesto autorizado y asignación, montos conciliados y avance respaldado.');
    // Recheck private bytes at the moment the reviewed snapshot is frozen.
    const docs:Array<[Area,unknown,unknown]>=[
      ['finance',d.budget.source_document_id,d.budget.source_sha256],
      ['finance',d.budget.approval_document_id,d.budget.approval_evidence_sha256],
      ['finance',d.finance.accounting_document_id,d.finance.accounting_sha256],
      ['finance',d.finance.commitment_document_id,d.finance.commitment_sha256],
      ['engineering',d.progress.source_document_id,d.progress.source_sha256],
    ];
    for(const [docArea,id,expected] of docs){
      if(typeof expected!=='string'||await verifyDocument(auth,docArea,id)!==expected)return fail('Uno de los respaldos cambió o dejó de estar disponible. No se envió a revisión.',409);
    }
    payload={close_id:b.close_id,edit_token:b.edit_token,expected_digest:b.expected_digest};
  }else{
    if(selected?.status!=='review'||!digest(b.snapshot_digest)||selected.snapshot_digest!==b.snapshot_digest||!['accepted','returned'].includes(b.decision)||!ref(b.reference))return fail('Selecciona una decisión y referencia para esta revisión.');
    let sha=null;
    if(b.decision==='accepted'||b.document_id){
      sha=await verifyDocument(auth,area,b.document_id);
      if(!sha)return fail('Se requiere el respaldo documentado del área.',409);
    }
    payload={close_id:b.close_id,snapshot_digest:b.snapshot_digest,decision:b.decision,reference:b.reference.trim(),document_id:b.document_id||null,document_sha256:sha};
  }
  const result=await auth.supabase.rpc('project_control_monthly_mutate_v1',{p_org:auth.organizationId,p_actor:auth.userId,p_period:b.period,p_project:b.project_id,p_action:b.action,p_payload:payload});
  if(result.error||!result.data)return rpcError(result.error);
  return NextResponse.json({close_id:result.data,official_close_enabled:false},{headers});
}
