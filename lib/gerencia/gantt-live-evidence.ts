import 'server-only';
import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, isAdminRole, type ModuleAccessMap } from '@/lib/api/module-access';
import { readMinasStockSource } from '@/lib/production/minas-stock-source';
import { readDocumentedProgram } from '@/lib/production/documented-program';
import { currentChileDate } from '@/lib/production/engineering-plan-period.mjs';
import { canReadGanttEvidence, summarizeGanttPurchases, summarizeGanttSource } from './gantt-live-evidence.mjs';

type SourceEvidence = { state: string; file: string|null; start: string|null; end: string|null };
type ProgramEvidence = { state: string; code: string|null; start: string|null; end: string|null; source: string|null };
type PurchaseEvidence = { state: string; total: number|null; stages: { status: string; count: number }[] };
export type GanttLiveEvidence = {
  asOf: string;
  day: string;
  minas: { stock: SourceEvidence; statistics: SourceEvidence; program: ProgramEvidence } | null;
  compras: PurchaseEvidence | null;
};

const missingSource = (state: string): SourceEvidence => ({ state, file: null, start: null, end: null });

async function readMines(context: OrganizationSuccessContext, day: string): Promise<NonNullable<GanttLiveEvidence['minas']>> {
  const [stock, statistics, program] = await Promise.allSettled([
    readMinasStockSource(context),
    context.supabase.from('production_source_documents').select('source_file,period_start,period_end')
      .eq('organization_id',context.organizationId).eq('canonical_role','canonical').eq('source_kind','actual')
      .ilike('source_file','ESTADISTICAS DE PRODUCCION %.xlsx').not('period_end','is',null)
      .lte('period_end',day).order('period_end',{ascending:false}).limit(2),
    readDocumentedProgram(context,day),
  ]);
  const d=stock.status==='fulfilled'?stock.value.document:null;
  const source=stock.status==='fulfilled'&&stock.value.state==='available'
    ? summarizeGanttSource(d?[d]:[],null) : missingSource(stock.status==='fulfilled'?stock.value.state:'unavailable');
  const statistical=statistics.status==='fulfilled'
    ? summarizeGanttSource(statistics.value.data,statistics.value.error) : missingSource('unavailable');
  const p=program.status==='fulfilled'?program.value:null;
  return { stock:source, statistics:statistical, program:p?{state:p.state,code:p.code,start:p.start,end:p.end,source:p.source}
    : {state:'unavailable',code:null,start:null,end:null,source:null} };
}

async function readPurchases(context: OrganizationSuccessContext): Promise<PurchaseEvidence> {
  try {
    const {data,count,error}=await context.supabase.from('operational_procurement_pipeline')
      .select('intake_request_id,pipeline_status',{count:'exact'})
      .eq('organization_id',context.organizationId).order('intake_request_id').limit(501);
    return summarizeGanttPurchases(data,count,error);
  } catch {
    return summarizeGanttPurchases(null,null,true);
  }
}

// The Gantt reviewer capability does not grant access to source modules.
// Only the same ED/LEC (or existing admin bypass) as the operational endpoints.
export async function readGanttLiveEvidence(context: OrganizationSuccessContext, matrix: ModuleAccessMap): Promise<GanttLiveEvidence> {
  const day=currentChileDate();
  const admin=isAdminRole(context.role);
  const [minas,compras]=await Promise.all([
    admin||canReadGanttEvidence(matrix[MODULE_KEYS.PROD_OPERACIONES]) ? readMines(context,day) : Promise.resolve(null),
    admin||canReadGanttEvidence(matrix[MODULE_KEYS.FIN_COMPRAS]) ? readPurchases(context) : Promise.resolve(null),
  ]);
  return {asOf:new Date().toISOString(),day,minas,compras};
}
