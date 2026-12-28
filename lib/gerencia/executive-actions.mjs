// Derive interventions from the same evidence displayed in Gerencia; no new
// obligations, legal findings or writes. Direct links only to permitted sources.
const mineKeys={'Don Jaime':'don-jaime','Peumo':'peumo','Raíz del Cobre':'raiz-cobre','San Pedro':'san-pedro'};
export function equipmentReportAnchor(mine){return Object.hasOwn(mineKeys,mine)?'gerencia-equipo-'+mineKeys[mine]:null;}
export function executiveActions(focus){
 const rows=[]; const add=(id,tone,title,detail,cta,href,report=null,rank=0)=>{
  const area=id.startsWith('equipment-')?'Minas / Mantenimiento':id==='dispatch-quality'?'Despachos':id.startsWith('environment-')?'Planta / Medio Ambiente':'Química';
  const impact=rank===3?'Seguridad':rank===2?'Continuidad de despacho':rank===1?'Disponibilidad de equipos':'Calidad del dato';
  rows.push({id,tone,critical:rank===3,title,detail,cta,href,report,rank,area,impact});
 };
 const {operations,environment,metallurgy}=focus;
 if(operations?.status==='available'){
  if(operations.dispatch?.qualityRequest){const d=operations.dispatch.qualityRequest;
   add('dispatch-quality','urgent','Confirmar leyes y humedad de despachos',d.reference?'Solicitud del despacho '+d.reference+'.':'Solicitud reciente del grupo de coordinación.','Consultar solicitud en Despachos','/dashboard/produccion/despachos#novedades-despacho',null,2);
  }
  for(const report of operations.equipment??[]){
   const anchor=equipmentReportAnchor(report.mine); if(!anchor)continue;
   if(report.status==='reported'&&(report.out>0||report.risks.length)){
    const parts=[report.out>0?report.out+' fuera de servicio':null,...report.risks].filter(Boolean);
    add('equipment-'+anchor,'urgent','Confirmar estado de equipos · '+report.mine,'Reporte '+report.date+': '+parts.join(' · ')+'. No acredita estado actual.','Ver filas y acciones de seguimiento','#'+anchor,anchor,report.risks.length?3:1);
   }else if(report.status==='ambiguous')add('equipment-'+anchor,'review','Conciliar reporte · '+report.mine,'La fecha o versión no permite mostrar un conteo único.','Ver reporte y fecha','#'+anchor,anchor);
  }
 }
 if(environment.status==='available'){
  const working=environment.items.filter(r=>r.state==='in_progress'&&!r.stale);
  const absent=environment.items.filter(r=>r.state==='unknown'||r.stale);
  if(working.length)add('environment-working','review','Confirmar término de limpieza',working.map(r=>r.label).join(' · ')+'.','Consultar novedades de Planta','/dashboard/produccion/planta-metalurgia#novedades-planta');
  if(absent.length)add('environment-missing','review','Actualizar respaldo de instalaciones',absent.map(r=>r.label).join(' · ')+'. No implica incumplimiento.','Consultar novedades de Planta','/dashboard/produccion/planta-metalurgia#novedades-planta');
 }
 if(metallurgy.status==='available'){
  const g=metallurgy.grade;
  const incomplete=Boolean(g?.date&&(g.ambiguous||g.stale||g.shifts.some(r=>r.balanceIncomplete)||!['A','B'].every(s=>g.shifts.some(r=>r.shift===s))));
  const later=metallurgy.reportedGrades?.latest;
  const newer=Boolean(later&&(!g?.date||later.date>g.date));
  if(incomplete||newer){
    const details=[incomplete?'Último corte '+g.date+'; turno o balance incompleto, antiguo o ambiguo.':null,
      newer?'Reporte posterior del '+later.date+' aún no incorporado.':null].filter(Boolean);
    add('grade','review','Completar o contrastar información de Planta',details.join(' '),'Abrir Química y sus respaldos','/dashboard/produccion/quimica');
  }else if(g&&!g.date){
    add('grade','review','Consultar ley de Planta','No hay una ley cabeza canónica registrada en las lecturas disponibles.','Abrir Química y sus respaldos','/dashboard/produccion/quimica');
  }
 }
 return rows.sort((a,b)=>b.rank-a.rank).map(({rank,...action})=>action);
}

