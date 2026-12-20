import { hasExplicitDashboardTestTag, MODULE_DASHBOARD_LIMIT } from '../dashboard/module-dashboard-counts.mjs';

export const LEGAL_MANAGEMENT_HREF = '/dashboard/legal/plazos-contractuales';
const sourceTypes = new Set(['contract_review','contract_expiry']);
const activeStates = new Set(['new','in_review','action_required','waiting_area']);
const dayMs = 86_400_000;
const chileDay = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'});
export const contractDeadlineLabels = Object.freeze({
  overdue:'Vencidos', due_soon:'Hoy y próximos 7 días', later:'Después de 7 días', unset:'Sin fecha registrada',
});

function date(value) {
  if (typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = Date.parse(value+'T12:00:00Z');
  return Number.isFinite(parsed)&&new Date(parsed).toISOString().slice(0,10)===value?parsed:null;
}
function tagged(row, source) {
  const metadata = row.metadata??{};
  return metadata.is_test===true||metadata.is_mock===true||metadata.uat===true||
    ['uat','test','mock','demo','qa'].includes(String(metadata.evidence_scope??metadata.data_scope??'').trim().toLowerCase())||
    hasExplicitDashboardTestTag(row.title,metadata.contract_number,metadata.contractor_name,source?.contract_number,source?.title,source?.contractor_name);
}

export function projectContractDeadlines(caseResult, sourceResult, now) {
  if (!(now instanceof Date)||!Number.isFinite(now.getTime())||
    !caseResult||caseResult.error||!Array.isArray(caseResult.data)||caseResult.data.length!==caseResult.count||caseResult.data.length>MODULE_DASHBOARD_LIMIT||
    !sourceResult||sourceResult.error||!Array.isArray(sourceResult.data)) return null;
  const sourceById = new Map(sourceResult.data.map(source=>[source.id,source]));
  if (sourceById.size!==sourceResult.data.length) return null;
  const asOf = chileDay.format(now);
  const cut = date(asOf);
  const stages = {overdue:0,due_soon:0,later:0,unset:0};
  const rows = [];
  const seen = new Set();
  for (const row of caseResult.data) {
    if (!row?.id||seen.has(row.id)||!sourceTypes.has(row.source_type)||row.source_module!=='contratos'||
      !activeStates.has(row.status)) return null;
    seen.add(row.id);
    const source = sourceById.get(row.source_id);
    if (tagged(row,source)) continue;
    if (!source||source.organization_id!==row.organization_id) return null;
    const scheduled = date(row.due_at);
    if (row.due_at!==null&&scheduled===null) return null;
    const diff = scheduled===null?null:(scheduled-cut)/dayMs;
    const timing = diff===null?'unset':diff<0?'overdue':diff<=7?'due_soon':'later';
    stages[timing]++;
    rows.push({id:row.id,title:row.title,due:row.due_at,timing,kind:row.source_type==='contract_review'?'Revisión contractual':'Vencimiento contractual',
      owner:row.legal_owner??row.operational_owner??null,status:row.status});
  }
  return {source:'motil_contract_cases',total:rows.length,stages,asOf,generatedAt:now.toISOString(),rows};
}
