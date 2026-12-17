import {NextRequest,NextResponse} from 'next/server';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {canAccessException} from '@/lib/gerencia/exception-access';
import {exceptionRuleForReference} from '@/lib/gerencia/operational-exceptions.mjs';
import {currentChileDate} from '@/lib/production/engineering-plan-period.mjs';

export const dynamic='force-dynamic';
const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
export async function GET(request:NextRequest){
 const ctx=await getOrganizationContext(request);if(!ctx.ok)return ctx.response;
 const result=await ctx.supabase.from('motil_operational_commitments').select('id,title,source_reference,status,due_date,priority',{count:'exact'})
  .eq('organization_id',ctx.organizationId).eq('assignee_profile_id',ctx.userId).like('source_reference','gantt-review:%').neq('status','done').order('due_date',{ascending:true,nullsFirst:false}).order('id').limit(500);
 if(result.error||!result.data||result.count!==result.data.length)return reply({error:'No se pudo verificar tus compromisos.'},503);
 const allowed=new Map<string,boolean>();
 const items=[];
 const day=currentChileDate();
 for(const row of result.data){
   const key=exceptionRuleForReference(row.source_reference)?.[0];
   if(!key)continue;
   if(!allowed.has(key))allowed.set(key,await canAccessException(ctx.userId,ctx.role,row.source_reference));
   if(allowed.get(key))items.push({id:row.id,title:row.title,status:row.status,dueDate:row.due_date,overdue:!!row.due_date&&row.due_date<day});
 }
 return reply({total:items.length,overdue:items.filter(row=>row.overdue).length,items:items.slice(0,5)});
}
