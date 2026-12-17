import {NextRequest,NextResponse} from 'next/server';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {ganttUuid,readGanttEvidence} from '@/lib/gerencia/gantt-document-evidence.mjs';
import {getClosedGanttArea,isGanttReviewer,listGanttDocuments,openGanttDocument} from '@/lib/gerencia/gantt-documents.server';

export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'};
const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers});

export async function GET(request:NextRequest){
  const ctx=await getOrganizationContext(request);
  if(!ctx.ok)return ctx.response;
  if(!isGanttReviewer(ctx.role))return reply({error:'Sólo administración puede consultar respaldos de cierres.'},403);
  const p=request.nextUrl.searchParams;
  const id=p.get('commitmentId')??'',documentId=p.get('documentId'),closureId=p.get('closureId');
  const area=ganttUuid.test(id)?await getClosedGanttArea(ctx,id):null;
  if(!area)return reply({error:'Compromiso inválido.'},422);
  if(!area.ok)return reply({error:area.error},area.status);
  if(documentId!==null||closureId!==null){
    if(documentId!==null&&closureId!==null)return reply({error:'Selecciona un documento o una verificación.'},422);
    let key;
    if(closureId!==null){
      if(!/^\d{1,18}$/.test(closureId))return reply({error:'Cierre inválido.'},422);
      const receipt=await ctx.supabase.from('motil_gantt_closure_verifications').select('evidence_reference')
        .eq('organization_id',ctx.organizationId).eq('commitment_id',id).eq('closure_event_id',closureId).maybeSingle();
      if(receipt.error)return reply({error:'No se pudo consultar la verificación.'},503);
      key=receipt.data?readGanttEvidence(String(receipt.data.evidence_reference)).document:null;
      if(!key)return reply({error:'No hay un documento comprobado para este cierre.'},404);
    }else{
      const version=p.get('version');
      if(!documentId||!ganttUuid.test(documentId)||version===null||version.length>80)return reply({error:'Documento inválido.'},422);
      key={id:documentId,version};
    }
    const file=await openGanttDocument(request,ctx,area.value,key);
    return file.ok?NextResponse.redirect(file.value,{status:302,headers}):reply({error:file.error},file.status);
  }
  const search=(p.get('q')??'').trim(),offset=p.get('offset')??'0';
  if(search.length>100||!/^\d{1,4}$/.test(offset))return reply({error:'Búsqueda inválida.'},422);
  const result=await listGanttDocuments(request,ctx,area.value,search,Number(offset));
  return result.ok?reply(result.value):reply({error:result.error},result.status);
}
