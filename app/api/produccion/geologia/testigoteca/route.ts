import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { getModuleAccessLevel, MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import {catalogBoxEvidence,reportedBoxCounts} from '@/lib/geology-ai/testigoteca-reported-counts.mjs';
import { boxCode, holeSearch, TESTIGOTECA_UUID, testigotecaAction } from '@/lib/geology-ai/testigoteca-input.mjs';

export const dynamic = 'force-dynamic';
const BOX_FIELDS = 'id,drill_hole_id,box_code,box_number,from_m,to_m,storage_location,received_at,version';
const HOLE_FIELDS = 'id,hole_code,drilling_domain,campaign_id,mine_source_id,mine_sector_id,drilled_depth_m,planned_depth_m,drill_rig_asset_id,status';
const HOLE_DETAIL_FIELDS = `id,hole_code,drilling_domain,campaign_id,mine_source_id,mine_sector_id,drilled_depth_m,planned_depth_m,drill_rig_asset_id,status,collar_easting,collar_northing,collar_elevation,coordinate_reference` as const;
const MOVEMENT_PAGE_SIZE = 30;
const headers = { 'Cache-Control': 'private, no-store' };
const response = (data: object, status = 200) => NextResponse.json(data, { status, headers });
function migrationMissing(error: { code?: string } | null | undefined) {
  return ['PGRST202', 'PGRST205', '42P01', '42883'].includes(error?.code || '');
}

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.PROD_GEOLOGIA);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const { supabase, organizationId } = context;

  try {
    const query = request.nextUrl.searchParams;
    const holeId = query.get('holeId');
    const boxId = query.get('boxId');
    if (boxId !== null && (!holeId || !TESTIGOTECA_UUID.test(boxId))) return response({ error: 'Identificador de caja inválido.' }, 400);
    const needle = query.get('q')?.trim() || '';
    if (holeId !== null && !TESTIGOTECA_UUID.test(holeId)) return response({ error: 'Identificador de sondaje inválido.' }, 400);
    if (needle && !holeSearch(needle)) return response({ error: 'Busca por código de sondaje o caja.' }, 400);
    const canWrite = await getModuleAccessLevel(context.userId, context.role, MODULE_KEYS.PROD_GEOLOGIA) === 'ED';
    if (!holeId && query.get('history') === 'box') return response({ error: 'Selecciona un sondaje.' }, 400);
    if (!holeId) {
      const exactBoxCode = boxCode(needle);
      let holeQuery = supabase.from('production_drill_holes').select(HOLE_FIELDS).eq('organization_id', organizationId);
      if (needle) holeQuery = holeQuery.ilike('hole_code', '%' + needle.replace(/_/g, '\\_') + '%');
      const [holes, physical, reported] = await Promise.all([
        holeQuery.order('hole_code').order('id').limit(41),
        exactBoxCode
          ? supabase.from('production_geology_core_boxes').select(BOX_FIELDS).eq('organization_id', organizationId).eq('box_code', exactBoxCode).maybeSingle()
          : supabase.from('production_geology_core_boxes').select('id',{head:true,count:'exact'}).eq('organization_id', organizationId),
        needle ? null : supabase.from('production_drilling_source_reports')
          .select('operation_date',{count:'exact'}).eq('organization_id',organizationId)
          .not('canonical_drill_hole_id','is',null).not('box_count','is',null)
          .order('operation_date',{ascending:false,nullsFirst:false}).limit(1),
      ]);
      if (holes.error || (physical.error && !migrationMissing(physical.error))) return response({ error: 'No se pudo consultar la testigoteca.' }, 500);
      return response({ holes: (holes.data || []).slice(0, 40), more: (holes.data || []).length > 40,
        boxMatch: exactBoxCode ? physical.data : null, inventoryReady: !physical.error, canWrite,
        boxEvidence: needle ? null : catalogBoxEvidence(physical,reported) });
    }

    const hole = await supabase.from('production_drill_holes').select(HOLE_DETAIL_FIELDS)
      .eq('organization_id', organizationId).eq('id', holeId).maybeSingle();
    if (hole.error) return response({ error: 'No se pudo consultar el sondaje.' }, 500);
    if (!hole.data) return response({ error: 'Sondaje no encontrado.' }, 404);
    const h = hole.data;
    const movementQuery = () => supabase.from('production_geology_core_box_events')
      .select('box_id,event_type,previous_location,storage_location,reason,actor_id,recorded_at,version,production_geology_core_boxes!inner(drill_hole_id,box_code)')
      .eq('organization_id', organizationId).eq('production_geology_core_boxes.organization_id', organizationId)
      .eq('production_geology_core_boxes.drill_hole_id', holeId);
    type MovementRows = NonNullable<Awaited<ReturnType<typeof movementQuery>>['data']>;
    async function withActorNames(rows: MovementRows) {
      const actorIds = [...new Set(rows.map(e => e.actor_id).filter((id): id is string => typeof id === 'string' && TESTIGOTECA_UUID.test(id)))];
      const actors = actorIds.length ? await supabase.from('profiles').select('id,full_name')
        .eq('organization_id', organizationId).in('id', actorIds) : {data:[],error:null};
      if (actors.error) return null;
      const names = new Map((actors.data || []).map(p => [p.id, p.full_name]));
      return rows.map(({actor_id, ...event}) => ({...event, actorName: names.get(actor_id) || null}));
    }

    if (query.get('history') === 'box') {
      if (!boxId) return response({ error: 'Selecciona una caja para consultar su historial.' }, 400);
      const before = query.get('beforeVersion');
      const cursor = before === null ? null : Number(before);
      if (before !== null && (!/^[1-9][0-9]{0,9}$/.test(before) || cursor === null || cursor > 2147483647)) {
        return response({ error: 'Página de movimientos inválida.' }, 400);
      }
      const box = await supabase.from('production_geology_core_boxes').select('id')
        .eq('organization_id', organizationId).eq('drill_hole_id', holeId).eq('id', boxId).maybeSingle();
      if (box.error) return response({ error: 'No se pudo verificar la caja.' }, migrationMissing(box.error) ? 503 : 500);
      if (!box.data) return response({ error: 'Caja no encontrada en este sondaje.' }, 404);
      const scoped = movementQuery().eq('box_id', boxId);
      if (cursor !== null) scoped.lt('version', cursor);
      const page = await scoped.order('version', {ascending:false}).limit(MOVEMENT_PAGE_SIZE + 1);
      if (page.error) return response({ error: 'No se pudo consultar el historial de la caja.' }, migrationMissing(page.error) ? 503 : 500);
      const rows = page.data || [];
      const visible = rows.slice(0, MOVEMENT_PAGE_SIZE);
      const movements = await withActorNames(visible);
      if (!movements) return response({ error: 'No se pudo verificar el historial de custodia.' }, 500);
      return response({ movements, nextBeforeVersion: rows.length > MOVEMENT_PAGE_SIZE ? visible[MOVEMENT_PAGE_SIZE - 1].version : null });
    }
    const [boxes, movements, reports, profile, photos, exactBox] = await Promise.all([
      supabase.from('production_geology_core_boxes').select(BOX_FIELDS)
        .eq('organization_id', organizationId).eq('drill_hole_id', holeId).order('box_number').limit(501),
      movementQuery().order('recorded_at',{ascending:false}).order('box_id').order('version',{ascending:false}).limit(MOVEMENT_PAGE_SIZE),
      supabase.from('production_drilling_source_reports')
        .select('id,canonical_asset_id,operation_date,source_file,source_sheet,source_row,source_file_sha256,shift_code_raw,box_count')
        .eq('organization_id', organizationId).eq('canonical_drill_hole_id', holeId).order('operation_date',{ascending:false,nullsFirst:false}).order('id').limit(1001),
      supabase.from('production_geology_hole_profile_v1').select('mine_name,sector_name,orientation_confidence,interval_count,survey_evidence_count')
        .eq('organization_id', organizationId).eq('drill_hole_id', holeId).maybeSingle(),
      supabase.from('production_geology_core_images').select('id',{head:true,count:'exact'})
        .eq('organization_id', organizationId).eq('drill_hole_id', holeId),
      boxId ? supabase.from('production_geology_core_boxes').select(BOX_FIELDS)
        .eq('organization_id', organizationId).eq('drill_hole_id', holeId).eq('id', boxId).maybeSingle() : { data:null,error:null },
    ]);
    const inventoryReady = !boxes.error && !movements.error && !exactBox.error;
    if (reports.error || profile.error || photos.error || (boxes.error && !migrationMissing(boxes.error)) || (movements.error && !migrationMissing(movements.error)) || (exactBox.error && !migrationMissing(exactBox.error))) {
      return response({ error: 'No se pudo verificar la ficha del sondaje.' }, 500);
    }
    const reportsByRig = new Map<string, NonNullable<typeof reports.data>>();
    for (const row of (reports.data || []).slice(0, 1000)) {
      const assetId = row.canonical_asset_id;
      if (typeof assetId !== 'string' || !TESTIGOTECA_UUID.test(assetId)) continue;
      const list = reportsByRig.get(assetId) || [];
      list.push(row);
      reportsByRig.set(assetId, list);
    }
    const rigIds = [...new Set([...reportsByRig.keys(), ...[h.drill_rig_asset_id].filter((id): id is string => typeof id === 'string' && TESTIGOTECA_UUID.test(id))])];
    const rigs = rigIds.length ? await supabase.from('maintenance_canonical_assets_v1').select('id,asset_code,name').eq('organization_id', organizationId).in('id', rigIds) : { data: [], error: null };
    if (rigs.error) return response({ error: 'No se pudo verificar el catálogo de sondas.' }, 500);
    const rigMap = new Map((rigs.data || []).map(r => [r.id, r]));
    const boxRows = (boxes.data || []).slice(0, 500);
    const matchedBox = exactBox.data;
    if (matchedBox && !boxRows.some(b => b.id === matchedBox.id)) boxRows.push(matchedBox);
    const eventRows = await withActorNames(movements.data || []);
    if (!eventRows) return response({ error: 'No se pudo verificar el historial de custodia.' }, 500);
    return response({ hole: h, profile: profile.data, inventoryReady, canWrite,
      boxes: boxRows, moreBoxes: (boxes.data || []).length > 500,
      movements: eventRows,
      holeImages: photos.count,
      rigEvidenceTruncated: (reports.data || []).length > 1000,
      reportedBoxes: reportedBoxCounts((reports.data || []).slice(0,1000),(reports.data || []).length <=1000),
      rigs: rigIds.map(id => {
        const evidence = reportsByRig.get(id) || [];
        return { id, code: rigMap.get(id)?.asset_code || null, name: rigMap.get(id)?.name || null,
          linkedInHole: h.drill_rig_asset_id === id, reports: evidence.length,
          recent: evidence.slice(0, 3).map(x => ({ date: x.operation_date, file: x.source_file, sheet: x.source_sheet, row: x.source_row })) };
      }),
    });
  } catch {
    return response({ error: 'No se pudo consultar la testigoteca.' }, 500);
  }
}

