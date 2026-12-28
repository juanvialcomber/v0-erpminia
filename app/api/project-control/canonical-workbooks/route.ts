export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { createHash, randomUUID } from 'node:crypto';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { validateWorkbookZip } from '@/lib/project-control/budget-workbook-zip';
import { budgetCostControl } from '@/lib/finance/budget-cost-control.mjs';
import { currentChileDate } from '@/lib/production/engineering-plan-period.mjs';

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers });
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const bucket = 'document-intake';
const marker = { kind: 'budget_workbook', fiscal_year: 2027 };
const uuid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

async function access(request: NextRequest, write: boolean) {
  const context = await getOrganizationContext(request);
  if (!context.ok) return { response: context.response };
  const read = await context.supabase.rpc('budget_workbook_read_access_v1', { p_org: context.organizationId, p_actor: context.userId });
  if (read.error || read.data !== true) return { response: fail('Sin acceso al documento presupuestario.', 403) };
  const guard = await requireModuleAccess(request, MODULE_KEYS.FIN_FINANZAS, write);
  let canEdit = false;
  if (guard.authorized && guard.user.id === context.userId && guard.organizationId === context.organizationId) {
    const result = await context.supabase.rpc('project_control_budget_workspace_v1', { p_org: context.organizationId, p_actor: context.userId, p_year: 2027, p_version: null });
    canEdit = !result.error && result.data?.can_edit === true;
  }
  if (write && !canEdit) return { response: fail('Solo lectura.', 403) };
  return { context, canEdit };
}

