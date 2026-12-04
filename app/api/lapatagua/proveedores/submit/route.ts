import { NextRequest, NextResponse } from 'next/server';
import { getPortalCompany, normalizePortalRut } from '@/lib/api/lapatagua-eecc-portal';
import { getSupabaseServerClient } from '@/lib/supabase-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const company = await getPortalCompany(request);
  if (!company) return NextResponse.json({ error: 'Inicia sesión para continuar.' }, { status: 401 });
  const db = getSupabaseServerClient();
  const { data: folders, error: folderError } = await db.from('carpetas_arranque')
    .select('id, empresa_rut, status')
    .eq('empresa_rut', company.rut)
    .order('created_at', { ascending: false })
    .limit(20);
  if (folderError) return NextResponse.json({ error: 'No se pudo consultar la carpeta.' }, { status: 503 });
  const folder = (folders || []).find((item) => normalizePortalRut(item.empresa_rut) === normalizePortalRut(company.rut));
  if (!folder) return NextResponse.json({ error: 'Aún no hay una carpeta asignada.' }, { status: 404 });
  if (!['pendiente', 'rechazado', 'rechazada'].includes(String(folder.status))) {
    return NextResponse.json({ error: 'La carpeta ya está en revisión o fue aprobada.' }, { status: 409 });
  }
  const { data: documents, error: docsError } = await db.from('carpeta_documentos')
    .select('id, file_name')
    .eq('carpeta_id', folder.id);
  if (docsError) return NextResponse.json({ error: 'No se pudieron consultar los documentos.' }, { status: 503 });
  const count = (documents || []).filter((doc) => Boolean(doc.file_name)).length;
  if (!count) return NextResponse.json({ error: 'Carga al menos un documento antes de enviar.' }, { status: 400 });

  const { error: updateError } = await db.from('carpetas_arranque').update({
    status: 'en_revision_l1',
    submitted_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq('id', folder.id);
  if (updateError) return NextResponse.json({ error: 'No se pudo enviar la carpeta a revisión.' }, { status: 503 });
  return NextResponse.json({ submitted: true, documents_count: count });
}
