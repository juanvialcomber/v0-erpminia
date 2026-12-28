const executives=new Set(['gerente general','gerenta general','gerencia general']);
const adminRoles=new Set(['admin','superadmin','super_admin']);
const levels={critical:0,warning:1,info:2};
const finalStates=new Set(['done','closed','resolved','cancelled','archived','completed']);
const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const domainLabels={
  maintenance:'Mantenimiento',hse:'HSE',plant:'Planta',drilling:'Sondajes',finance:'Finanzas',inventory:'Bodega',
  procurement:'Compras',production:'Producción',documents:'Documentos',legal:'Legal',coordination:'Coordinación',
  engineering:'Ingeniería',warehouse:'Bodega',executive:'Gerencia',sustainability:'Sostenibilidad',mining:'Minas',
};

export const GENERAL_MANAGEMENT_HREF='/dashboard/gerencia';
export function isGeneralManagerCargo(cargo) {
  return typeof cargo==='string'&&executives.has(cargo.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim().replace(/\s+/g,' '));
}
export function generalManagementMode(access) {
  if(!access?.ready||!access.userId||!access.organizationId)return null;
  if(access.cargoId&&access.hasCargo&&isGeneralManagerCargo(access.cargoName))return 'general_manager';
  return access.isAdmin===true&&adminRoles.has(access.role)?'admin_review':null;
}

export function generalManagementAreaLinks(canView) {
  return [
    {key:'finance',label:'Finanzas',detail:'Qué falta para pagar',href:'/dashboard/finanzas/pagos#acciones-motil',eligible:canView('fin_finanzas')},
    {key:'procurement',label:'Compras',detail:'Solicitudes y órdenes de compra',href:'/dashboard/compras/flujo#solicitudes-operativas',eligible:canView('fin_compras')},
    {key:'projects',label:'Proyectos e inversiones',detail:'Cartera de Ingeniería y respaldo de costos',href:'/dashboard/finanzas/proyectos-inversiones',eligible:canView('fin_finanzas')},
    {key:'warehouse',label:'Bodega',detail:'Recepciones de materiales',href:'/dashboard/bodega/recepciones',eligible:canView('bodega_inventario')},
    {key:'maintenance',label:'Mantenimiento',detail:'Órdenes de trabajo y disponibilidad',href:'/dashboard/mantenimiento',eligible:['mant_operaciones','mant_gerencial'].some(canView)},
    {key:'mining',label:'Operación y Minas',detail:'Producción y datos operativos',href:'/dashboard/produccion/minas',eligible:canView('prod_operaciones')},
    {key:'chemistry',label:'Química',detail:'Ensayos de proceso y evidencia analítica',href:'/dashboard/produccion/quimica',eligible:canView('prod_quimica')},
    {key:'environment',label:'Medio Ambiente',detail:'Registros ambientales y compromisos RCA',href:'/dashboard/sostenibilidad/medio-ambiente',eligible:canView('sos_medio_ambiente')},
    {key:'legal',label:'Legal',detail:'Contratos y control documental',href:canView('legal_modulo')?'/dashboard/legal':'/dashboard/legal/contratistas-documentos',eligible:canView('legal_modulo')||canView('legal_eecc')},
  ].filter(item=>item.eligible).map(({key,label,detail,href})=>({key,label,detail,href}));
}

function isPlanningRoute(href) {
  const url=new URL(href,'https://motil.invalid');
  return /^\/dashboard\/gerencia\/(avance-gantt|gantt)(?:\/|$)/i.test(url.pathname)||
    [...url.searchParams.keys()].some(key=>/^gantt/i.test(key));
}

