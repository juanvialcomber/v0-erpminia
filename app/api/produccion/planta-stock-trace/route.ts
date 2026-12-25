import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { buildPlantStockTrace, stockTraceDates } from '@/lib/production/plant-stock-trace.mjs';
import { isCalendarDate } from '@/lib/production/stock-reconciliation.mjs';
import { currentChileDate } from '@/lib/production/engineering-plan-period.mjs';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
const response = (payload: unknown, status = 200) => NextResponse.json(payload,{ status,headers });

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.PROD_OPERACIONES);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const org = context.organizationId;
  if (access.user.id !== context.userId || access.organizationId !== org) return response({error:'Organización no disponible.'},403);

  const params = request.nextUrl.searchParams;
  const starts = params.getAll('desde'), ends = params.getAll('hasta');
  const candidateMode = params.get('modo') === 'viajes';
  if (params.has('modo') && (!candidateMode || params.getAll('modo').length !== 1 ||
      starts.length !== 1 || ends.length !== 1 || starts[0] !== ends[0])) {
    return response({error:'Para buscar viajes, selecciona un solo día.'},400);
  }
  let dates: string[] | null = null;
  const today = currentChileDate();
  if (starts.length || ends.length) {
    dates = stockTraceDates(starts[0], ends[0]);
    if (starts.length !== 1 || ends.length !== 1 || !dates || ends[0] > today) {
      return response({error:'Selecciona un período de hasta 31 días sin fechas futuras.'},400);
    }
  }

  const db = context.supabase;
  try {
    if (!dates) {
      const latest = await db.from('production_metallurgy_deterministic_v2').select('operation_date')
        .eq('organization_id',org).eq('plant_validation_status','valid').lte('operation_date',today)
        .order('operation_date',{ascending:false}).limit(1).maybeSingle();
      if (latest.error) throw latest.error;
      const through = latest.data?.operation_date;
      if (!isCalendarDate(through)) return response({start:null,end:null,trace:null});
      const start = through.slice(0,7)+'-01';
      const cut = await db.from('production_flow_daily_fidelity_v2').select('movement_source_cutoff')
        .eq('organization_id',org).gte('operation_date',start).lte('operation_date',through)
        .gte('movement_source_cutoff',start).lte('movement_source_cutoff',through)
        .order('movement_source_cutoff',{ascending:false}).limit(1).maybeSingle();
      if (cut.error) throw cut.error;
      dates = stockTraceDates(start, cut.data?.movement_source_cutoff ?? through);
      if (!dates) return response({start:null,end:null,trace:null});
    }
    const start = dates[0], end = dates[dates.length-1];
    const [stock,transport] = await Promise.all([
      db.from('production_mineral_stock_daily').select(
        'date:stock_date,opening:opening_tons::text,receipts:receipts_tons::text,consumption:consumption_tons::text,closing:reported_closing_tons::text,status:data_status,documentId:source_document_id,hash:source_file_sha256,sheet:source_sheet,row:source_row,cells:source_cell_range',
        {count:'exact'},
      ).eq('organization_id',org).eq('mine_scope','PLANTA').gte('stock_date',start).lte('stock_date',end).order('stock_date').limit(100),
      db.from('production_flow_daily_fidelity_v2').select(
        'date:operation_date,state:movement_source_state,amount:transported_t::text,cutoff:movement_source_cutoff,manualRows:manual_movement_rows',
        {count:'exact'},
      ).eq('organization_id',org).gte('operation_date',start).lte('operation_date',end).order('operation_date').limit(100),
    ]);
    if (stock.error || transport.error || !stock.data || !transport.data ||
      stock.count !== stock.data.length || transport.count !== transport.data.length) throw new Error('partial source query');
    const docIds = [...new Set(stock.data.flatMap(row => row.documentId ? [row.documentId] : []))];
    const doc = docIds.length ? await db.from('production_source_documents').select('id,hash:source_file_sha256,file:source_file')
      .eq('organization_id',org).eq('source_kind','actual').in('id',docIds).limit(100) : {data:[],error:null};
    if (doc.error || !doc.data) throw new Error('document query');
    const trace = buildPlantStockTrace(dates,stock.data,transport.data,doc.data);
    if (candidateMode) {
      const day = trace.daily[0];
      if (day?.status !== 'paired' || day.transportSource !== 'historical' ||
          !day.nominalDelta || day.nominalDelta === '0' || day.nominalDelta.startsWith('-')) {
        return response({available:false,candidates:[],hasMore:false});
      }
      const rows = await db.from('production_material_movements')
        .select('number:movement_number::text,file:source_file,sheet:source_sheet,row:source_row,amount:normalized_metric_tons::text')
        .eq('organization_id',org).eq('movement_date',start).eq('validation_status','valid')
        .eq('source_file','TM 2026 actualizado (06-08-2026).xlsx')
        .eq('normalized_metric_tons',day.nominalDelta).order('source_row').order('id').limit(6);
      if (rows.error || !rows.data) throw new Error('movement query');
      return response({available:true,candidates:rows.data.slice(0,5),hasMore:rows.data.length>5});
    }
    return response({start,end,trace});
  } catch {
    return response({error:'No se pudo verificar el respaldo de stock y transporte para el período.'},503);
  }
}
