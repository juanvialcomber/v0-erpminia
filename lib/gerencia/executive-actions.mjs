// Derive interventions from the same evidence displayed in Gerencia; no new
// obligations, legal findings or writes. Direct links only to permitted sources.
const mineKeys={'Don Jaime':'don-jaime','Peumo':'peumo','Raíz del Cobre':'raiz-cobre','San Pedro':'san-pedro'};
export function equipmentReportAnchor(mine){return Object.hasOwn(mineKeys,mine)?'gerencia-equipo-'+mineKeys[mine]:null;}
export function executiveActions(focus){
 const rows=[]; const add=(id,tone,title,detail,cta,href,report=null,rank=0)=>{
  const area=id.startsWith('equipment-')?'Minas / Mantenimiento':id==='dispatch-quality'?'Despachos':id.startsWith('environment-')?'Planta / Medio Ambiente':'Química';
  const impact=rank===3?'Seguridad':rank===2?'Continuidad de despacho':rank===1?'Disponibilidad de equipos':'Calidad del dato';
  rows.push({id,tone,title,detail,cta,href,report,rank,area,impact});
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
  if(g?.date&&(g.ambiguous||g.stale||g.shifts.some(r=>r.balanceIncomplete)||!['A','B'].every(s=>g.shifts.some(r=>r.shift===s)))){
    add('grade','review','Completar o contrastar información de Planta','Último corte '+g.date+'; turno o balance incompleto, antiguo o ambiguo.','Abrir Química y sus respaldos','/dashboard/produccion/quimica');
  }
  if(metallurgy.reportedGrades?.latest&&(!g?.date||metallurgy.reportedGrades.latest.date>g.date))add('law-source','review','Incorporar reporte posterior','Hay una lectura informada posterior al corte en base.','Consultar respaldo de Química','/dashboard/produccion/quimica');
 }
 return rows.sort((a,b)=>b.rank-a.rank).map(({rank,...action})=>action);
}

// Counts describe evidence-derived actions, not assignments or signed mandates.
export function executiveActionGroups(actions){
 const groups=new Map();
 for(const action of actions){
  const g=groups.get(action.area)??{area:action.area,total:0,urgent:0};
  g.total++; if(action.tone==='urgent')g.urgent++; groups.set(action.area,g);
 }
 return [...groups.values()].sort((a,b)=>b.urgent-a.urgent||b.total-a.total||a.area.localeCompare(b.area,'es'));
}
