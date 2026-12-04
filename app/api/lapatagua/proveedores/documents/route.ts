import { NextRequest, NextResponse } from 'next/server';
import { getPortalCompany, normalizePortalRut } from '@/lib/api/lapatagua-eecc-portal';
import { getSupabaseServerClient } from '@/lib/supabase-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BUCKET = 'module-documents';
const ALLOWED_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);
const sanitize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9.\-]/gi, '_').toLowerCase();

async function getOwnedFolder(company: { id: string; rut: string }) {
  const db = getSupabaseServerClient();
  const { data: folders, error } = await db.from('carpetas_arranque')
    .select('id, empresa_nombre, empresa_rut, status, submitted_at, created_at, compliance_period')
    .eq('empresa_rut', company.rut)
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) throw error;
  const folder = (folders || []).find((item) => normalizePortalRut(item.empresa_rut) === normalizePortalRut(company.rut));
  return { db, folder: folder || null };
}

export async function GET(request: NextRequest) {
  const company = await getPortalCompany(request);
  if (!company) return NextResponse.json({ error: 'Inicia sesión para continuar.' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  try {
    const { db, folder } = await getOwnedFolder(company);
    if (!folder) return NextResponse.json({ folder: null, documents: [] }, { headers: { 'Cache-Control': 'no-store' } });
    const { data: documents, error } = await db.from('carpeta_documentos')
      .select('id, slot_index, documento_nombre, file_name, file_size_bytes, uploaded_at, l1_status, l1_observaciones')
      .eq('carpeta_id', folder.id)
      .order('slot_index');
    if (error) throw error;
    return NextResponse.json({ folder, documents: documents || [] }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'No se pudo cargar la carpeta de documentos.' }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  const company = await getPortalCompany(request);
  if (!company) return NextResponse.json({ error: 'Inicia sesión para continuar.' }, { status: 401 });
  let form: FormData;
  try { form = await request.formData(); } catch {
    return NextResponse.json({ error: 'Formulario inválido.' }, { status: 400 });
  }
  const file = form.get('file');
  const slotIndex = Number(form.get('slot_index'));
  if (!(file instanceof File) || !Number.isInteger(slotIndex) || slotIndex < 1 || slotIndex > 19) {
    return NextResponse.json({ error: 'Selecciona un documento válido.' }, { status: 400 });
  }
  if (!ALLOWED_TYPES.has(file.type)) {
    return NextResponse.json({ error: 'Formato no permitido. Usa PDF, Word o Excel.' }, { status: 400 });
  }
  if (file.size <= 0 || file.size > 50 * 1024 * 1024) {
    return NextResponse.json({ error: 'El archivo debe pesar hasta 50 MB.' }, { status: 400 });
  }

  try {
    const { db, folder } = await getOwnedFolder(company);
    if (!folder) return NextResponse.json({ error: 'Aún no hay una carpeta asignada. Contacta a Legal de La Patagua.' }, { status: 404 });
    if (!['pendiente', 'rechazado', 'rechazada'].includes(String(folder.status))) {
      return NextResponse.json({ error: 'La carpeta está en revisión y no admite cambios.' }, { status: 409 });
    }
    const { data: slot, error: slotError } = await db.from('carpeta_documentos')
      .select('id, file_path')
      .eq('carpeta_id', folder.id)
      .eq('slot_index', slotIndex)
      .maybeSingle();
    if (slotError || !slot) return NextResponse.json({ error: 'El espacio de documento no está disponible.' }, { status: 404 });

    const filename = sanitize(file.name.slice(-160)) || 'documento';
    const filePath = `carpetas/${sanitize(folder.id)}/${slotIndex}_${Date.now()}_${filename}`;
    const { data: uploaded, error: uploadError } = await db.storage.from(BUCKET)
      .upload(filePath, await file.arrayBuffer(), { contentType: file.type, upsert: false });
    if (uploadError || !uploaded) return NextResponse.json({ error: 'No se pudo guardar el archivo.' }, { status: 503 });

    const { data: saved, error: saveError } = await db.from('carpeta_documentos').update({
      file_name: file.name.slice(0, 255),
      file_path: uploaded.path,
      file_size_bytes: file.size,
      uploaded_at: new Date().toISOString(),
      l1_status: null,
      l2_status: null,
      l1_observaciones: null,
      l2_observaciones: null,
      updated_at: new Date().toISOString(),
    }).eq('id', slot.id).select('id, slot_index, documento_nombre, file_name, file_size_bytes, uploaded_at').single();
    if (saveError || !saved) {
      await db.storage.from(BUCKET).remove([uploaded.path]);
      return NextResponse.json({ error: 'No se pudo registrar el documento.' }, { status: 503 });
    }
    if (slot.file_path && slot.file_path !== uploaded.path) await db.storage.from(BUCKET).remove([slot.file_path]);
    return NextResponse.json({ document: saved });
  } catch {
    return NextResponse.json({ error: 'No se pudo guardar el documento.' }, { status: 503 });
  }
}
