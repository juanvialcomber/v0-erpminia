// Only explicitly defined source indicators are exceptions. Totals and unavailable
// values must never create an alert or imply that an area has no issues.
export const exceptionRules = [
  ['ot-overdue','mantenimiento','OT activas con fecha vencida','high','mant_gerencial'],
  ['materials-purchase','bodega','Marcados para compra','medium','bodega_inventario'],
  ['credentials-expired','rrhh','Credenciales vencidas','high',null],
  ['credentials-expiring','rrhh','Credenciales próximas a vencer','medium',null],
  ['competencies-expired','rrhh','Competencias vencidas','high',null],
  ['training-overdue','hse','Planificadas con fecha vencida','high','hse_capacitaciones'],
  ['contract-progress','legal','Contratos sin avance informado','medium','legal_modulo'],
  ['contract-file','legal','Sin archivo contractual registrado','medium','legal_modulo'],
  ['contract-review','legal','Revisión con fecha pasada','high','legal_modulo'],
];
export function detectOperationalExceptions(areas) {
  return exceptionRules.flatMap(([code,key,label,priority,module])=>{
    const area=areas?.find(a=>a.key===key);
    if(!area||!['available','partial'].includes(area.state))return [];
    const value=area.metrics.find(m=>m.label===label)?.value;
    return Number.isSafeInteger(value)&&value>0?[{code,key,label,priority,module,value,name:area.name,href:area.href,note:area.note}]:[];
  });
}
export function exceptionReference(code,day) { return 'gantt-review:'+code+':'+day; }
export function exceptionRuleForReference(reference) {
  const parts=String(reference??'').split(':');
  return parts.length===3&&parts[0]==='gantt-review'&&/^\d{4}-\d{2}-\d{2}$/.test(parts[2])?exceptionRules.find(rule=>rule[0]===parts[1]):undefined;
}
export function exceptionCsv(day,asOf,exceptions,areas) {
  const row=values=>values.map(value=>'"'+String(value??'').replace(/^[\s]*[=+@-]/,"'$&").replaceAll('"','""')+'"').join(';');
  return '\uFEFF'+[['Jornada','Consulta','Área','Indicador','Cantidad','Prioridad','Cobertura'],...exceptions.map(e=>[day,asOf,e.name,e.label,e.value,e.priority==='high'?'Alta':'Media',areas.find(a=>a.key===e.key)?.state]),...areas.filter(a=>a.state!=='available').map(a=>[day,asOf,a.name,'Cobertura de fuente','','',a.state])].map(row).join('\r\n');
}
