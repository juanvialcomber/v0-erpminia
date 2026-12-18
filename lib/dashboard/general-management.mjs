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

export function generalManagementAreaLinks(canView,isAdmin) {
  return [
    {label:'Centro de decisiones',detail:'Riesgos y decisiones por módulo',href:'/dashboard/decisiones',eligible:['prod_operaciones','mant_gerencial','bodega_inventario','fin_compras','fin_finanzas'].some(canView)},
    {label:'Carta Gantt',detail:'Compromisos, responsables y plazos',href:'/dashboard/gerencia/avance-gantt',eligible:isAdmin===true},
    {label:'Tesorería MOTIL',detail:'Vencimientos y respaldo para pagar',href:'/dashboard/finanzas/pagos#acciones-motil',eligible:canView('fin_finanzas')},
    {label:'Compras',detail:'Solicitudes, órdenes y recepciones',href:'/dashboard/compras',eligible:canView('fin_compras')},
    {label:'Operación y minas',detail:'Seguimiento de producción y plan',href:'/dashboard/produccion/minas',eligible:canView('prod_operaciones')},
    {label:'Mantenimiento',detail:'Disponibilidad y órdenes de trabajo',href:'/dashboard/mantenimiento',eligible:['mant_operaciones','mant_gerencial'].some(canView)},
    {label:'Bodega',detail:'Existencias, conteos y vales',href:'/dashboard/bodega',eligible:canView('bodega_inventario')},
    {label:'Legal',detail:'Control documental y contractual',href:'/dashboard/legal',eligible:canView('legal_modulo')||canView('legal_contratos')},
  ].filter(item=>item.eligible).map(({label,detail,href})=>({label,detail,href}));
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
  const personalScopeOk=commitmentsValid&&commitments.items.every(row=>row?.assignee_profile_id===userId);
  const inboxScopeOk=inboxValid&&inbox.tasks.every(row=>row?.cargo_id===cargoId);
  const cards=new Map();
  if(inboxScopeOk){
    for(const task of inbox.tasks){
      if(!['owner','escalation'].includes(task.responsibility)||task.visible_now===false||
        finalStates.has(task.status)||!safeText(task.task_key)||!safeText(task.title))continue;
      const due=timestamp(task.due_at), severity=Object.hasOwn(levels,task.severity)?task.severity:'info';
      const card={
        id:'inbox:'+task.task_key,title:task.title,kind:task.responsibility==='owner'?'own':'escalation',source:labelForDomain(task.domain),
        severity,dueAt:due===null?null:task.due_at,dueDate:null,overdue:due!==null&&due<now,blocked:task.status==='blocked',
        detail:safeText(task.role_action,safeText(task.evidence_summary,'Revisar el antecedente en el módulo de origen.')),
        href:safeRoute(task.module_route),rank:Number.isFinite(task.priority_score)?Math.min(100,Math.max(0,task.priority_score)):0,
      };
      const old=cards.get(card.id);
      if(!old||card.kind==='own'&&old.kind!=='own'||card.kind===old.kind&&levels[card.severity]<levels[old.severity])cards.set(card.id,card);
    }
  }
  if(personalScopeOk){
    for(const commitment of commitments.items){
      if(!['open','in_progress','blocked'].includes(commitment.status)||!idPattern.test(commitment.id)||!safeText(commitment.title))continue;
      const date=calendarDate(commitment.due_date);
      const rank=commitment.priority==='critical'?'critical':commitment.priority==='high'?'warning':'info';
      const focused=typeof commitment.source_reference==='string'&&commitment.source_reference.startsWith('gantt-review:');
      const card={
        id:'commitment:'+commitment.id,title:commitment.title,kind:'commitment',source:labelForDomain(commitment.domain),severity:rank,
        dueAt:null,dueDate:date,overdue:date!==null&&calendarDate(day)!==null&&date<day,blocked:commitment.status==='blocked',
        detail:safeText(commitment.detail,'Revisar el compromiso y su evidencia en Acciones.'),
        href:focused?'/dashboard/acciones?ganttCommitment='+encodeURIComponent(commitment.id):'/dashboard/acciones',rank:0,
      };
      cards.set(card.id,card);
    }
  }
  const dueOrder=row=>row.dueAt?Date.parse(row.dueAt):row.dueDate?Date.parse(row.dueDate+'T12:00:00Z'):Number.MAX_SAFE_INTEGER;
  const sorted=[...cards.values()].sort((a,b)=>
    levels[a.severity]-levels[b.severity]||Number(b.overdue)-Number(a.overdue)||Number(b.blocked)-Number(a.blocked)||
    dueOrder(a)-dueOrder(b)||b.rank-a.rank||
    a.title.localeCompare(b.title,'es')||a.id.localeCompare(b.id));
  return {
    rows:sorted,
    inboxState:!inboxScopeOk?'unavailable':inbox.coverageWarnings?.length?'partial':'available',
    commitmentState:!personalScopeOk?'unavailable':commitments.items.length>=100?'partial':'available',
    generatedAt:inboxScopeOk&&timestamp(inbox.generatedAt)!==null?inbox.generatedAt:null,
  };
}
