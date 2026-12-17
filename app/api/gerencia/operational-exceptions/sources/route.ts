import {NextRequest,NextResponse} from 'next/server';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {canAccessException} from '@/lib/gerencia/exception-access';
import {exceptionReference} from '@/lib/gerencia/operational-exceptions.mjs';
import {exceptionSourceQuery,exceptionSources,isExceptionCode} from '@/lib/gerencia/exception-source-query';
import {currentChileDate} from '@/lib/production/engineering-plan-period.mjs';

export const dynamic='force-dynamic';
const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
export async function GET(request:NextRequest){
 const ctx=await getOrganizationContext(request);if(!ctx.ok)return ctx.response;
 const code=request.nextUrl.searchParams.get('code')??'',offset=Number(request.nextUrl.searchParams.get('offset')??0);
 if(!isExceptionCode(code)||!Number.isSafeInteger(offset)||offset<0||offset>10000||offset%50!==0)return reply({error:'Consulta inválida.'},400);
 const day=currentChileDate();
 if(!await canAccessException(ctx.userId,ctx.role,exceptionReference(code,day)))return reply({error:'No tienes permiso para consultar esta fuente.'},403);
 const source=exceptionSources[code];
 const result=await exceptionSourceQuery(ctx,code,day).order('id').range(offset,offset+49).overrideTypes<Record<string,unknown>[],{merge:false}>();
 if(result.error||!result.data||result.count===null||result.data.length!==Math.max(0,Math.min(50,result.count-offset)))return reply({error:'No se pudo verificar la cobertura de registros.'},503);
 const items=result.data.map(row=>({id:String(row.id),label:String(row[source.label]??row.id),detail:source.detail?String(row[source.detail]??''):'',date:source.date?String(row[source.date]??''):null,href:code==='ot-overdue'?'/dashboard/mantenimiento/ordenes-trabajo/'+encodeURIComponent(String(row.id)):null}));
 return reply({day,asOf:new Date().toISOString(),total:result.count,offset,items});
}
