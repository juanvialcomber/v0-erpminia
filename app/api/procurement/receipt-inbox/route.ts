export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { receiptQuantityError } from '@/lib/procurement/receipt-quantities.mjs';
import { atomicClosePreviewAllowed } from '@/lib/maintenance/atomic-close-api.mjs';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';

export async function GET(request: NextRequest) {
  if (typeof process !== 'undefined' && process.env.VERCEL_ENV === 'preview' && !atomicClosePreviewAllowed(process.env)) {
    return NextResponse.json({ error: 'Preview sin aislamiento de base de datos verificado.', code: 'RECEIPT_PREVIEW_UNAVAILABLE' }, { status: 503 });
  }
  const access = await requireModuleAccess(request, MODULE_KEYS.BODEGA_INVENTARIO);
  if (!access.authorized) return access.response;

  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;

  try {
    const { data: coverage, error: coverageError } = await context.supabase
      .from('procurement_receipt_coverage_v1')
      .select('purchase_order_id,order_number,order_date,supplier_name,total_amount,currency,order_origin,line_count,ordered_qty,received_qty,pending_qty,receipt_count,last_received_at,receipt_state,human_action_now')
      .eq('organization_id', context.organizationId)
      .eq('order_origin', 'motil_native')
      .eq('human_action_now', true)
      .order('order_date', { ascending: true })
      .limit(100);
    if (coverageError) throw coverageError;

    const orderIds = (coverage || []).map((row) => row.purchase_order_id);
    const { data: lines, error: linesError } = orderIds.length
      ? await context.supabase
          .from('canonical_purchase_order_lines_v1')
          .select('id,purchase_order_id,line_number,product_code,description,quantity,quantity_received,unit,canonical_product_id')
          .eq('organization_id', context.organizationId)
          .in('purchase_order_id', orderIds)
          .order('line_number')
      : { data: [], error: null };
    if (linesError) throw linesError;

    const { count: legacyCount, error: legacyError } = await context.supabase
      .from('procurement_receipt_coverage_v1')
      .select('purchase_order_id', { count: 'exact', head: true })
      .eq('organization_id', context.organizationId)
      .eq('order_origin', 'legacy_import');
    if (legacyError) throw legacyError;

    // Return selectable canonical warehouse codes in preview only; no default.
    const receiptPreview = typeof process !== 'undefined' && process.env.VERCEL_ENV === 'preview';
    const warehouseOptions = receiptPreview ? await context.supabase.from('warehouses')
      .select('id,code,name').eq('organization_id', context.organizationId).eq('status','active').order('code') : { data: [], error: null };
    if (warehouseOptions.error) throw warehouseOptions.error;

    return NextResponse.json({
      receiptPreview,
      receiptActorScope: receiptPreview ? context.organizationId+':'+context.userId : undefined,
      warehouses: warehouseOptions.data || [],
      pending: coverage || [],
      lines: lines || [],
      summary: {
        pendingNativeOrders: (coverage || []).length,
        legacyOrdersExcluded: legacyCount || 0,
      },
      responsibility: {
        ownerCargo: 'JEFE BODEGA',
        supervisorCargo: 'Jefe de Planificación',
      },
      canReceive: access.canWrite,
      policy: {
        legacyStatusIsPhysicalEvidence: false,
        invoiceIsPhysicalReceiptEvidence: false,
      },
    });
  } catch (error) {
    console.error('[procurement/receipt-inbox][GET]', error);
    return NextResponse.json({ error: 'No fue posible cargar las recepciones pendientes.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  if (typeof process !== 'undefined' && process.env.VERCEL_ENV === 'preview' && !atomicClosePreviewAllowed(process.env)) {
    return NextResponse.json({ error: 'Preview sin aislamiento de base de datos verificado.', code: 'RECEIPT_PREVIEW_UNAVAILABLE' }, { status: 503 });
  }
  const access = await requireModuleAccess(request, MODULE_KEYS.BODEGA_INVENTARIO, true);
  if (!access.authorized) return access.response;

  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;

  try {
    const body = await request.json().catch(() => null);
    const purchaseOrderId = String(body?.purchaseOrderId || '').trim();
    const lines = Array.isArray(body?.lines) ? body.lines : [];

    if (!purchaseOrderId || !lines.length) {
      return NextResponse.json({ error: 'Selecciona una OC e ingresa cantidades recibidas.' }, { status: 400 });
    }

    const { data: order, error: orderError } = await context.supabase
      .from('procurement_receipt_coverage_v1')
      .select('purchase_order_id,order_origin,human_action_now')
      .eq('organization_id', context.organizationId)
      .eq('purchase_order_id', purchaseOrderId)
      .maybeSingle();
    if (orderError) throw orderError;
    if (!order || order.order_origin !== 'motil_native') {
      return NextResponse.json({ error: 'Sólo se pueden recepcionar OCs nativas MOTIL desde esta bandeja.' }, { status: 400 });
    }
    if (!order.human_action_now && !(typeof process !== 'undefined' && process.env.VERCEL_ENV === 'preview')) {
      return NextResponse.json({ error: 'Esta OC ya no tiene recepción pendiente.' }, { status: 409 });
    }

    for (const line of lines) {
      const quantityError = receiptQuantityError(line);
      if (quantityError) return NextResponse.json({ error: quantityError, code: 'RECEIPT_INPUT_INVALID', retryable: false }, { status: 400 });
    }

    // MB-12 is preview-only. getOrganizationContext already verifies the
    // isolated database project before any preview mutation.
    if (typeof process !== 'undefined' && process.env.VERCEL_ENV === 'preview') {
      const requestId = String(body?.requestId || '').trim();
      const warehouseCode = typeof body?.warehouseCode === 'string' ? body.warehouseCode.trim() : '';
      if (!warehouseCode || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) {
        return NextResponse.json({ error: 'Selecciona una bodega activa y conserva el identificador de esta solicitud de recepción.', code: 'RECEIPT_INPUT_INVALID', retryable: false }, { status: 400 });
      }
      try {
        const capability = await context.supabase.rpc('motil_purchase_receipt_preview_ready_v2');
        if (capability.error || capability.data !== true) {
          return NextResponse.json({ error: 'La recepción segura no está habilitada en este preview aislado.', code: 'RECEIPT_PREVIEW_UNAVAILABLE', retryable: true }, { status: 503 });
        }
        const receipt = await context.supabase.rpc('motil_receive_purchase_order_preview_v2', {
          p_organization_id: context.organizationId,
          p_purchase_order_id: purchaseOrderId,
          p_lines: lines,
          p_warehouse_code: warehouseCode,
          p_request_id: requestId,
          p_received_by: context.userId,
          p_received_by_name: context.userName || context.userEmail || null,
          p_notes: body?.notes || null,
        });
        if (receipt.error) {
          const descriptions: Record<string,string> = {
            RECEIPT_ACTOR_DENIED: 'No tienes autorización para registrar esta recepción.',
            RECEIPT_ACTOR_IDENTITY_AMBIGUOUS: 'No se pudo confirmar la identidad de quien registra la recepción.',
            RECEIPT_LINKAGE_INVALID: 'La OC no tiene una vinculación verificable con la organización.',
            RECEIPT_LINKAGE_CHANGED: 'La relación entre OC, solicitud y OT cambió. Actualiza antes de continuar.',
            RECEIPT_WAREHOUSE_INVALID: 'Selecciona una bodega activa de la organización.',
            RECEIPT_REQUEST_CONFLICT: 'Esta solicitud ya está asociada a otra recepción o cambió su contenido.',
            RECEIPT_ORDER_NOT_OPEN: 'La OC no tiene recepción pendiente.',
            RECEIPT_LINE_INVALID: 'La línea no pertenece a esta OC.',
            RECEIPT_INPUT_INVALID: 'Revisa las cantidades e identificadores de la recepción.',
            RECEIPT_QUANTITY_INVALID: 'Las cantidades no coinciden o exceden seis decimales.',
            RECEIPT_EXCEEDS_ORDERED: 'La recepción excede la cantidad ordenada.',
            RECEIPT_PRODUCT_INVALID: 'No se pudo confirmar el producto canónico.',
            RECEIPT_COST_UNVERIFIED: 'No se pudo confirmar el costo o saldo de inventario.',
            RECEIPT_STOCK_IDENTITY_AMBIGUOUS: 'El producto, lote o vencimiento no coincide con una posición única.',
            RECEIPT_LEGACY_BATCH_CONFLICT: 'Ese lote ya existe en otra posición. Debe conciliarse antes de recibir.',
          };
          const code = String(receipt.error.message || '');
          if (Object.hasOwn(descriptions, code)) {
            return NextResponse.json({ error: descriptions[code], code, retryable: false }, { status: receipt.error.code === '42501' ? 403 : receipt.error.code === '22023' ? 400 : 409 });
          }
          return NextResponse.json({ error: 'No se pudo confirmar si se registró la recepción. Reintenta sin cambiar el identificador ni los datos.', code: 'RECEIPT_RESULT_UNKNOWN', retryable: true }, { status: 503 });
        }
        if (typeof receipt.data !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(receipt.data)) {
          return NextResponse.json({ error: 'No se pudo confirmar la recepción. Reintenta sin cambiar el identificador ni los datos.', code: 'RECEIPT_RESULT_UNKNOWN', retryable: true }, { status: 503 });
        }
        return NextResponse.json({ ok: true, receiptId: receipt.data }, { status: 200 });
      } catch {
        return NextResponse.json({ error: 'No se pudo confirmar si se registró la recepción. Reintenta sin cambiar el identificador ni los datos.', code: 'RECEIPT_RESULT_UNKNOWN', retryable: true }, { status: 503 });
      }
    }

    const { data, error } = await context.supabase.rpc('receive_purchase_order', {
      p_purchase_order_id: purchaseOrderId,
      p_lines: lines,
      p_warehouse_code: body?.warehouseCode || null,
      p_received_by: context.userId,
      p_received_by_name: context.userName || context.userEmail || null,
      p_notes: body?.notes || null,
    });
    if (error) throw error;

    return NextResponse.json({ ok: true, receiptId: data });
  } catch (error) {
    console.error('[procurement/receipt-inbox][POST]', error);
    return NextResponse.json({ error: 'No fue posible registrar la recepción.' }, { status: 500 });
  }
}
