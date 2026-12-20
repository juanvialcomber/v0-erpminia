export const dynamic='force-dynamic';
export const runtime='nodejs';
import {NextRequest,NextResponse} from 'next/server';
import {createHash} from 'node:crypto';
import {getOrganizationContext,type OrganizationSuccessContext} from '@/lib/api/organization-context';

const headers={'Cache-Control':'private, no-store'};
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const period=(v:unknown):v is string=>typeof v==='string'&&/^(2019|20[2-9][0-9]|2100)-(0[1-9]|1[0-2])-01$/.test(v);
const kind=(v:unknown):v is string=>typeof v==='string'&&['accounting','invoice','order','asset_cost'].includes(v);
const fail=(error:string,status=400)=>NextResponse.json({error},{status,headers});
function rpcError(error:{code?:string}|null){
  if(error?.code==='42501')return fail('Sin permiso o imputación definitiva bloqueada.',403);
  if(error?.code==='55000'||error?.code==='23505')return fail('Cambió la fuente o una revisión. Actualiza antes de continuar.',409);
  if(['22023','22P02','22007','22008','23514'].includes(error?.code??''))return fail('Verifica período, registro y respaldo.');
  return fail('La conciliación por proyecto aún no está disponible.',503);
}
function workspace(context:OrganizationSuccessContext,month:string,source:string,project:string|null,filter:string,offset:number,limit:number){
  return context.supabase.rpc('project_control_recon_workspace_v1',{p_org:context.organizationId,p_actor:context.userId,p_period:month,p_kind:source,p_project:project,p_filter:filter,p_offset:offset,p_limit:limit});
}
async function verifyDocument(context:OrganizationSuccessContext,id:string):Promise<string|null>{
  const {data,error}=await context.supabase.from('document_intake_items').select('storage_bucket,storage_path,sha256,file_size_bytes')
    .eq('organization_id',context.organizationId).eq('id',id).eq('storage_bucket','document-intake').eq('area','finanzas')
    .in('status',['classified','linked']).maybeSingle();
  if(error||!data||Number(data.file_size_bytes)<1||Number(data.file_size_bytes)>20*1024*1024)return null;
  const bytes=await context.supabase.storage.from(data.storage_bucket).download(data.storage_path);
  if(bytes.error||!bytes.data||bytes.data.size!==Number(data.file_size_bytes))return null;
  const sha=createHash('sha256').update(new Uint8Array(await bytes.data.arrayBuffer())).digest('hex');
  return sha===data.sha256?sha:null;
}
export async function GET(request:NextRequest){
  const auth=await getOrganizationContext(request);if(!auth.ok)return auth.response;
  const q=request.nextUrl.searchParams,m=q.get('period'),k=q.get('kind'),p=q.get('project'),f=q.get('filter')??'all',o=q.get('offset')??'0';
  if(!period(m)||!kind(k)||(p!==null&&!uuid(p))||!['all','pending','eligible','stale','reviewed'].includes(f)||!/^\d{1,6}$/.test(o)||Number(o)>100000)return fail('Filtros inválidos.');
  const {data,error}=await workspace(auth,m,k,p,f,Number(o),50);
  if(error||!data)return rpcError(error);
  return NextResponse.json(data,{headers});
}
export async function POST(request:NextRequest){
  const auth=await getOrganizationContext(request);if(!auth.ok)return auth.response;
  if(Number(request.headers.get('content-length')??0)>16*1024)return fail('Solicitud demasiado grande.',413);
  const raw=await request.text();if(raw.length>16*1024)return fail('Solicitud demasiado grande.',413);
  let b;try{b=JSON.parse(raw)}catch{return fail('Solicitud inválida.')}
  if(!b||typeof b!=='object'||Array.isArray(b)||!period(b.period)||!kind(b.kind))return fail('Solicitud inválida.');
  if(!['observed','returned'].includes(b.decision)||Object.hasOwn(b,'project_id')||Object.hasOwn(b,'accounting_cost'))return fail('Solo observaciones y excepciones; imputación definitiva bloqueada.',403);
  if(!(b.kind==='asset_cost'?typeof b.record_key==='string'&&/^\d{1,20}$/.test(b.record_key):uuid(b.record_key))||
    typeof b.line_key!=='string'||b.line_key.length>120||typeof b.fingerprint!=='string'||!(/^[a-f0-9]{32}$/.test(b.fingerprint))||
    (b.expected_review_id!==null&&!uuid(b.expected_review_id))||typeof b.reference!=='string'||b.reference.trim().length<1||b.reference.trim().length>500||
    (b.document_id!==null&&!uuid(b.document_id)))return fail('Selecciona el registro, referencia y respaldo válidos.');
  const {data,error}=await workspace(auth,b.period,b.kind,null,'all',0,1);
  if(error||!data)return rpcError(error);
  if(!data.can_edit||data.assignment_enabled!==false)return fail('Solo lectura.',403);
  let sha=null;
  if(b.document_id){sha=await verifyDocument(auth,b.document_id);if(!sha)return fail('El respaldo de Finanzas no coincide con sus bytes almacenados.',409);}
  const result=await auth.supabase.rpc('project_control_recon_review_v1',{p_org:auth.organizationId,p_actor:auth.userId,p_period:b.period,p_kind:b.kind,p_record:b.record_key,p_line:b.line_key,
    p_payload:{fingerprint:b.fingerprint,expected_review_id:b.expected_review_id,decision:b.decision,reference:b.reference.trim(),document_id:b.document_id,document_sha256:sha}});
  if(result.error||!result.data)return rpcError(result.error);
  return NextResponse.json({review_id:result.data,assignment_enabled:false,official_close_enabled:false},{headers});
}
