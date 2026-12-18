export const GERENCIA_PROJECT_COVERAGE_URL='/api/gerencia/project-evidence-coverage';

export const GERENCIA_PROJECT_STATES=Object.freeze([
  {key:'documented',label:'Respaldo coincidente',action:'No requiere completar el respaldo registrado.'},
  {key:'reference',label:'Solo referencia',action:'Pedir a Ingeniería que vincule el archivo.'},
  {key:'review',label:'Respaldo por verificar',action:'Pedir que se revise la versión del respaldo.'},
  {key:'missing',label:'Sin observación',action:'Pedir una actualización del avance físico.'},
]);
const chileDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'});
const isCount=value=>Number.isSafeInteger(value)&&value>=0;

export function readGerenciaProjectCoverage(data, now) {
  if (!data||data.source!=='motil_project_evidence_coverage'||!Number.isFinite(now)||!isCount(data.total)||!data.counts ||
    typeof data.generatedAt!=='string'||!/^\d{4}-\d{2}-\d{2}T/.test(data.generatedAt)) return null;
  const checked=Date.parse(data.generatedAt);
  if (!Number.isFinite(checked)||checked-now>60_000||now-checked>600_000||data.cut!==chileDay.format(new Date(now))) return null;
  const entries=GERENCIA_PROJECT_STATES.map(entry=>({...entry,count:data.counts[entry.key]}));
  if (!entries.every(entry=>isCount(entry.count))||entries.reduce((sum,entry)=>sum+entry.count,0)!==data.total) return null;
  // Fresh object with an allowlist. Never forward unknown RPC fields.
  return {source:'motil_project_evidence_coverage',cut:data.cut,generatedAt:data.generatedAt,total:data.total,
    counts:Object.fromEntries(entries.map(entry=>[entry.key,entry.count])),entries};
}