function safeRoute(value) {
  if(typeof value!=='string'||!value.startsWith('/dashboard/')||/[\\\p{Cc}\p{Cf}]/u.test(value))return '/dashboard/acciones';
  try{
    const url=new URL(value,'https://motil.invalid');
    return url.origin==='https://motil.invalid'&&url.pathname.startsWith('/dashboard/')?url.pathname+url.search+url.hash:'/dashboard/acciones';
  }catch{return '/dashboard/acciones';}
}
function safeText(value,fallback='') {return typeof value==='string'&&value.trim()?value.trim():fallback;}
function calendarDate(value) {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const date=new Date(value+'T12:00:00Z');
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value?value:null;
}
function timestamp(value) {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T/.test(value))return null;
  const num=Date.parse(value);
  return Number.isFinite(num)?num:null;
}
const labelForDomain=key=>Object.hasOwn(domainLabels,String(key))?domainLabels[key]:'MOTIL';

export function buildGeneralManagementAgenda({inbox,commitments,cargoId,userId,day,now}) {
  // Missing or degraded reads may not turn into an all-clear. A partial read
  // can still expose independently verified positive rows from the same scope.
  const inboxValid=Boolean(inbox)&&Boolean(cargoId)&&inbox.profile?.cargoId===cargoId&&
    inbox.coverageAvailable===true&&inbox.degraded!==true&&Array.isArray(inbox.tasks);
  const commitmentsValid=Boolean(commitments)&&Boolean(userId)&&commitments.scope==='mine'&&
    commitments.feature_available!==false&&Array.isArray(commitments.items);
  const personalScopeOk=commitmentsValid&&commitments.items.every(row=>row?.assignee_profile_id===userId)&&
    new Set(commitments.items.map(row=>row.id)).size===commitments.items.length;
  const inboxScopeOk=inboxValid&&inbox.tasks.every(row=>row?.cargo_id===cargoId);
  const cards=new Map();
  const closedCards=new Map();
  const sourceCards=new Map();
  if(inboxScopeOk){
    for(const task of inbox.tasks){
      if(!['owner','escalation'].includes(task.responsibility)||task.visible_now===false||
        finalStates.has(task.status)||!safeText(task.task_key)||!safeText(task.title))continue;
      const href=safeRoute(task.module_route);
      if(isPlanningRoute(href)||/^gantt[:-]/i.test(task.task_key))continue;
      const due=timestamp(task.due_at), severity=Object.hasOwn(levels,task.severity)?task.severity:'info';
      const card={
        id:'inbox:'+task.task_key,title:task.title,kind:task.responsibility==='owner'?'own':'escalation',source:labelForDomain(task.domain),
        severity,dueAt:due===null?null:task.due_at,dueDate:null,overdue:due!==null&&due<now,blocked:task.status==='blocked',
        detail:safeText(task.role_action,safeText(task.evidence_summary,'Revisar el antecedente en el módulo de origen.')),
        href,rank:Number.isFinite(task.priority_score)?Math.min(100,Math.max(0,task.priority_score)):0,
        responsible:task.responsibility==='owner'?safeText(task.cargo_name,'Tu cargo'):null,
        evidence:safeText(task.evidence_summary)||null,closureNote:null,closedAt:null,status:safeText(task.status,'pending'),
      };
      const old=cards.get(card.id);
      if(!old||card.kind==='own'&&old.kind!=='own'||card.kind===old.kind&&levels[card.severity]<levels[old.severity]){cards.set(card.id,card);sourceCards.set(card.id,task.domain);}
    }
  }
  if(personalScopeOk){
    // Only the explicit canonical source key + domain may link records.
    // Similar titles, responsible roles and dates are not identity evidence.
    const refs=new Map();
    for(const row of commitments.items){
      if(!safeText(row.source_reference))continue;
      const key=JSON.stringify([row.domain,row.source_reference]);
      refs.set(key,(refs.get(key)??0)+1);
    }
    for(const commitment of commitments.items){
      if(!['open','in_progress','blocked','done'].includes(commitment.status)||!idPattern.test(commitment.id)||!safeText(commitment.title))continue;
      const date=calendarDate(commitment.due_date);
      const rank=commitment.status==='done'?'info':commitment.priority==='critical'?'critical':commitment.priority==='high'?'warning':'info';
      if(typeof commitment.source_reference==='string'&&/^gantt[:-]/i.test(commitment.source_reference))continue;
      const card={
        id:'commitment:'+commitment.id,title:commitment.title,kind:'commitment',source:labelForDomain(commitment.domain),severity:rank,
        dueAt:null,dueDate:date,overdue:commitment.status!=='done'&&date!==null&&calendarDate(day)!==null&&date<day,blocked:commitment.status==='blocked',
        detail:safeText(commitment.detail,'Revisar el compromiso y su evidencia en Acciones.'),
        href:personalCommitmentHref(commitment.id),rank:0,
        responsible:safeText(commitment.assignee_name,'Responsable asignado a tu cuenta'),
        evidence:safeText(commitment.source_reference)||null,
        closureNote:safeText(commitment.resolution_note)||null,
        closedAt:commitment.status==='done'&&timestamp(commitment.updated_at)!==null?commitment.updated_at:null,
        status:commitment.status,
      };
      if(commitment.status!=='done'&&safeText(commitment.source_reference)){
        const linkedId='inbox:'+commitment.source_reference;
        const linked=cards.get(linkedId);
        const unique=refs.get(JSON.stringify([commitment.domain,commitment.source_reference]))===1;
        if(linked&&sourceCards.get(linkedId)===commitment.domain&&unique){
          // Keep the source CTA and its priority. Attach the personal
          // commitment as follow-up, rather than double-counting the alert.
          linked.followUp={href:card.href,responsible:card.responsible,dueDate:card.dueDate,
            overdue:card.overdue,status:card.status,note:card.closureNote};
          linked.sourceOverdue=linked.overdue;
          linked.overdue=linked.overdue||card.overdue;
          if(levels[card.severity]<levels[linked.severity])linked.severity=card.severity;
          linked.blocked=linked.blocked||card.blocked;
          continue;
        }
      }
      (commitment.status==='done'?closedCards:cards).set(card.id,card);
    }
  }
  const dueOrder=row=>row.dueAt?Date.parse(row.dueAt):row.dueDate?Date.parse(row.dueDate+'T12:00:00Z'):Number.MAX_SAFE_INTEGER;
  const sorted=[...cards.values()].sort((a,b)=>
    levels[a.severity]-levels[b.severity]||Number(b.overdue)-Number(a.overdue)||Number(b.blocked)-Number(a.blocked)||
    dueOrder(a)-dueOrder(b)||b.rank-a.rank||
    a.title.localeCompare(b.title,'es')||a.id.localeCompare(b.id));
  return {
    rows:sorted,
    closedRows:[...closedCards.values()].sort((a,b)=>(Date.parse(b.closedAt??'')||0)-(Date.parse(a.closedAt??'')||0)||a.id.localeCompare(b.id)),
    inboxState:!inboxScopeOk?'unavailable':inbox.coverageWarnings?.length?'partial':'available',
    commitmentState:!personalScopeOk?'unavailable':commitments.items.length>=100?'partial':'available',
    generatedAt:inboxScopeOk&&timestamp(inbox.generatedAt)!==null?inbox.generatedAt:null,
  };
}

// A personal focus is navigation only; the existing server mine scope remains authority.
export function personalCommitmentHref(id){
 return typeof id==='string'&&idPattern.test(id)?'/dashboard/acciones?compromiso='+encodeURIComponent(id.toLowerCase()):'/dashboard/acciones?scope=mine';
}
export function personalCommitmentRows(payload,id,actor){
 if(!actor||payload?.scope!=='mine'||!Array.isArray(payload.items))return [];
 if(id!==undefined&&(typeof id!=='string'||!idPattern.test(id)))return [];
 return payload.items.filter(row=>row?.assignee_profile_id===actor&&(!id||row.id===id.toLowerCase())&&typeof row.source_reference==='string'&&!/^gantt[:-]/i.test(row.source_reference));
}
