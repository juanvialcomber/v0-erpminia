import 'server-only';
import type {NextRequest} from 'next/server';
import type {OrganizationSuccessContext} from '@/lib/api/organization-context';
import {requireDocumentModuleAccess} from '@/lib/api/document-module-access';
import {exceptionRuleForReference} from './operational-exceptions.mjs';
import {documentModulesForArea,documentSearchPattern,documentVersion,type GanttDocumentKey} from './gantt-document-evidence.mjs';

const documentBucket='module-documents';
const signedUrlLifetimeSeconds=60;
const pageSize=20;
type DocumentResult<T>={ok:true;value:T}|{ok:false;status:number;error:string};
const fail=(status:number,error:string):DocumentResult<never>=>({ok:false,status,error});
const valid=<T,>(value:T):DocumentResult<T>=>({ok:true,value});
export const isGanttReviewer=(role:string|undefined)=>role==='admin'||role==='superadmin';

export async function getClosedGanttArea(ctx:OrganizationSuccessContext,id:string){
  const task=await ctx.supabase.from('motil_operational_commitments')
    .select('id,source_reference,status').eq('organization_id',ctx.organizationId).eq('id',id).maybeSingle();
  if(task.error)return fail(503,'No se pudo comprobar el compromiso.');
  const area=exceptionRuleForReference(task.data?.source_reference??'')?.[1];
  if(!area||task.data?.status!=='done')return fail(409,'El cierre no está disponible para revisión.');
  return valid(area);
}

async function allowedModules(request:NextRequest,ctx:OrganizationSuccessContext,area:string){
  return (await Promise.all(documentModulesForArea(area).map(async module=>{
    const access=await requireDocumentModuleAccess(request,module);
    return access.authorized&&access.organizationId===ctx.organizationId?module:null;
  }))).filter((module):module is string=>module!==null);
}

function activeDocuments(ctx:OrganizationSuccessContext,modules:string[]){
  return ctx.supabase.from('module_documents').select('id,document_name,category,version,file_path')
    .eq('organization_id',ctx.organizationId).in('module',modules).eq('is_active',true)
    .is('deleted_at',null).not('file_path','is',null).neq('file_path','');
}

export async function listGanttDocuments(request:NextRequest,ctx:OrganizationSuccessContext,area:string,search:string,offset:number){
  if(!documentModulesForArea(area).length)return valid({available:false,documents:[],nextOffset:null});
  const modules=await allowedModules(request,ctx,area);
  if(!modules.length)return fail(403,'No tienes acceso a los documentos de esta área.');
  let query=activeDocuments(ctx,modules);
  if(search)query=query.ilike('document_name',documentSearchPattern(search));
  const result=await query.order('document_name').order('id').range(offset,offset+pageSize);
  if(result.error)return fail(503,'No se pudieron consultar los documentos del área.');
  const rows=result.data??[];
  return valid({
    available:true,
    documents:rows.slice(0,pageSize).map(doc=>({id:String(doc.id),name:String(doc.document_name),category:String(doc.category??''),version:documentVersion(doc.version)})),
    nextOffset:rows.length>pageSize?offset+pageSize:null,
  });
}

async function resolveGanttDocument(request:NextRequest,ctx:OrganizationSuccessContext,area:string,key:GanttDocumentKey){
  const modules=await allowedModules(request,ctx,area);
  if(!modules.length)return fail(403,'No tienes acceso a los documentos de esta área.');
  const doc=await activeDocuments(ctx,modules).eq('id',key.id).maybeSingle();
  if(doc.error)return fail(503,'No se pudo comprobar el respaldo documental.');
  if(!doc.data?.file_path||documentVersion(doc.data.version)!==key.version)
    return fail(404,'El documento o la versión seleccionada ya no está disponible para esta área.');
  const storage=ctx.supabase.storage.from(documentBucket);
  const path=String(doc.data.file_path);
  const object=await storage.info(path);
  if(object.error||!object.data)return fail(503,'No se pudo comprobar el archivo en Storage.');
  return valid({storage,path});
}

export async function verifyGanttDocument(request:NextRequest,ctx:OrganizationSuccessContext,area:string,key:GanttDocumentKey){
  const document=await resolveGanttDocument(request,ctx,area,key);
  return document.ok?valid(true):document;
}

export async function openGanttDocument(request:NextRequest,ctx:OrganizationSuccessContext,area:string,key:GanttDocumentKey){
  const document=await resolveGanttDocument(request,ctx,area,key);
  if(!document.ok)return document;
  const {storage,path}=document.value;
  const signed=await storage.createSignedUrl(path,signedUrlLifetimeSeconds,{download:true});
  if(signed.error||!signed.data?.signedUrl)return fail(503,'No se pudo comprobar el archivo en Storage.');
  return valid(signed.data.signedUrl);
}
