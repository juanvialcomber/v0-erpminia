import { NextRequest, NextResponse } from 'next/server';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { loadXlsxModule, sheetToMatrix } from '@/lib/xlsx';

const denied = (message: string, status = 400) => NextResponse.json({ error: message }, { status });
const textFields = ['etapa', 'componente', 'compromiso', 'referencia_rca', 'tipo_control', 'registro_cumplimiento', 'responsable'] as const;
type RcaField = typeof textFields[number];
const validControl = new Set(['seguimiento','registro','ambos']);
const optionalText = (value: unknown) => typeof value === 'string' ? value.trim() : null;
const headerKey = (value: unknown) => String(value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toUpperCase();

function trustedFields(body: unknown, partial = false) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const source = body as Record<string, unknown>;
  const fields: Partial<Record<RcaField, string | null>> & { cumple?: boolean } = {};
  for (const key of textFields) {
    if (!(key in source)) continue;
    const value = source[key];
    if (value !== null && typeof value !== 'string') return null;
    if (key === 'tipo_control' && value !== null && !validControl.has(value as string)) return null;
    fields[key] = optionalText(value);
  }
  if ('cumple' in source) {
    if (typeof source.cumple !== 'boolean') return null;
    fields.cumple = source.cumple;
  }
  if (!partial && (typeof fields.etapa !== 'string' || typeof fields.componente !== 'string' || typeof fields.compromiso !== 'string')) return null;
  return fields;
}

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.SOS_MEDIO_AMBIENTE, false);
  if (!access.authorized) return access.response;
  if (!access.organizationId) return denied('Organización no verificable', 403);
  const organizationId = access.organizationId;
  try {
    const supabase = getSupabaseServerClient();
    const { searchParams } = new URL(request.url);
    const componente = searchParams.get('componente');
    const etapa = searchParams.get('etapa');
    const cumple = searchParams.get('cumple');
    const search = searchParams.get('search');

    let query = supabase
      .from('compromisos_ambientales')
      .select('*')
      .eq('organization_id', organizationId)
      .order('numero', { ascending: true });
    if (componente && componente !== 'todos') query = query.eq('componente', componente);
    if (etapa && etapa !== 'todos') query = query.eq('etapa', etapa);
    if (cumple === 'true') query = query.eq('cumple', true);
    if (cumple === 'false') query = query.eq('cumple', false);
    if (search) query = query.ilike('compromiso', `%${search}%`);

    const { data, error } = await query;
    if (error) throw error;
    const { data: stats, error: statsError } = await supabase
      .from('compromisos_ambientales')
      .select('componente, cumple, etapa')
      .eq('organization_id', organizationId);
    if (statsError) throw statsError;
    const totalCumple = stats?.filter(r => r.cumple).length ?? 0;
    const totalNoCumple = stats?.filter(r => !r.cumple).length ?? 0;
    const porComponente = stats?.reduce((acc: Record<string, number>, r) => {
      acc[r.componente] = (acc[r.componente] ?? 0) + 1;
      return acc;
    }, {});
    return NextResponse.json({
      compromisos: data,
      stats: { total: stats?.length ?? 0, cumple: totalCumple, noCumple: totalNoCumple, porComponente }
    });
  } catch (error) {
    console.error('[sostenibilidad][compromisos-ambientales] GET failed', error instanceof Error ? error.message : 'read failed');
    return denied('No se pudieron consultar los compromisos RCA', 500);
  }
}

export async function POST(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.SOS_MEDIO_AMBIENTE, true);
  if (!access.authorized) return access.response;
  if (!access.organizationId) return denied('Organización no verificable', 403);
  const organizationId = access.organizationId;
  try {
    const contentType = request.headers.get('content-type') ?? '';
    const supabase = getSupabaseServerClient();
    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const file = formData.get('file');
      if (!(file instanceof File) || file.size > 10_000_000) return denied('Archivo ausente o demasiado grande');
      const xlsx = await loadXlsxModule();
      const wb = xlsx.read(Buffer.from(await file.arrayBuffer()), { type: 'buffer', cellDates: true });
      const [headers, ...cells] = sheetToMatrix(xlsx, wb.Sheets[wb.SheetNames[0]], true);
      if (!headers || !headers.some(v => headerKey(v) === 'NUMERO')) return denied('Falta la columna NÚMERO');
      const rows = cells.map(row => Object.fromEntries(headers.map((key, index) => [headerKey(key), row[index]])));
      const valid = rows.filter(r => typeof r['NUMERO'] === 'number');
      if (!valid.length || valid.length > 5000) return denied('No se encontraron registros válidos o se excedió el límite');
      const records = valid.map(r => ({
        organization_id: organizationId,
        numero: r['NUMERO'] as number,
        etapa: optionalText(r['ETAPA DEL PROYECTO']) ?? '',
        componente: optionalText(r['COMPONENTE']) ?? '',
        compromiso: optionalText(r['COMPROMISOS AMBIENTALES']) ?? '',
        referencia_rca: optionalText(r['AREA, SECCION, TITULO, PARRAFO IDENTIFICADO']),
        tipo_control: r['SEGUIMIENTO'] === 'X' && r['REGISTRO'] === 'X' ? 'ambos'
          : r['SEGUIMIENTO'] === 'X' ? 'seguimiento'
          : r['REGISTRO'] === 'X' ? 'registro' : null,
        registro_cumplimiento: optionalText(r['REGISTRO DE CUMPLIMIENTO']),
        cumple: r['CUMPLE'] === 'X',
        responsable: optionalText(r['RESPONSABLE']),
      }));
      if (records.some(r=>!Number.isSafeInteger(r.numero) || r.numero<1) || new Set(records.map(r=>r.numero)).size!==records.length)
        return denied('Folios inválidos o duplicados en el archivo');
      // In a single atomic statement; never overwrite another organization's folio.
      const { error } = await supabase.from('compromisos_ambientales').upsert(records, { onConflict: 'organization_id,numero' });
      if (error) throw error;
      return NextResponse.json({ imported: records.length });
    }

    const body = await request.json();
    const fields = trustedFields(body);
    if (!fields || !Number.isSafeInteger(body?.numero) || body.numero<1) return denied('Registro RCA inválido');
    const { error } = await supabase.from('compromisos_ambientales').insert({ ...fields, numero: body.numero, organization_id: organizationId });
    if (error) throw error;
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[sostenibilidad][compromisos-ambientales] POST failed', error instanceof Error ? error.message : 'write failed');
    return denied('No se pudo guardar el compromiso RCA', 500);
  }
}

export async function PATCH(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.SOS_MEDIO_AMBIENTE, true);
  if (!access.authorized) return access.response;
  if (!access.organizationId) return denied('Organización no verificable', 403);
  const organizationId = access.organizationId;
  try {
    const body = await request.json();
    const fields = trustedFields(body, true);
    if (!body || typeof body.id !== 'string' || !body.id.trim() || !fields || !Object.keys(fields).length) return denied('Registro o campos inválidos');
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase.from('compromisos_ambientales')
      .update({ ...fields, updated_at: new Date().toISOString() })
      .eq('id', body.id)
      .eq('organization_id', organizationId)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    if (!data) return denied('Compromiso RCA no encontrado', 404);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[sostenibilidad][compromisos-ambientales] PATCH failed', error instanceof Error ? error.message : 'write failed');
    return denied('No se pudo actualizar el compromiso RCA', 500);
  }
}
