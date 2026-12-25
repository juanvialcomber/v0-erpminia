export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { requireAdmin } from '@/lib/api/guard';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { parseDispatchReview, summarizeDispatchReview } from '@/lib/production/dispatch-document-review.mjs';

const headers = {'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const fail = (error:string,status:number) => NextResponse.json({error},{status,headers});
const maxBytes = 128 * 1024;
const id = /^[a-f0-9]{64}$/;
const hash = (value:Uint8Array) => createHash('sha256').update(value).digest('hex');
const bucket = 'document-intake';

async function access(request:NextRequest, write:boolean){
  const scope = await getOrganizationContext(request);
  if(!scope.ok) return {response:scope.response};
  const admin = await requireAdmin(request);
  if(!admin.authorized || admin.user?.id!==scope.userId || admin.organizationId!==scope.organizationId)
    return {response:fail('El archivo guardado requiere un administrador de la empresa.',403)};
  const moduleAccess = await requireModuleAccess(request,MODULE_KEYS.PROD_OPERACIONES,write);
  if(!moduleAccess.authorized || moduleAccess.user.id!==scope.userId || moduleAccess.organizationId!==scope.organizationId)
    return {response:fail('Sin acceso a los cotejos de Producción.',403)};
  const dir = `despacho-cotejos-v1/${scope.organizationId}`;
  return {store:scope.supabase.storage.from(bucket),dir,scope};
}

export async function GET(request:NextRequest){
  const a=await access(request,false);
  if(!a.store||!a.scope)return a.response??fail('Sin acceso.',403);
  const requested=request.nextUrl.searchParams.get('id');
  const summaryOnly=request.nextUrl.searchParams.get('summary')==='1';
  if(summaryOnly&&requested!==null)return fail('Consulta de cotejo ambigua.',400);
  if(requested===null){
    const {data,error}=await a.store.list(a.dir,{limit:21,sortBy:{column:'created_at',order:'desc'}});
    if(error)return fail('No se pudo consultar el archivo de cotejos.',503);
    const objects=(data??[]).filter(o=>o.name.endsWith('.json')&&id.test(o.name.slice(0,-5)));
    if(summaryOnly){
      if(!Array.isArray(data))return fail('No se pudo consultar el archivo de cotejos.',503);
      const latest=objects[0];
      if(!latest){
        if(data.length===21)return fail('No se pudo determinar el último cotejo guardado.',503);
        return NextResponse.json({summary:null},{headers});
      }
      const outcome=await readStoredDispatch(a.store,`${a.dir}/${latest.name}`,latest.name.slice(0,-5));
      if(!outcome.ok)return fail(outcome.error,outcome.status);
      return NextResponse.json({summary:summarizeDispatchReview(outcome.review)},{headers});
    }
    const edit=await requireModuleAccess(request,MODULE_KEYS.PROD_OPERACIONES,true);
    const canSave=edit.authorized&&edit.user.id===a.scope.userId&&edit.organizationId===a.scope.organizationId;
    return NextResponse.json({canSave,documents:objects.slice(0,20).map(o=>({id:o.name.slice(0,-5),createdAt:o.created_at})),
      more:objects.length>20},{headers});
  }
  if(!id.test(requested))return fail('Cotejo inválido.',400);
  const outcome=await readStoredDispatch(a.store,`${a.dir}/${requested}.json`,requested);
  if(!outcome.ok)return fail(outcome.error,outcome.status);
  return NextResponse.json({document:outcome.document},{headers});
}

async function readStoredDispatch(store:NonNullable<Awaited<ReturnType<typeof access>>['store']>, path:string, expected:string){
  const {data,error}=await store.download(path);
  if(error||!data)return {ok:false,error:'Cotejo no disponible.',status:404} as const;
  if(!data.size||data.size>maxBytes)return {ok:false,error:'Cotejo no válido.',status:422} as const;
  try{
    const bytes=new Uint8Array(await data.arrayBuffer());
    if(hash(bytes)!==expected)return {ok:false,error:'El archivo no coincide con el original registrado.',status:409} as const;
    const document=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    return {ok:true,document,review:parseDispatchReview(document)} as const;
  }catch{return {ok:false,error:'No se pudo validar el cotejo guardado.',status:422} as const;}
}

export async function POST(request:NextRequest){
  const a=await access(request,true);
  if(!a.store||!a.scope)return a.response??fail('Sin acceso.',403);
  if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
    return fail('Selecciona un archivo de cotejo JSON.',415);
  if(Number(request.headers.get('content-length')??0)>maxBytes)return fail('El archivo supera 128 KB.',413);
  let bytes:Uint8Array;
  try{
    const chunks:Uint8Array[]=[];
    const reader=request.body?.getReader();
    if(!reader)return fail('Cotejo vacío.',400);
    let length=0;
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      length+=value.byteLength;
      if(length>maxBytes){await reader.cancel();return fail('El archivo supera 128 KB.',413);}
      chunks.push(value);
    }
    const raw=new Uint8Array(length);
    let offset=0;
    for(const chunk of chunks){raw.set(chunk,offset);offset+=chunk.length;}
    const review=parseDispatchReview(new TextDecoder('utf-8',{fatal:true}).decode(raw));
    const {rows,...meta}=review;
    // Persist only known evidence fields, not arbitrary properties, approval claims or the email.
    const document=JSON.stringify({format:'motil-despacho-cotejo-v1',...meta,
      rows:rows.map(({date,lot,sourceRow,originWetKg,destinationWetKg})=>({date,lot,sourceRow,originWetKg,destinationWetKg}))});
    bytes=new TextEncoder().encode(document);
    if(bytes.byteLength>maxBytes)return fail('El cotejo supera 128 KB.',413);
  }catch{return fail('El cotejo no se guardó: revisa su formato y duplicados.',422);}
  const key=hash(bytes);
  const path=`${a.dir}/${key}.json`;
  const uploaded=await a.store.upload(path,bytes,{contentType:'application/json',upsert:false});
  if(uploaded.error){
    const found=await a.store.download(path);
    if(found.error||!found.data||found.data.size!==bytes.byteLength||
       hash(new Uint8Array(await found.data.arrayBuffer()))!==key)
      return fail('No se pudo guardar el cotejo.',503);
    return NextResponse.json({id:key,existing:true},{headers});
  }
  return NextResponse.json({id:key,existing:false},{status:201,headers});
}
