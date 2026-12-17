import {buildExecutiveRisk} from '@/lib/gerencia/gantt-executive-risk.mjs';
import {buildRecurringExceptions} from '@/lib/gerencia/gantt-recurring-exceptions.mjs';
import {buildPersistentEscalations} from '@/lib/gerencia/gantt-persistent-escalation.mjs';
import {NextRequest,NextResponse} from 'next/server';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {currentChileDate} from '@/lib/production/engineering-plan-period.mjs';
import {buildManagementPerformance,type PerformanceTask,type PerformanceEvent,type Verification,type AssignmentChange} from '@/lib/gerencia/gantt-management-performance.mjs';
import {formatGanttEvidence,ganttUuid} from '@/lib/gerencia/gantt-document-evidence.mjs';
import {getClosedGanttArea,isGanttReviewer,verifyGanttDocument} from '@/lib/gerencia/gantt-documents.server';

export const dynamic='force-dynamic';
const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
type Task=Omit<PerformanceTask,'assignee'>;
export async function GET(request:NextRequest){
  const ctx=await getOrganizationContext(request);
  if(!ctx.ok)return ctx.response;
  if(!isGanttReviewer(ctx.role))return reply({error:'Sólo administración puede consultar el desempeño de compromisos.'},403);
  try{
    const org=ctx.organizationId;
    const tasks=await ctx.supabase.from('motil_operational_commitments')
      .select('id,title,source_reference,status,assignee_profile_id,priority,due_date,created_at',{count:'exact'})
      .eq('organization_id',org).like('source_reference','gantt-review:%').order('id').limit(500)
      .overrideTypes<Task[],{merge:false}>();
    if(tasks.error||!tasks.data||tasks.count!==tasks.data.length)return reply({error:'Cobertura de compromisos incompleta; no se pueden calcular indicadores.'},503);
    const ids=tasks.data.map(t=>t.id),people=[...new Set(tasks.data.map(t=>t.assignee_profile_id))];
    const events:PerformanceEvent[]=[],receipts:Verification[]=[],schedule:AssignmentChange[]=[];
    let verificationAvailable=true;
    // Exact-count chunks prevent a truncated result from becoming a compliance rate.
    for(let offset=0;offset<ids.length;offset+=50){
      const batch=ids.slice(offset,offset+50);
      const [history,verification,assignments]=await Promise.all([
        ctx.supabase.from('motil_operational_commitment_events').select('id,commitment_id,created_at,status,previous_status,actor_profile_id,resolution_note',{count:'exact'})
          .eq('organization_id',org).in('commitment_id',batch).order('id').limit(1000).overrideTypes<PerformanceEvent[],{merge:false}>(),
        ctx.supabase.from('motil_gantt_closure_verifications').select('closure_event_id,commitment_id,evidence_reference,review_note,verified_at',{count:'exact'})
          .eq('organization_id',org).in('commitment_id',batch).order('closure_event_id').limit(1000).overrideTypes<Verification[],{merge:false}>(),
        ctx.supabase.from('motil_gantt_assignment_history').select('id,commitment_id,previous_due_date,new_due_date,created_at',{count:'exact'}).eq('organization_id',org).in('commitment_id',batch).order('id').limit(1000).overrideTypes<AssignmentChange[],{merge:false}>(),
      ]);
      if(history.error||!history.data||history.count!==history.data.length||history.data.some(e=>!batch.includes(e.commitment_id)))return reply({error:'Historial de cambios incompleto; no se pueden calcular indicadores.'},503);
      events.push(...history.data);
      if(verification.error?.code==='42P01'||verification.error?.code==='PGRST205')verificationAvailable=false;
      else if(verification.error||!verification.data||verification.count!==verification.data.length||verification.data.some(v=>!batch.includes(v.commitment_id)))return reply({error:'No se pudo consultar la evidencia de verificación.'},503);
      else receipts.push(...verification.data);
      if(assignments.error?.code!=='42P01'&&assignments.error?.code!=='PGRST205'){
        if(assignments.error||!assignments.data||assignments.count!==assignments.data.length||assignments.data.some(c=>!batch.includes(c.commitment_id)))return reply({error:'Historial de asignaciones incompleto.'},503);
        schedule.push(...assignments.data);
      }
    }
    // Check migration availability even for a new organization without tasks.
    if(!ids.length){
      const probe=await ctx.supabase.from('motil_gantt_closure_verifications').select('closure_event_id',{head:true,count:'exact'}).eq('organization_id',org).limit(1);
      if(probe.error?.code==='42P01'||probe.error?.code==='PGRST205')verificationAvailable=false;
      else if(probe.error)return reply({error:'No se pudo consultar la evidencia de verificación.'},503);
    }
    const names=new Map<string,string>();
    for(let offset=0;offset<people.length;offset+=50){
      const result=await ctx.supabase.from('profiles').select('id,full_name',{count:'exact'}).eq('organization_id',org).in('id',people.slice(offset,offset+50)).limit(50);
      if(result.error||!result.data||result.count!==result.data.length)return reply({error:'No se pudo comprobar la lista de responsables.'},503);
      for(const p of result.data)names.set(p.id,p.full_name||'Responsable sin nombre');
    }
    const currentTasks=tasks.data.map(t=>({...t,assignee:names.get(t.assignee_profile_id)??'Responsable no disponible'}));
    const day=currentChileDate();
    const performance=buildManagementPerformance(currentTasks,events,receipts,day,ctx.userId,verificationAvailable,schedule);
    const persistentEscalations=buildPersistentEscalations(currentTasks,events,performance.queue,day);
    const recurringExceptions=buildRecurringExceptions(currentTasks,day);
    return reply({...performance,persistentEscalations,recurringExceptions,
      executiveRisk:buildExecutiveRisk(performance,persistentEscalations,recurringExceptions)});
  }catch{return reply({error:'No se pudo reconciliar el historial de compromisos. Actualiza e inténtalo nuevamente.'},503);}
}
export async function POST(request:NextRequest){
  const ctx=await getOrganizationContext(request);
  if(!ctx.ok)return ctx.response;
  if(!isGanttReviewer(ctx.role))return reply({error:'Sólo administración puede verificar cierres.'},403);
  const {id,closureId,evidence,note,documentId,documentVersion}=await request.json().catch(()=>({}))??{};
  if(typeof id!=='string'||!ganttUuid.test(id)||typeof closureId!=='string'||!/^\d{1,18}$/.test(closureId)||typeof evidence!=='string'||evidence.trim().length>1000||typeof note!=='string'||note.trim().length<10||note.trim().length>2000)
    return reply({error:'Indica un respaldo y una conclusión de revisión.'},422);
  const area=await getClosedGanttArea(ctx,id);
  if(!area.ok)return reply({error:area.error},area.status);
  const hasDocument=documentId!==undefined&&documentId!=='';
  if(hasDocument&&(typeof documentId!=='string'||!ganttUuid.test(documentId)||typeof documentVersion!=='string'||documentVersion.length>80))
    return reply({error:'Selecciona una versión válida del documento.'},422);
  const document=hasDocument?{id:documentId as string,version:documentVersion as string}:undefined;
  const evidenceReference=formatGanttEvidence(evidence,document);
  if(!evidenceReference)return reply({error:'Indica una referencia manual válida o acorta el comentario del documento.'},422);
  if(document){
    const file=await verifyGanttDocument(request,ctx,area.value,document);
    if(!file.ok)return reply({error:file.error},file.status);
  }
  const result=await ctx.supabase.rpc('motil_verify_gantt_closure',{p_organization_id:ctx.organizationId,p_commitment_id:id,p_closure_event_id:closureId,p_reviewer_profile_id:ctx.userId,p_evidence_reference:evidenceReference,p_review_note:note.trim()});
  if(result.error?.code==='23505'||result.error?.code==='P0001')return reply({error:'El cierre cambió, ya fue verificado o requiere un revisor independiente.'},409);
  if(result.error?.code==='42501')return reply({error:'No autorizado para verificar el cierre.'},403);
  if(result.error)return reply({error:'No se pudo registrar la revisión; comprueba la disponibilidad del registro de verificaciones.'},503);
  return reply({verified:true},201);
}