// Counts describe evidence-derived actions, not assignments or signed mandates.
export function executiveActionGroups(actions){
 const groups=new Map();
 for(const action of actions){
  const g=groups.get(action.area)??{area:action.area,total:0,urgent:0,critical:0};
  g.total++; if(action.tone==='urgent')g.urgent++; if(action.critical)g.critical++; groups.set(action.area,g);
 }
 return [...groups.values()].sort((a,b)=>b.critical-a.critical||b.urgent-a.urgent||b.total-a.total||a.area.localeCompare(b.area,'es'));
}

// Explicitly separate unavailable permitted sources from denied modules and
// verified empty datasets. Never present an outage as an all-clear.
export function executiveSourceGaps(focus){
 const gaps=[];const {operations,environment,metallurgy,budget}=focus;
 if(operations?.status==='unavailable')gaps.push('Operaciones');
 if(operations?.status==='available'){
  if(operations.minePlans===null)gaps.push('Programación de Minas');
  if(operations.dispatch===null)gaps.push('Coordinación de Despachos');
  if(operations.equipment===null)gaps.push('Reportes de equipos');
 }
 if(environment.status==='unavailable')gaps.push('Instalaciones ambientales');
 if(environment.status==='available'&&environment.truncated)gaps.push('Instalaciones ambientales (consulta parcial)');
 if(metallurgy.status==='unavailable')gaps.push('Química');
 if(metallurgy.status==='available'){
  if(metallurgy.grade===null)gaps.push('Leyes canónicas');
  if(metallurgy.reportSource==='unavailable')gaps.push('Respaldo de Química');
 }
 if(budget.status==='unavailable')gaps.push('Presupuesto 2027');
 return gaps;
}

// An unattributed report may overlap a named mine; its count is not additive.
export function executiveTripPlanSummary(plans){
 if(!Array.isArray(plans)||!plans.every(row=>row&&Number.isSafeInteger(row.trips)&&row.trips>=0))return null;
 return {named:plans.filter(row=>typeof row.mine==='string'&&row.mine.trim()).map(row=>({mine:row.mine,trips:row.trips})),
  unattributed:plans.filter(row=>!row.mine||typeof row.mine!=='string'||!row.mine.trim()).reduce((sum,row)=>sum+row.trips,0)};
}

export function executiveActionMatches(action,priority,area){
 return (!area||action.area===area)&&(priority==='all'||(priority==='critical'?action.critical:priority==='priority'&&action.tone==='urgent'));
}

// Keep every actual safety warning visible in the initial executive summary.
export function executiveInitialActions(actions){
 const critical=actions.filter(action=>action.critical);
 const remaining=actions.filter(action=>!action.critical);
 return [...critical,...remaining.slice(0,Math.max(0,3-critical.length))];
}

// A source-derived review is not an assigned commitment. Report only what
// the source establishes and the evidence needed to verify resolution.
export function executiveFollowUp(action){
 const requirements=action.critical
   ?'Inspección o registro vigente de la medida correctiva, asociado al aviso reportado.'
   :action.id.startsWith('equipment-')
   ?'Reporte vigente de equipos y, si corresponde, OT o retorno confirmado.'
   :action.id==='dispatch-quality'
   ?'Leyes y humedad verificadas, vinculadas a los despachos solicitados.'
   :action.id==='environment-working'
   ?'Registro fechado de término de limpieza por instalación.'
   :action.id==='environment-missing'
   ?'Registro vigente por instalación, con fecha y respaldo.'
   :action.id==='grade'
   ?'Ensayo y balance canónico del turno, conciliados con el reporte.'
   :'Contraste del antecedente con el registro vigente.';
 return {responsible:null,dueDate:null,closureEvidence:null,requiredEvidence:requirements,
  state:action.tone==='review'?'Revisión de datos':'Verificación operacional'};
}
