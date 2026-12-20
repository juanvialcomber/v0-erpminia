import {rankCorrectiveActions} from './gantt-corrective-priority.mjs';
import {buildEarlyWarningQueue} from './gantt-early-warning.mjs';
import {readGanttEvidence,summarizeDocumentCoverage} from './gantt-document-evidence.mjs';
import {workloadByAssignee} from './gantt-workload.mjs';
import {exceptionRuleForReference} from './operational-exceptions.mjs';
import {isCalendarDate} from '../production/stock-reconciliation.mjs';

const dayMs=86400000;
export const shiftDay=(day,n)=>new Date(Date.parse(day+'T12:00:00Z')+n*dayMs).toISOString().slice(0,10);
const chileCalendar=new Intl.DateTimeFormat('en-US',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'});
const dateOf=stamp=>{const parts=chileCalendar.formatToParts(new Date(stamp));const get=k=>parts.find(p=>p.type===k).value;return get('year')+'-'+get('month')+'-'+get('day');};
const diff=(a,b)=>Math.round((Date.parse(a+'T12:00:00Z')-Date.parse(b+'T12:00:00Z'))/dayMs);
export function weekStart(day){return shiftDay(day,-((new Date(day+'T12:00:00Z').getUTCDay()+6)%7));}
const modules={mantenimiento:'Mantenimiento',bodega:'Bodega',rrhh:'RRHH',hse:'HSE',legal:'Legal'};
const states=new Set(['open','in_progress','blocked','done']);
function eventAt(events,day){
  return events.filter(e=>dateOf(e.created_at)<=day).at(-1);
}
function receiptFor(event,receipts,day){
  const receipt=event&&receipts.find(v=>String(v.closure_event_id)===String(event.id)&&v.commitment_id===event.commitment_id);
  return receipt&&dateOf(receipt.verified_at)<=day?receipt:null;
}
function tally(rows,cutoff,ongoing=false){
  const due=rows.filter(r=>r.due_date&&(ongoing?r.due_date<cutoff:r.due_date<=cutoff));
  const onTime=due.filter(r=>r.event?.status==='done'&&dateOf(r.event.created_at)<=r.due_date).length;
  return {total:rows.length,due:due.length,onTime,completed:rows.filter(r=>r.event?.status==='done').length,
    verified:rows.filter(r=>r.event?.status==='done'&&r.receipt).length,
    overdue:due.filter(r=>r.event?.status!=='done').length,
    blocked:rows.filter(r=>r.event?.status==='blocked').length,rate:due.length?Math.round(onTime/due.length*100):null};
}
// Report only Gantt commitments, never source-level operational compliance.
// A complete, auditable status history is required for every included task.
export function buildManagementPerformance(tasks,events,receipts,day,reviewer,verificationAvailable=true,schedule=[]){
  if(!isCalendarDate(day))throw new Error('Invalid cutoff');
  const indexed=new Map(),ids=new Set(tasks.map(t=>t.id)),eventIds=new Set();
  if(ids.size!==tasks.length)throw new Error('Duplicate tasks');
  for(const e of events){
    if(!ids.has(e.commitment_id)||eventIds.has(String(e.id))||!/^\d+$/.test(String(e.id))||(typeof e.id==='number'&&!Number.isSafeInteger(e.id))||!states.has(e.status)||!Number.isFinite(Date.parse(e.created_at)))throw new Error('Invalid ledger');
    eventIds.add(String(e.id));
    if(!indexed.has(e.commitment_id))indexed.set(e.commitment_id,[]);
    indexed.get(e.commitment_id).push(e);
  }
  const schedules=new Map();
  for(const change of schedule){
    if(!ids.has(change.commitment_id)||!Number.isFinite(Date.parse(change.created_at))||!isCalendarDate(change.new_due_date)||(change.previous_due_date!==null&&!isCalendarDate(change.previous_due_date)))throw new Error('Invalid schedule history');
    if(!schedules.has(change.commitment_id))schedules.set(change.commitment_id,[]);
    schedules.get(change.commitment_id).push(change);
  }
  const valid=tasks.map(t=>{
    const rule=exceptionRuleForReference(t.source_reference);
    const ledger=(indexed.get(t.id)??[]).sort((a,b)=>BigInt(a.id)<BigInt(b.id)?-1:BigInt(a.id)>BigInt(b.id)?1:0);
    if(!rule||!Number.isFinite(Date.parse(t.created_at))||(t.due_date!==null&&!isCalendarDate(t.due_date))||!ledger.length||ledger[0].status!=='open'||dateOf(ledger[0].created_at)!==dateOf(t.created_at)||ledger[0].previous_status!==null||ledger.at(-1).status!==t.status||
       ledger.some((e,i)=>i>0&&(e.previous_status!==ledger[i-1].status||Date.parse(e.created_at)<Date.parse(ledger[i-1].created_at)))||
       ledger.some(e=>dateOf(e.created_at)>day))throw new Error('Incomplete ledger');
    const changes=(schedules.get(t.id)??[]).sort((a,b)=>BigInt(a.id)<BigInt(b.id)?-1:1);
    if(changes.length&&(changes.at(-1).new_due_date!==t.due_date||changes.some((c,i)=>i>0&&c.previous_due_date!==changes[i-1].new_due_date)))throw new Error('Incomplete schedule history');
    return {...t,module:rule[1],ledger,changes};
  });
  const snapshot=(cutoff)=>valid.filter(t=>dateOf(t.created_at)<=cutoff).map(t=>{
    const event=eventAt(t.ledger,cutoff);
    if(!event)throw new Error('Missing historical state');
    const dueDate=t.changes.length?(t.changes.filter(c=>dateOf(c.created_at)<=cutoff).at(-1)?.new_due_date??t.changes[0].previous_due_date):t.due_date;
    return {...t,due_date:dueDate,event,receipt:verificationAvailable&&event.status==='done'?receiptFor(event,receipts,cutoff):null};
  });
  const now=snapshot(day);
  const currentActions=now.map(t=>{
    // A same-status audit entry is not a status transition.
    const lastTransition=t.ledger.findLast(e=>e.previous_status!==e.status);
    const lastPostponement=t.changes.findLast(c=>c.previous_due_date&&c.new_due_date>c.previous_due_date&&dateOf(c.created_at)<=day);
    return {id:t.id,title:t.title,module:t.module,assignee:t.assignee,status:t.event.status,priority:t.priority,dueDate:t.due_date,
      lastStatusChangeDay:lastTransition?dateOf(lastTransition.created_at):undefined,
      lastPostponedDay:lastPostponement?dateOf(lastPostponement.created_at):undefined};
  });
  const riskQueue=buildEarlyWarningQueue(currentActions,day);
  const queue=now.filter(t=>t.event.status!=='done'&&t.due_date&&t.due_date<day).map(t=>{
    const days=diff(day,t.due_date);
    return {id:t.id,title:t.title,module:t.module,assignee:t.assignee,assigneeId:t.assignee_profile_id,dueDate:t.due_date,status:t.status,days,
      level:days>=7||t.priority==='urgent'?'critical':days>=3||t.priority==='high'?'management':'followup'};
  }).sort((a,b)=>({critical:0,management:1,followup:2}[a.level]-{critical:0,management:1,followup:2}[b.level])||b.days-a.days||a.id.localeCompare(b.id));
  const correctivePriority=rankCorrectiveActions(currentActions,day,riskQueue,queue);
  const closures=now.filter(t=>t.event.status==='done').map(t=>({
    id:t.id,title:t.title,module:t.module,assignee:t.assignee,closureId:String(t.event.id),closedOn:dateOf(t.event.created_at),note:t.event.resolution_note,
    receipt:t.receipt?{evidence:t.receipt.evidence_reference,...readGanttEvidence(t.receipt.evidence_reference),note:t.receipt.review_note,verifiedAt:t.receipt.verified_at}:null,
    canVerify:verificationAvailable&&!t.receipt&&Boolean(t.event.actor_profile_id)&&t.event.actor_profile_id!==reviewer&&t.assignee_profile_id!==reviewer&&String(t.event.resolution_note??'').trim().length>=8,
  })).sort((a,b)=>Number(Boolean(a.receipt))-Number(Boolean(b.receipt))||b.closedOn.localeCompare(a.closedOn)||a.id.localeCompare(b.id));
  const weeks=Array.from({length:8},(_,i)=>{
    const start=shiftDay(weekStart(day),-7*i),end=shiftDay(start,6),cutoff=end<day?end:day;
    const cohort=snapshot(cutoff).filter(t=>t.due_date&&t.due_date>=start&&(end>=day?t.due_date<cutoff:t.due_date<=cutoff));
    return {start,end,cutoff,partial:end>=day,summary:tally(cohort,cutoff),modules:Object.entries(modules).map(([key,name])=>({key,name,...tally(cohort.filter(t=>t.module===key),cutoff)}))};
  });
  return {day,verificationAvailable,documentCoverage:verificationAvailable?summarizeDocumentCoverage(closures):null,workload:workloadByAssignee(now,day),summary:tally(now,day,true),modules:Object.entries(modules).map(([key,name])=>({key,name,...tally(now.filter(t=>t.module===key),day,true)})),weeks,queue,riskQueue,correctivePriority,closures};
}
export function weeklyPerformanceCsv(week,verificationAvailable){
  const cell=v=>'"'+String(v??'N/D').replace(/^\s*[=+@-]/,"'$&").replaceAll('"','""')+'"';
  const rows=[['Semana desde','Semana hasta','Corte Chile','Área','Con vencimiento','Terminados al corte','En plazo','Verificados al corte','Vencidos','Bloqueados','Cumplimiento %'],
    ...[{name:'Total',...week.summary},...week.modules].map(r=>[week.start,week.end,week.cutoff,r.name,r.due,r.completed,r.onTime,verificationAvailable?r.verified:null,r.overdue,r.blocked,r.rate])];
  return '\uFEFF'+rows.map(r=>r.map(cell).join(';')).join('\r\n');
}
