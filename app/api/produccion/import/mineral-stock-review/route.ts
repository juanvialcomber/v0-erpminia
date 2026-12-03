import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { parseMineralStockReview, stockReviewFileLimit } from '@/lib/production/mineral-stock-review';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const respond = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.PROD_OPERACIONES);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  return respond({ canReview: access.canWrite });
}

export async function POST(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.PROD_OPERACIONES, true);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  if (Number(request.headers.get('content-length')) > stockReviewFileLimit + 16 * 1024) {
    return respond({ error: 'El archivo supera el límite de 4 MiB.' }, 413);
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File) || !file.size) return respond({ error: 'Selecciona el archivo de stock.' }, 400);
  if (file.size > stockReviewFileLimit) return respond({ error: 'El archivo supera el límite de 4 MiB.' }, 413);
  try {
    const review = parseMineralStockReview(file.name, Buffer.from(await file.arrayBuffer()));
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
    if (review.cutoff > today) return respond({ error: 'El corte no puede ser posterior a hoy.' }, 422);
    return respond(review);
  } catch (error) {
    return respond({ error: error instanceof Error ? error.message : 'No se pudo leer el archivo de stock.' }, 422);
  }
}
