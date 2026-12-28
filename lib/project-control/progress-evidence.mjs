import {sharedProjectId,sharedProjectHref} from './project-review-links.mjs';
import {hasExplicitDashboardTestTag} from '../dashboard/module-dashboard-counts.mjs';

export const PROJECT_EVIDENCE_HREF='/dashboard/proyectos/evidencia';
export const PROJECT_HISTORY_LIMIT=1500;
export const projectEvidenceLabels=Object.freeze({
  documented:'Respaldo coincidente', reference:'Solo referencia', review:'Respaldo por verificar', missing:'Sin observación al corte',
});
const checksum=/^[a-f0-9]{64}$/;
const chileDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'});

export function projectChileDate(now=new Date()) {return chileDate.format(now);}

function calendarDate(value) {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed=new Date(value+'T12:00:00Z');
  return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
}
export function validProgressCut(value,today) {
  return calendarDate(today)&&calendarDate(value)&&value>='2000-01-01'&&value<=today;
}
function percentage(value) {
  if (typeof value!=='number'&&(typeof value!=='string'||!/^\d{1,3}(?:\.\d{1,2})?$/.test(value))) return null;
  const v=Number(value);
  return Number.isFinite(v)&&v>=0&&v<=100?v:null;
}
const isText = s => typeof s==='string'&&s.trim().length>0;

export function projectProgressEvidence({portfolio,history,documents,organizationId,cut,today,generatedAt}) {
  if (!['finance','engineering'].includes(portfolio?.area)||!Array.isArray(portfolio.projects)||
    portfolio.project_total!==portfolio.projects.length||!Array.isArray(history)||history.length>PROJECT_HISTORY_LIMIT||
    !Array.isArray(documents)||!organizationId||!validProgressCut(cut,today)) return null;

  const all=new Set();
  for (const item of portfolio.projects) {
    const id=sharedProjectId(item?.id);
    if (!id||all.has(id)||!isText(item.project_name)) return null;
    all.add(id);
  }
  const documentById=new Map();
  for (const doc of documents) {
    if (!sharedProjectId(doc?.id)||doc.organization_id!==organizationId||documentById.has(doc.id)) return null;
    documentById.set(doc.id,doc);
  }
  const latest=new Map(), observationIds=new Set();
  for (const row of history) {
    if (!sharedProjectId(row?.id)||observationIds.has(row.id)||row.organization_id!==organizationId||
      !all.has(sharedProjectId(row.project_id))||!validProgressCut(row.observed_on,cut)||
      !Number.isFinite(Date.parse(row.recorded_at))) return null;
    observationIds.add(row.id);
    if (hasExplicitDashboardTestTag(row.source_reference)) continue;
    const previous=latest.get(row.project_id);
    if (!previous||row.observed_on>previous.observed_on||row.observed_on===previous.observed_on&&(
      Date.parse(row.recorded_at)>Date.parse(previous.recorded_at)||
      Date.parse(row.recorded_at)===Date.parse(previous.recorded_at)&&row.id>previous.id)) latest.set(row.project_id,row);
  }
  const counts={documented:0,reference:0,review:0,missing:0};
  const entries=portfolio.projects.filter(p=>!hasExplicitDashboardTestTag(p.project_name)).map(p=>{
    const obs=latest.get(p.id);
    const value=obs?percentage(obs.physical_progress_pct):null;
    const doc=obs?.source_document_id?documentById.get(obs.source_document_id):null;
    const verified=Boolean(doc&&doc.area==='ingenieria'&&doc.storage_bucket==='document-intake'&&['classified','linked'].includes(doc.status)&&
      checksum.test(String(obs?.source_sha256))&&obs.source_sha256===doc.sha256&&!hasExplicitDashboardTestTag(doc.original_name));
    const status=!obs?'missing':value===null||!isText(obs.source_reference)?'review':
      verified?'documented':!obs.source_document_id&&!obs.source_sha256?'reference':'review';
    counts[status]++;
    return {id:p.id,name:p.project_name,area:p.requesting_area,status,percent:value,observedOn:obs?.observed_on??null,
      reference:isText(obs?.source_reference)?obs.source_reference:null,documentName:verified&&isText(doc?.original_name)?doc.original_name:null,
      href:sharedProjectHref(portfolio.area,p.id)};
  });
  const order={review:0,missing:1,reference:2,documented:3};
  entries.sort((a,b)=>order[a.status]-order[b.status]||a.name.localeCompare(b.name,'es')||a.id.localeCompare(b.id));
  return {source:'motil_project_progress',area:portfolio.area,cut,today,generatedAt,total:entries.length,counts,entries};
}

// Deep links carry only a validated date and one of the existing filter states.
export function projectEvidenceQuery(query,today){
 return {cut:validProgressCut(query?.corte,today)?query.corte:null,
  filter:typeof query?.estado==='string'&&Object.hasOwn(projectEvidenceLabels,query.estado)?query.estado:'all'};
}
export function projectEvidenceFocusHref(cut,state,canOpen,today){
 if(!canOpen||!validProgressCut(cut,today)||!Object.hasOwn(projectEvidenceLabels,state))return null;
 return PROJECT_EVIDENCE_HREF+'?'+new URLSearchParams({corte:cut,estado:state}).toString();
}
