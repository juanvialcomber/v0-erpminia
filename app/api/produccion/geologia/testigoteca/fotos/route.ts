import { createHash, randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { TESTIGOTECA_UUID } from '@/lib/geology-ai/testigoteca-input.mjs';
import { BOX_PHOTO_LIMIT, boxPhotoExtension, isBoxPhotoKind } from '@/lib/geology-ai/testigoteca-photos.mjs';

export const dynamic = 'force-dynamic';
const bucket = 'geology-core-images';
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (data: object, status = 200) => NextResponse.json(data, { status, headers });
const schemaPending = (code?: string) => ['PGRST204','PGRST205','42P01','42703'].includes(code || '');
const allowed = ['image/jpeg','image/png','image/webp'];

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.PROD_GEOLOGIA);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const boxId = request.nextUrl.searchParams.get('boxId') || '';
  const imageId = request.nextUrl.searchParams.get('imageId');
  if (!TESTIGOTECA_UUID.test(boxId) || (imageId !== null && !TESTIGOTECA_UUID.test(imageId))) {
    return json({ error: 'Identificador inválido.' }, 400);
  }
  if (imageId) {
    const { data, error } = await context.supabase.from('production_geology_core_images')
      .select('storage_path,mime_type').eq('organization_id', context.organizationId).eq('core_box_id', boxId)
      .eq('id', imageId).maybeSingle();
    if (error) return json({ error: 'No se pudo consultar la foto.' }, schemaPending(error.code) ? 503 : 500);
    if (!data || !allowed.includes(data.mime_type) || !data.storage_path.startsWith(context.organizationId + '/testigoteca/' + boxId + '/')) {
      return json({ error: 'Foto no disponible para esta caja.' }, 404);
    }
    const photo = await context.supabase.storage.from(bucket).download(data.storage_path);
    if (photo.error || !photo.data) return json({ error: 'No se pudo recuperar el archivo.' }, 502);
    return new NextResponse(photo.data.stream(), { headers: { ...headers, 'Content-Type': data.mime_type } });
  }
  const { data, error } = await context.supabase.from('production_geology_core_images')
    .select('id,box_photo_kind,created_at,original_filename')
    .eq('organization_id', context.organizationId).eq('core_box_id', boxId)
    .order('created_at', { ascending: false }).limit(51);
  if (error) return json({ error: schemaPending(error.code) ? 'Fotos por caja aún no habilitadas.' : 'No se pudieron consultar las fotos.' }, schemaPending(error.code) ? 503 : 500);
  return json({ images: (data || []).slice(0, 50), more: (data || []).length > 50 });
}

export async function POST(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.PROD_GEOLOGIA, true);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const form = await request.formData().catch(() => null);
  const file = form?.get('image');
  const boxId = form?.get('boxId');
  const kind = form?.get('kind');
  if (typeof boxId !== 'string' || !TESTIGOTECA_UUID.test(boxId) || typeof kind !== 'string' || !isBoxPhotoKind(kind)
      || form?.get('confirmed') !== 'yes' || !(file instanceof File)) {
    return json({ error: 'Selecciona la foto y confirma a qué caja pertenece.' }, 400);
  }
  if (file.size < 1 || file.size > BOX_PHOTO_LIMIT) return json({ error: 'La imagen debe pesar hasta 4 MB.' }, 413);
  const { data: box, error } = await context.supabase.from('production_geology_core_boxes')
    .select('id,drill_hole_id,from_m,to_m').eq('organization_id', context.organizationId).eq('id', boxId).maybeSingle();
  if (error) return json({ error: 'No se pudo consultar el inventario de cajas.' }, schemaPending(error.code) ? 503 : 500);
  if (!box) return json({ error: 'Caja no encontrada.' }, 404);
  const { data: hole, error: holeError } = await context.supabase.from('production_drill_holes').select('hole_code')
    .eq('organization_id', context.organizationId).eq('id', box.drill_hole_id).maybeSingle();
  if (holeError || !hole) return json({ error: 'No se pudo verificar el sondaje de la caja.' }, 409);
  const bytes = Buffer.from(await file.arrayBuffer());
  const extension = boxPhotoExtension(bytes, file.type);
  if (!extension) return json({ error: 'Usa una imagen JPEG, PNG o WebP válida.' }, 400);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const id = randomUUID();
  const storagePath = [context.organizationId,'testigoteca',box.id,id + '.' + extension].join('/');
  const { error: uploadError } = await context.supabase.storage.from(bucket).upload(storagePath, bytes, { contentType: file.type, upsert: false });
  if (uploadError) return json({ error: 'No se pudo guardar el archivo.' }, 502);
  const saved = await context.supabase.from('production_geology_core_images').insert({
    id, organization_id: context.organizationId, drill_hole_id: box.drill_hole_id, core_box_id: box.id,
    hole_code: hole.hole_code, from_m: kind === 'general' ? box.from_m : null, to_m: kind === 'general' ? box.to_m : null,
    box_photo_kind: kind, box_photo_sha256: digest, storage_path: storagePath, original_filename: file.name.slice(0, 250),
    mime_type: file.type, byte_size: file.size, captured_by: context.userId,
    depth_label_visible: form?.get('depthLabelVisible') === 'yes',
    scale_present: form?.get('scalePresent') === 'yes',
  }).select('id').single();
  if (saved.error) {
    // On an ambiguous transport error, leave the private original intact rather than deleting a committed image.
    if (saved.error.code === '23505' || schemaPending(saved.error.code) || /^23/.test(saved.error.code || '')) {
      await context.supabase.storage.from(bucket).remove([storagePath]);
    }
    if (saved.error.code === '23505') return json({ error: 'Esta misma foto ya está registrada en la caja.' }, 409);
    return json({ error: 'No se pudo confirmar el registro. Actualiza la ficha antes de reintentar.' }, schemaPending(saved.error.code) ? 503 : 500);
  }
  return json({ id: saved.data.id }, 201);
}
