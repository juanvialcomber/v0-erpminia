import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { TESTIGOTECA_UUID } from '@/lib/geology-ai/testigoteca-input.mjs';
import { sampleBoxCoverage } from '@/lib/geology-ai/testigoteca-sample-coverage.mjs';

export const dynamic = 'force-dynamic';
const SAMPLE_LIMIT = 100;
const BOX_LIMIT = 500;
const response = (body: object, status = 200) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store' },
});

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.PROD_GEOLOGIA);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const { supabase, organizationId } = context;
  const holeId = request.nextUrl.searchParams.get('holeId');
  if (!holeId || !TESTIGOTECA_UUID.test(holeId)) return response({ error: 'Identificador de sondaje inválido.' }, 400);
  const hole = await supabase.from('production_drill_holes').select('id')
    .eq('organization_id', organizationId).eq('id', holeId).maybeSingle();
  if (hole.error) return response({ error: 'No se pudo verificar el sondaje.' }, 500);
  if (!hole.data) return response({ error: 'Sondaje no encontrado.' }, 404);

  const [samples, boxes] = await Promise.all([
    supabase.from('production_chemistry_samples').select('id,sample_code,depth_from_m,depth_to_m,sample_date,validation_status,source_file')
      .eq('organization_id', organizationId).eq('drill_hole_id', holeId)
      .order('sample_date', {ascending:false, nullsFirst:false}).order('id').limit(SAMPLE_LIMIT + 1),
    supabase.from('production_geology_core_boxes').select('id,box_code,from_m,to_m')
      .eq('organization_id', organizationId).eq('drill_hole_id', holeId)
      .order('from_m').order('id').limit(BOX_LIMIT + 1),
  ]);
  if (samples.error || boxes.error) return response({ error: 'No se pudieron verificar las muestras y sus cajas.' }, 500);
  const allSamples = samples.data || [];
  const boxRows = boxes.data || [];
  const inventoryComplete = boxRows.length <= BOX_LIMIT;
  return response({
    samples: allSamples.slice(0, SAMPLE_LIMIT).map(sample => ({
      ...sample, coverage: sampleBoxCoverage(sample, boxRows.slice(0, BOX_LIMIT), inventoryComplete),
    })),
    moreSamples: allSamples.length > SAMPLE_LIMIT,
    inventoryComplete,
  });
}