export async function POST(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.PROD_GEOLOGIA, true);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const payload = testigotecaAction(await request.json().catch(() => null));
  if (!payload) return response({ error: 'Verifica el código, los metros desde/hasta, la ubicación y el motivo.' }, 400);
  const common = { p_organization_id: context.organizationId, p_actor_id: context.userId, p_location: payload.location, p_reason: payload.reason };
  const result = payload.action === 'receive'
    ? await context.supabase.rpc('geology_receive_core_box_v1', {
      ...common, p_hole_id: payload.holeId, p_code: payload.code, p_number: payload.number, p_from: payload.from, p_to: payload.to,
    })
    : await context.supabase.rpc('geology_relocate_core_box_v1', { ...common, p_box_id: payload.boxId, p_expected_version: payload.version });
  if (!result.error) return response({ box: result.data }, payload.action === 'receive' ? 201 : 200);
  if (migrationMissing(result.error)) return response({ error: 'El inventario físico aún no está configurado.' }, 503);
  const status = ({ '23505': 409, '55000': 409, '22023': 400, '23514': 400, 'P0002': 404, '42501': 403 } as Record<string, number>)[result.error.code] || 500;
  const message = result.error.code === '23505' ? 'El código, número de caja o intervalo ya existe para este registro.' :
    status < 500 && result.error.code !== '23514' ? result.error.message : 'No se pudo guardar. Verifica los datos de la caja.';
  return response({ error: message }, status);
}
