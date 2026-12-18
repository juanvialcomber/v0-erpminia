import {isCalendarDate} from '../production/stock-reconciliation.mjs';
import {executiveRiskTargets} from './gantt-executive-risk.mjs';

export const ganttFollowupAreas={mantenimiento:'Mantenimiento',bodega:'Bodega',rrhh:'RRHH',hse:'HSE',legal:'Legal'};
const panels={
  overdue:executiveRiskTargets.overdue,
  blocked:executiveRiskTargets.today,
  active:executiveRiskTargets.today,
  closures:'gantt-closure-detail',
};
export const followupScope='seguimiento-gerencia';
export const followupSignals={overdue:'Vencidos',blocked:'Bloqueados',closures:'Cierres sin verificar',active:'Compromisos activos'};
const count=(n)=>Number.isSafeInteger(n)&&n>=0;
const allowed=(dict,key)=>typeof key==='string'&&Object.hasOwn(dict,key);
const safeName=(value,fallback)=>typeof value==='string'&&value.trim()?value.trim().slice(0,160):fallback;

export function canReadOrganizationGantt(access) {
  return access?.ready===true&&access?.isAdmin===true&&['admin','superadmin'].includes(access.role)&&
    Boolean(access.organizationId&&access.userId);
}
export function ganttFollowupRequest(params) {
  const area=params.getAll('seguimientoArea'),signal=params.getAll('seguimientoEstado');
  return area.length===1&&signal.length===1&&allowed(ganttFollowupAreas,area[0])&&allowed(panels,signal[0])?
    {area:area[0],signal:signal[0]}:null;
}
export function ganttFollowupHref(area,signal) {
  const base='/dashboard/gerencia/avance-gantt';
  if(!allowed(ganttFollowupAreas,area)||!allowed(panels,signal))return base;
  return base+'?'+new URLSearchParams({seguimientoArea:area,seguimientoEstado:signal}).toString()+'#'+panels[signal];
}
export function filterManagementFollowupItems(items,request,section) {
  if(!request||request.signal!==section&&!(section==='active'&&request.signal==='blocked'))return items;
  return items.filter(item=>item.module===request.area&&(request.signal!=='blocked'||item.status==='blocked')&&
    (request.signal!=='closures'||!item.receipt));
}

export function projectGeneralManagementFollowup(snapshot) {
  if(!isCalendarDate(snapshot?.day)||!Array.isArray(snapshot.modules)||typeof snapshot.verificationAvailable!=='boolean'||
    !Array.isArray(snapshot.queue)||!Array.isArray(snapshot.correctivePriority))throw new Error('Gantt coverage not verified');
  const seen=new Set();
  const areas=snapshot.modules.map(row=>{
    if(!allowed(ganttFollowupAreas,row.key)||seen.has(row.key)||
      ![row.total,row.completed,row.overdue,row.blocked,row.verified].every(count)||
      row.completed>row.total||row.verified>row.completed)throw new Error('Invalid Gantt area coverage');
    seen.add(row.key);
    const active=row.total-row.completed;
    const overdueRows=snapshot.queue.filter(item=>item.module===row.key);
    const blockedRows=snapshot.correctivePriority.filter(item=>item.module===row.key&&item.status==='blocked');
    if(row.overdue>active||row.blocked>active||overdueRows.length!==row.overdue||blockedRows.length!==row.blocked)
      throw new Error('Gantt detail does not match summary');
    const pendingClosure=snapshot.verificationAvailable?row.completed-row.verified:null;
    const focus=overdueRows[0]??blockedRows[0]??null;
    const signal=row.overdue?'overdue':row.blocked?'blocked':pendingClosure?'closures':active?'active':null;
    return {key:row.key,name:ganttFollowupAreas[row.key],registered:row.total,active,overdue:row.overdue,
      blocked:row.blocked,completed:row.completed,pendingClosure,signal,
      focus:focus?{title:safeName(focus.title,'Compromiso registrado'),assignee:safeName(focus.assignee,'Responsable no disponible')}:null};
  });
  if(seen.size!==Object.keys(ganttFollowupAreas).length||!count(snapshot.summary?.total)||
    areas.reduce((total,area)=>total+area.registered,0)!==snapshot.summary.total)throw new Error('Incomplete Gantt coverage');
  return {day:snapshot.day,verificationAvailable:snapshot.verificationAvailable,areas:areas.sort((a,b)=>
    b.overdue-a.overdue||b.blocked-a.blocked||(b.pendingClosure??0)-(a.pendingClosure??0)||b.active-a.active||a.name.localeCompare(b.name,'es'))};
}
