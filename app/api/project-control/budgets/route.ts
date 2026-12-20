export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { getOrganizationContext, type OrganizationSuccessContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { previewWorkbook } from '@/lib/project-control/budget-workbook';

const headers = { 'Cache-Control': 'private, no-store' };
const uuid = (value: unknown): value is string => typeof value==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const validYear=(year:number)=>Number.isInteger(year)&&year>=2027&&year<=2100;
const fail=(error:string,status=400)=>NextResponse.json({error},{status,headers});
const hash=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');

function rpcError(error: {code?:string} | null) {
  if (error?.code==='42501') return fail('Sin permiso para esta operación presupuestaria.',403);
  if (error?.code==='55000' || error?.code==='23505') return fail('La versión cambió o ya existe. Actualiza antes de continuar.',409);
  if (error?.code==='22023' || error?.code==='22P02' || error?.code==='22007' || error?.code==='22008') return fail('Revisa los montos, referencias, versión y respaldos. La operación no fue registrada.');
  return fail('El servicio presupuestario aún no está disponible.',503);
}

async function access(request:NextRequest,write:boolean):Promise<{context:OrganizationSuccessContext;response?:never}|{context?:never;response:NextResponse}> {
  const guard=await requireModuleAccess(request,MODULE_KEYS.FIN_FINANZAS,write);
  if (!guard.authorized) return {response:guard.response};
  const context=await getOrganizationContext(request);
  if (!context.ok) return {response:context.response};
  if (guard.user.id!==context.userId || guard.organizationId!==context.organizationId) return {response:fail('Identidad o empresa no válida.',403)};
  return {context};
}

async function workspace(context:OrganizationSuccessContext,year:number,version:string|null) {
  return context.supabase.rpc('project_control_budget_workspace_v1',{
    p_org:context.organizationId,p_actor:context.userId,p_year:year,p_version:version,
  });
}

export async function GET(request:NextRequest) {
  const a=await access(request,false);
  if (!a.context) return a.response;
  const year=Number(request.nextUrl.searchParams.get('year')??'2027');
  const version=request.nextUrl.searchParams.get('version');
  if (!validYear(year)||(version!==null&&!uuid(version))) return fail('Año o versión inválidos.');
  const {data,error}=await workspace(a.context,year,version);
  if (error || !data) return rpcError(error);
  return NextResponse.json(data,{headers});
}

// Check actual private object bytes, not merely a user-supplied intake hash.
async function verifiedDocument(context:OrganizationSuccessContext,id:string) {
  const {data,error}=await context.supabase.from('document_intake_items')
    .select('storage_bucket,storage_path,sha256,file_size_bytes')
    .eq('organization_id',context.organizationId).eq('id',id).eq('area','finanzas')
    .eq('storage_bucket','document-intake').in('status',['classified','linked']).maybeSingle();
  if (error || !data || Number(data.file_size_bytes)<=0 || Number(data.file_size_bytes)>20*1024*1024) return null;
  const file=await context.supabase.storage.from(data.storage_bucket).download(data.storage_path);
  if (file.error || !file.data || file.data.size!==Number(data.file_size_bytes)) return null;
  const digest=hash(new Uint8Array(await file.data.arrayBuffer()));
  return digest===data.sha256?digest:null;
}

export async function POST(request:NextRequest) {
  const a=await access(request,true);
  if (!a.context) return a.response;
  const context=a.context;
  const type=request.headers.get('content-type')??'';
  let year:number, action:string, payload:Record<string,unknown>;
  if (Number(request.headers.get('content-length')??0)>3*1024*1024) return fail('Solicitud demasiado grande.',413);
  if (type.includes('multipart/form-data')) {
    const form=await request.formData().catch(()=>null);
    if (!form) return fail('Archivo inválido.');
    year=Number(form.get('year')); action=String(form.get('action')??'');
    const file=form.get('file');
    if (!validYear(year)||!['preview','create'].includes(action)||!(file instanceof File)||!file.name.toLowerCase().endsWith('.xlsx')||file.name.length>255||file.size>2*1024*1024) return fail('Selecciona un archivo XLSX de hasta 2 MB.');
    const {data,error}=await workspace(context,year,null);
    if (error||!data) return rpcError(error);
    if (!data.can_edit) return fail('Solo lectura.',403);
    const bytes=new Uint8Array(await file.arrayBuffer());
    let preview;
    try { preview=previewWorkbook(await import('xlsx') as unknown as Parameters<typeof previewWorkbook>[0],bytes,year,data.centers); }
    catch (error) { return fail(error instanceof Error ? error.message : 'No fue posible leer el Excel.'); }
    if (action==='preview') return NextResponse.json(preview,{headers});
    if (preview.errors.length) return NextResponse.json({error:'El Excel contiene errores.',...preview},{status:400,headers});
    const requestId=form.get('request_id'),base=form.get('base_version_id'),reference=String(form.get('reference')??'').trim();
    if (!uuid(requestId)||(base!==null&&base!==''&&!uuid(base))||!reference||reference.length>500) return fail('Completa la referencia y versión de origen.');
    payload={request_id:requestId,base_version_id:base||null,reference,source_file_name:file.name,source_sha256:hash(bytes),lines:preview.lines};
  } else if (type.includes('application/json')) {
    const body=await request.json().catch(()=>null);
    if (!body||typeof body!=='object'||Array.isArray(body)) return fail('Solicitud inválida.');
    year=Number(body.year);action=String(body.action??'');
    const reference=typeof body.reference==='string'?body.reference.trim():'';
    if (!validYear(year)||!uuid(body.version_id)||!reference||reference.length>500) return fail('Selecciona versión y referencia.');
    if (action==='allocate') {
      if (!uuid(body.line_id)||!uuid(body.project_id)||typeof body.amount_clp!=='string'||!/^\d{1,15}$/.test(body.amount_clp)) return fail('Selecciona partida, proyecto y monto entero en CLP.');
      if (body.expected_amount!==null&&(typeof body.expected_amount!=='string'||!/^\d{1,15}$/.test(body.expected_amount))) return fail('Actualiza la asignación antes de continuar.');
      payload={version_id:body.version_id,line_id:body.line_id,project_id:body.project_id,amount_clp:body.amount_clp,expected_amount:body.expected_amount,reference};
    } else if (action==='record_approval') {
      if (!['gerencia','directorio'].includes(body.authority)||typeof body.decision_date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(body.decision_date)
        ||typeof body.expected_revision!=='string'||! /^[a-f0-9]{32}$/.test(body.expected_revision)||body.external_approval_confirmed!==true||!uuid(body.source_document_id)||!uuid(body.approval_document_id)||body.source_document_id===body.approval_document_id) return fail('Identifica la autoridad, fecha, archivo fuente y respaldo de autorización.');
      const {data,error}=await workspace(context,year,body.version_id);
      if (error||!data) return rpcError(error);
      if (!data.can_edit) return fail('Solo lectura.',403);
      const selected=data.versions?.find((v:{id:string})=>v.id===body.version_id);
      if (!selected||selected.status!=='draft') return fail('Solo se puede registrar autorización sobre un borrador.',409);
      const [source,evidence]=await Promise.all([verifiedDocument(context,body.source_document_id),verifiedDocument(context,body.approval_document_id)]);
      if (!source||source!==selected.source_sha256||!evidence||source===evidence) return fail('El respaldo o Excel no coincide con sus bytes almacenados. No se registró la autorización.',409);
      payload={version_id:body.version_id,authority:body.authority,decision_date:body.decision_date,source_document_id:body.source_document_id,approval_document_id:body.approval_document_id,reference,external_approval_confirmed:true,expected_revision:body.expected_revision,verified_source_sha256:source,verified_approval_sha256:evidence};
    } else return fail('Acción no admitida.');
  } else return fail('Formato de solicitud no admitido.');
  const {data,error}=await context.supabase.rpc('project_control_budget_mutate_v1',{p_org:context.organizationId,p_actor:context.userId,p_year:year,p_action:action,p_payload:payload});
  if (error||!data) return rpcError(error);
  return NextResponse.json({version_id:data},{headers});
}
