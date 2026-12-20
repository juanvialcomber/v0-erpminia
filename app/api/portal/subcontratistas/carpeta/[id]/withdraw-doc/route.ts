import { NextRequest, NextResponse } from 'next/server';
import { LAPATAGUA_ORGANIZATION_ID } from '@/lib/api/lapatagua-eecc-portal';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { resolvePortalSession, verifySubcontractorCookieValue } from '@/lib/subcontractor-session';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await verifySubcontractorCookieValue(request.cookies.get('subcontractor_token')?.value);
  if (!session) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });

  const { id: carpetaId } = await params;
  const supabase = getSupabaseServerClient();
  const access = await resolvePortalSession(supabase, session.user);
  if (!access) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  if (access.carpeta?.id !== carpetaId) {
    return NextResponse.json({ error: 'Carpeta no autorizada' }, { status: 403 });
  }
  if (access.carpeta.status !== 'pendiente' || access.carpeta.submitted_at) {
    return NextResponse.json({ error: 'Solo puedes retirar archivos antes del primer envío a Legal.' }, { status: 409 });
  }

  const payload: unknown = await request.json().catch(() => null);
  const { slotIndex, filePath } = (payload ?? {}) as Record<string, unknown>;
  if (typeof slotIndex !== 'number' || !Number.isInteger(slotIndex) || slotIndex < 1 ||
      typeof filePath !== 'string' || !filePath || filePath.length > 2048) {
    return NextResponse.json({ error: 'Selecciona el archivo que quieres retirar.' }, { status: 400 });
  }

  const { data, error } = await supabase.rpc('eecc_portal_withdraw_draft_document', {
    p_organization_id: LAPATAGUA_ORGANIZATION_ID,
    p_eecc_id: session.user.eecc_id,
    p_revision: session.user.account_revision,
    p_rut: session.user.rut,
    p_folder_id: carpetaId,
    p_slot_index: slotIndex,
    p_expected_path: filePath,
  });

  if (error) {
    console.error('[portal-subcontratistas] file withdrawal failed', error.code);
    return NextResponse.json({ error: 'No se pudo retirar el archivo. Intenta más tarde.' }, { status: 503 });
  }
  if (!data) {
    return NextResponse.json({ error: 'El archivo o la carpeta cambió. Actualiza antes de volver a intentar.' }, { status: 409 });
  }
  return NextResponse.json({ message: 'Archivo retirado de la carpeta.' });
}
