import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
import { danielMasterSource } from '@/lib/finance/daniel-master-source';
import {
  eligibleCenters, reconcileInvestmentRows, INVESTMENT_SHEET, FIRST_INVESTMENT_ROW, LAST_INVESTMENT_ROW,
  type CostCenter, type InvestmentRow, type PortfolioProject, type ReconciliationData, type ReviewSource,
} from '@/lib/project-control/daniel-reconciliation';

type ContractLink = {project_id:string;contract_id:string;source_reference:string|null};
type Contract = {id:string;contract_number:string|null;title:string|null};
type Portfolio = {area: string; projects: PortfolioProject[]; project_total: number; budget_version: number | null};
type ManifestRow = {filename:string; domain:string; ingest_state:string; source_cutoff_date:string|null};

/** Only called after the shared portfolio RPC authenticates the exact area and organization. */
export async function readDanielReconciliation(context: OrganizationSuccessContext, portfolio: Portfolio): Promise<ReconciliationData> {
  if (!['engineering','finance'].includes(portfolio.area)) throw new Error('Area not authorized');
  const source = danielMasterSource(context);
  const tenant = context.organizationId;
  const tenantCenters = context.supabase.from('canonical_cost_centers_current')
    .select('id,cost_center_code,name,center_type,is_active,validation_status',{count:'exact'})
    .eq('organization_id', tenant).eq('is_active',true).eq('validation_status','valid')
    .order('cost_center_code').limit(1000).returns<CostCenter[]>();
  const selectManifest = () => context.supabase.from('motil_email_source_manifest')
    .select('filename,domain,ingest_state,source_cutoff_date').eq('organization_id',tenant);
  const [document, sheet, rows, centers, manifest, budgetSources] = await Promise.all([
    source.fromSource('production_source_documents','source_file').maybeSingle<{source_file:string}>(),
    source.fromSource('production_source_sheet_registry','row_level_materialized').eq('source_sheet',INVESTMENT_SHEET).maybeSingle<{row_level_materialized:boolean}>(),
    source.rawRows(INVESTMENT_SHEET,'source_row,source_values').gte('source_row',FIRST_INVESTMENT_ROW).lte('source_row',LAST_INVESTMENT_ROW)
      .order('source_row').limit(100).returns<InvestmentRow[]>(),
    tenantCenters,
    selectManifest().or('domain.in.(fleet_finance,legal_contract_progress),filename.ilike.%Directorio%Proyectos%').limit(100).returns<ManifestRow[]>(),
    portfolio.area==='finance' ? selectManifest().or('filename.ilike.%presupuesto%,filename.ilike.%budget%').limit(100).returns<ManifestRow[]>() : Promise.resolve({data:[],error:null}),
  ]);
  if (document.error || sheet.error || rows.error || centers.error || manifest.error || budgetSources.error) throw new Error('Reconciliation source unavailable');
  // Refuse incomplete center catalog rather than falsely declaring no match.
  if (centers.count === null || centers.count !== centers.data.length) throw new Error('Cost center catalog incomplete');
  const projectIds=portfolio.projects.map(project=>project.id);
  const links=projectIds.length ? await context.supabase.from('project_control_contract_links')
    .select('project_id,contract_id,source_reference',{count:'exact'}).eq('organization_id',tenant)
    .in('project_id',projectIds).order('project_id').order('contract_id').limit(100).returns<ContractLink[]>()
    : {data:[],error:null,count:0};
  if (links.error || links.count===null) throw new Error('Contract links unavailable');
  const contractIds=[...new Set(links.data.map(link=>link.contract_id))];
  const contracts=contractIds.length ? await context.supabase.from('contracts')
    .select('id,contract_number,title').eq('organization_id',tenant).in('id',contractIds).returns<Contract[]>()
    : {data:[],error:null};
  if(contracts.error) throw new Error('Contract identities unavailable');
  const contractById=new Map(contracts.data.map(contract=>[contract.id,contract]));
  const contractEvidence=links.data.map(link=>{
    const contract=contractById.get(link.contract_id);
    return {projectId:link.project_id,contractId:link.contract_id,contractNumber:contract?.contract_number??null,title:contract?.title??null,reference:link.source_reference};
  });
  const completeDocument = Boolean(document.data && sheet.data?.row_level_materialized);
  const candidates = reconcileInvestmentRows(completeDocument ? rows.data : [],portfolio.projects,centers.data);
  const reportedCount = candidates.filter(row=>row.evidence==='reported').length;
  const toSource = (row: ManifestRow): ReviewSource => ({
    filename:row.filename,kind:row.domain,state:row.ingest_state,cutoff:row.source_cutoff_date,
  });
  const sources = manifest.data.map(toSource);
  // The materialized workbook and the e-mail manifest represent distinct evidence, not duplicate imports.
  if (completeDocument && document.data) sources.push({filename:document.data.source_file,kind:'maestro de costos y producción',state:'materialized',cutoff:null});
  return {
    source:{filename:document.data?.source_file ?? 'Maestro de costos y producción',sheet:INVESTMENT_SHEET,status:!completeDocument?'missing':reportedCount===candidates.length?'available':'partial'},
    rows:candidates,
    projects:portfolio.projects.map(project=>({id:project.id,project_name:project.project_name,requesting_area:project.requesting_area,contract_count:project.contract_count})),
    centers:eligibleCenters(centers.data).map(center=>({id:center.id,cost_center_code:center.cost_center_code,name:center.name})),
    portfolioComplete:portfolio.project_total===portfolio.projects.length,
    contractEvidence,
    contractEvidenceComplete:links.count===links.data.length && links.data.length===portfolio.projects.reduce((total,p)=>total+Number(p.contract_count),0) && contractIds.every(id=>contractById.has(id)),
    sources,
    budget:{approvedVersion:portfolio.budget_version,registeredSources:budgetSources.data.map(toSource)},
  };
}