export async function GET(request: NextRequest) {
  const a = await access(request, false);
  if (!a.context) return a.response;
  if (request.nextUrl.searchParams.get('access') === '1') return NextResponse.json({ allowed: true }, { headers });
  const id = request.nextUrl.searchParams.get('id');
  const summary = request.nextUrl.searchParams.get('costControl') === '1';
  if (summary && (id || request.nextUrl.searchParams.has('download'))) return fail('Selecciona el resumen o el archivo original.');
  let q = a.context.supabase.from('document_intake_items').select('id,original_name,sha256,file_size_bytes,storage_path,created_at')
    .eq('organization_id', a.context.organizationId).eq('area', 'finanzas').eq('storage_bucket', bucket).eq('status', 'classified').contains('metadata', marker);
  if (!id && !summary) {
    const { data, error } = await q.order('created_at', { ascending: false }).limit(100);
    if (error) return fail('No se pudieron consultar los documentos.', 503);
    return NextResponse.json({ documents: (data ?? []).map(({ storage_path, ...item }) => item), can_edit: a.canEdit }, { headers });
  }
  if (id && !uuid(id)) return fail('Documento inválido.');
  const selected = summary ? await q.order('created_at', { ascending: false }).limit(2) : null;
  if (selected?.error) return fail('No se pudieron consultar los documentos.', 503);
  if (summary && !selected?.data?.length) return NextResponse.json({document:null,control:null},{headers});
  if (summary && selected!.data!.length>1 && selected!.data![0].created_at===selected!.data![1].created_at) return fail('Versiones del documento en conflicto.',409);
  const { data: doc, error } = summary ? {data:selected!.data![0],error:null} : await q.eq('id', id!).maybeSingle();
  if (error || !doc || doc.file_size_bytes > 2 * 1024 * 1024) return fail('Documento no disponible.', 404);
  const downloaded = await a.context.supabase.storage.from(bucket).download(doc.storage_path);
  if (downloaded.error || !downloaded.data) return fail('Archivo no disponible.', 503);
  const bytes = new Uint8Array(await downloaded.data.arrayBuffer());
  if (bytes.length !== Number(doc.file_size_bytes) || digest(bytes) !== doc.sha256) return fail('El archivo no coincide con su registro.', 409);
  if (request.nextUrl.searchParams.get('download') === '1') {
    return new NextResponse(bytes, { headers: { ...headers, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="presupuesto-2027.xlsx"' } });
  }
  try {
    validateWorkbookZip(bytes);
    const xlsx = await import('xlsx');
    const wanted = ['Ppto Original 2027','Real 2027'];
    const book = xlsx.read(bytes, { type: 'array', cellFormula: true, cellText: true, cellDates: false, ...(summary?{sheets:wanted}:{}) });
    const sheets = book.SheetNames.filter(name=>!summary||wanted.includes(name)).filter(name=>book.Sheets[name]).map((name) => {
      const sheet = book.Sheets[name] as Record<string, unknown>;
      const cells = Object.entries(sheet).filter(([key]) => !key.startsWith('!')).map(([address, value]) => {
        const cell = value as { v?: unknown; w?: string; f?: string; t?: string };
        return { address, value: cell.w ?? (cell.v == null ? '' : String(cell.v)), formula: cell.f ?? null, error: cell.t === 'e', rawNumber: cell.t === 'n' && typeof cell.v === 'number' && Number.isFinite(cell.v) ? cell.v : null };
      });
      return { name, range: sheet['!ref'] ?? '', cells };
    });
    const document = { id: doc.id, name: doc.original_name, sha256: doc.sha256, created_at: doc.created_at };
    if(summary){const today=currentChileDate();const month=today.startsWith('2027-')?Number(today.slice(5,7)):today<'2027-01-01'?1:12;return NextResponse.json({document,control:budgetCostControl({sheets},month,today)},{headers});}
    return NextResponse.json({ document, sheets }, { headers });
  } catch { return fail('No se pudo leer el Excel almacenado.', 422); }
}

export async function POST(request: NextRequest) {
  const a = await access(request, true);
  if (!a.context) return a.response;
  if (Number(request.headers.get('content-length') ?? 0) > 3 * 1024 * 1024) return fail('Archivo demasiado grande.', 413);
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File) || !file.name.toLowerCase().endsWith('.xlsx') || file.name.length > 255 || file.size === 0 || file.size > 2 * 1024 * 1024) return fail('Selecciona un archivo XLSX de hasta 2 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    validateWorkbookZip(bytes);
    const xlsx = await import('xlsx');
    const book = xlsx.read(bytes, { type: 'array', cellFormula: true });
    const required = ['Ppto Original 2027', 'Real 2027', 'Proyección 3+9', 'Proyección 6+6', 'Proyección 9+3', 'Seguimiento Trimestral'];
    if (required.some(name => !book.SheetNames.includes(name))) return fail('El archivo no contiene todas las hojas del presupuesto 2027.');
  } catch { return fail('El archivo no es un Excel válido o excede los límites de lectura.'); }
  const hash = digest(bytes);
  const existing = await a.context.supabase.from('document_intake_items').select('id').eq('organization_id', a.context.organizationId).eq('sha256', hash).contains('metadata', marker).maybeSingle();
  if (existing.error) return fail('No se pudo verificar el documento.', 503);
  if (existing.data) return NextResponse.json({ id: existing.data.id, existing: true }, { headers });
  const path = `presupuestos/${a.context.organizationId}/2027/${randomUUID()}.xlsx`;
  const upload = await a.context.supabase.storage.from(bucket).upload(path, bytes, { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', upsert: false });
  if (upload.error) return fail('No se pudo guardar el archivo.', 503);
  const inserted = await a.context.supabase.from('document_intake_items').insert({ organization_id: a.context.organizationId, storage_bucket: bucket, storage_path: path, original_name: file.name, mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', file_size_bytes: bytes.length, sha256: hash, source: 'area_upload', area: 'finanzas', status: 'classified', metadata: marker, uploaded_by: a.context.userId, classified_at: new Date().toISOString() }).select('id').single();
  if (inserted.error || !inserted.data) {
    await a.context.supabase.storage.from(bucket).remove([path]);
    return fail('No se pudo registrar el documento.', 503);
  }
  return NextResponse.json({ id: inserted.data.id }, { headers });
}
