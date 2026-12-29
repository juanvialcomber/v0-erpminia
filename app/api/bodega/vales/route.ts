export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { voucherContext } from '@/lib/bodega/voucher-context';
import { readVoucherMovementEvidence } from '@/lib/bodega/read-voucher-movement-evidence';
import { exactVoucherWorkOrder, type VoucherWorkOrderEvidence } from '@/lib/bodega/voucher-work-order-evidence.mjs';
import { parseVoucherFolio } from '@/lib/bodega/voucher-queue.mjs';
import { pendingDeliveryEvidence, pendingDeliveryFilters, pendingOpeningContext, PENDING_DELIVERY_PAGE_SIZE } from '@/lib/bodega/pending-deliveries.mjs';
import { uuid, voucherInput } from '@/lib/bodega/voucher-input.mjs';

export async function GET(request: NextRequest) {
  const gate = await voucherContext(request);
  if (!gate.ok) return gate.response;
  const { context, access, settings } = gate;
  const db = context.supabase;
  const org = context.organizationId;
  try {
    const mode = request.nextUrl.searchParams.get('mode');
    if (mode === 'access') return NextResponse.json({ allowed: true, canRequest: access.can_request }, { headers: { 'Cache-Control': 'private, no-store' } });
    if (mode === 'pending_reconciliation') {
      const headers = { 'Cache-Control': 'private, no-store' };
      // Only users already authorized to read other people's vouchers can
      // see the warehouse-wide pending physical deliveries.
      if (!access.can_approve && !access.can_deliver)
        return NextResponse.json({ error: 'La cola de entregas requiere acceso de Bodega a vales.' }, { status: 403, headers });
      const filters = pendingDeliveryFilters(request.nextUrl.searchParams);
      if (!filters) return NextResponse.json({ error: 'Filtro de entregas inválido.' }, { status: 400, headers });
      const { data: warehouse, error: warehouseError } = await db.from('warehouses').select('id')
        .eq('organization_id', org).eq('code', '002').maybeSingle();
      if (warehouseError) throw warehouseError;
      if (!warehouse) return NextResponse.json({ error: 'Bodega Central (002) no está configurada.' }, { status: 503, headers });

      let pendingQuery = db.from('warehouse_voucher_stock_reconciliation_queue')
        .select('id,canonical_product_id,quantity:quantity::text,unit,created_at,voucher:warehouse_consumption_vouchers!inner(folio:folio::text)', { count: 'exact' })
        .eq('organization_id', org).eq('warehouse_id', warehouse.id).eq('status', 'pending')
        .eq('voucher.organization_id', org).eq('voucher.warehouse_id', warehouse.id);
      if (filters.productId) pendingQuery = pendingQuery.eq('canonical_product_id', filters.productId);
      const from = filters.page * PENDING_DELIVERY_PAGE_SIZE;
      const { data: pending, count, error } = await pendingQuery.order('created_at', { ascending: false })
        .order('id', { ascending: false }).range(from, from + PENDING_DELIVERY_PAGE_SIZE - 1);
      if (error) throw error;
      if (count == null) throw new Error('Pending delivery total unavailable');
      const ids = [...new Set((pending || []).map(row => row.canonical_product_id))];
      const openingEvidenceLimit = PENDING_DELIVERY_PAGE_SIZE * 2;
      const [products, openingEvidence] = ids.length ? await Promise.all([
        db.from('canonical_products_v1').select('id,product_code,name,is_active,validation_status,unit')
          .eq('organization_id', org).in('id', ids),
        db.from('bodega_motil_movement_book_v1')
          .select('count_id,canonical_product_id,organization_id,warehouse_id,publishedAt:created_at,count:bodega_motil_stock_counts_v1!bodega_motil_movement_book_v1_count_id_fkey(id,organization_id,warehouse_id,canonical_product_id,counted_at)', { count: 'exact' })
          .eq('organization_id', org).eq('warehouse_id', warehouse.id).eq('movement_kind', 'opening')
          .eq('posting_state', 'posted').in('canonical_product_id', ids).limit(openingEvidenceLimit),
      ]) : [{ data: [], error: null }, { data: [], error: null, count: 0 }];
      if (products.error) throw products.error;
      const completeOpeningRead = !openingEvidence.error && openingEvidence.count != null
        && openingEvidence.count === openingEvidence.data?.length;
      const rows = pendingOpeningContext(pendingDeliveryEvidence(pending || [], products.data || []),
        completeOpeningRead ? openingEvidence.data : null);
      return NextResponse.json({ rows, total: count, page: filters.page }, { headers });
    }
    if (mode === 'catalog') {
      const q = (request.nextUrl.searchParams.get('q') || '').slice(0, 80).replace(/[%_,().*"\\]/g, ' ').trim();
      if (q.length < 2) return NextResponse.json({ rows: [] });
      const { data, error } = await db.from('canonical_products_v1').select('id,product_code,name,unit').eq('organization_id', org).eq('is_active', true).eq('validation_status', 'valid').or(`product_code.ilike.%${q}%,name.ilike.%${q}%`).limit(30);
      if (error) throw error;
      const productIds = (data || []).map(product => product.id);
      let stockContext = new Map<string, {
        operational_quantity: string | number | null;
        legacy_motil_quantity: string | number | null;
        quantity_delta: string | number | null;
        reconciliation_state: string;
        laudus_stock_date: string | null;
        laudus_synced_at: string | null;
      }>();
      let stockContextUnavailable = false;
      if (productIds.length) {
        const snapshot = await db.from('bodega_inventory_operational_service_v1')
          .select('canonical_product_id,operational_quantity,legacy_motil_quantity,quantity_delta,reconciliation_state,laudus_stock_date,laudus_synced_at')
          .eq('organization_id', org)
          .in('canonical_product_id', productIds);
        if (snapshot.error) stockContextUnavailable = true;
        else stockContext = new Map((snapshot.data || []).map(row => [row.canonical_product_id, row]));
      }

      const motilStockByProduct = new Map<string, { onHand: string | number | null; reserved: string | number | null; available: string | number | null }>();
      let motilStockUnavailable = false;
      if (productIds.length) {
        const motilOpen = await db.from('bodega_motil_pilot_stock_v1')
          .select('canonical_product_id,quantity_on_hand,quantity_reserved,quantity_available')
          .eq('organization_id', org)
          .in('canonical_product_id', productIds);
        if (motilOpen.error) motilStockUnavailable = true;
        else for (const row of motilOpen.data || []) motilStockByProduct.set(row.canonical_product_id, {
          onHand: row.quantity_on_hand, reserved: row.quantity_reserved, available: row.quantity_available,
        });
      }

      const workOrderId = request.nextUrl.searchParams.get('workOrderId');
      const duplicateByProduct = new Map<string, Array<{ folio: number; status: string; remainingQuantity: string | number }>>();
      let duplicateCheckUnavailable = false;
      if (workOrderId && uuid(workOrderId)) {
        let activeVoucherQuery = db.from('warehouse_consumption_vouchers')
          .select('folio,status,requested_by,warehouse_consumption_voucher_lines(canonical_product_id,quantity,delivered)')
          .eq('organization_id', org)
          .eq('work_order_id', workOrderId)
          .in('status', ['pending', 'approved'])
          .gt('expires_at', new Date().toISOString())
          .order('created_at', { ascending: false })
          .limit(200);
        if (!access.can_approve && !access.can_deliver) activeVoucherQuery = activeVoucherQuery.eq('requested_by', context.userId);
        const { data: activeVouchers, error: activeVoucherError } = await activeVoucherQuery;
        if (activeVoucherError) duplicateCheckUnavailable = true;
        else for (const voucher of activeVouchers || []) {
          for (const line of voucher.warehouse_consumption_voucher_lines || []) {
            const remaining = Number(line.quantity) - Number(line.delivered);
            if (remaining <= 0) continue;
            duplicateByProduct.set(line.canonical_product_id, [
              ...(duplicateByProduct.get(line.canonical_product_id) || []),
              { folio: voucher.folio, status: voucher.status, remainingQuantity: remaining },
            ]);
          }
        }
      }
      const rows = (data || []).map(product => ({
        ...product,
        inventoryContext: stockContextUnavailable
          ? { reconciliation_state: 'source_unavailable', operational_quantity: null, legacy_motil_quantity: null, quantity_delta: null, laudus_stock_date: null, laudus_synced_at: null }
          : stockContext.get(product.id) || { reconciliation_state: 'missing_source', operational_quantity: null, legacy_motil_quantity: null, quantity_delta: null, laudus_stock_date: null, laudus_synced_at: null },
        motilStockStatus: motilStockUnavailable ? 'unknown' : motilStockByProduct.has(product.id) ? 'opened' : 'not_opened',
        motilOnHand: motilStockByProduct.get(product.id)?.onHand ?? null,
        motilReserved: motilStockByProduct.get(product.id)?.reserved ?? null,
        motilAvailable: motilStockByProduct.get(product.id)?.available ?? null,
        duplicateWorkOrderId: workOrderId && uuid(workOrderId) ? workOrderId : null,
        duplicateCheckUnavailable,
        existingVouchers: duplicateByProduct.get(product.id) || [],
      }));
      return NextResponse.json({ rows });
    }
    let query = db.from('warehouse_consumption_vouchers').select('*,warehouse_consumption_voucher_lines(*,quantity_exact:quantity::text,delivered_exact:delivered::text)').eq('organization_id', org);
    if (!access.can_approve && !access.can_deliver) query = query.eq('requested_by', context.userId);
    const params=request.nextUrl.searchParams;
    const qr = params.get('qr');
    const view = params.get('view');
    const folioValues=params.getAll('folio');
    const folio=parseVoucherFolio(folioValues[0]);
    if(folioValues.length&&(folioValues.length!==1||!folio||params.has('qr')))
      return NextResponse.json({error:'Ingresa un folio de vale válido.'},{status:400,headers:{'Cache-Control':'private, no-store'}});
    const checkedAt=new Date().toISOString();
    if (!qr && !folio && view === 'active') query = query.in('status', ['pending','approved']).gt('expires_at',checkedAt);
    if (!qr && !folio && view === 'history') query = query.or(`status.in.(delivered,rejected,cancelled),and(status.in.(pending,approved),expires_at.lte.${checkedAt})`);
    if (qr) {
      if (!uuid(qr)) return NextResponse.json({ error: 'Código de vale inválido.' }, { status: 400 });
      query = query.eq('qr_reference', qr);
    }
    // The organization/requester filter above applies in every view, including exact lookup.
    if(folio)query=query.eq('folio',folio);
    const [{ data: rows, error }, users, warehouses, orders, requesters] = await Promise.all([
      query.order('created_at', { ascending: false }).limit(100),
      db.from('profiles').select('id,full_name').eq('organization_id', org).eq('status', 'active').order('full_name').limit(500),
      db.from('warehouses').select('id,name,code').eq('organization_id', org).eq('code', '002'),
      db.from('maintenance_work_orders').select('id,work_order_number,title').eq('organization_id', org).not('created_by', 'is', null).not('status', 'in', '(completed,cancelled,closed)').order('created_at', { ascending: false }).limit(100),
      db.from('warehouse_voucher_access').select('profile_id,expires_at,profiles!inner(full_name,status)').eq('organization_id', org).eq('can_request', true).eq('profiles.status', 'active').gt('expires_at', new Date().toISOString()).limit(100),
    ]);
    if (error || users.error || warehouses.error || orders.error || requesters.error) throw error || users.error || warehouses.error || orders.error || requesters.error;
    const voucherRows = (rows || []) as Array<{
      id: string;
      warehouse_id: string;
      work_order_id: string | null;
      warehouse_consumption_voucher_lines: Array<{ id: string; canonical_product_id: string; delivered_exact?: string }>;
      [key: string]: unknown;
    }>;
    // Only an exact folio already visible to this account can identify the historical OT.
    // The picker above remains restricted to the latest eligible open OTs.
    let workOrderEvidence: VoucherWorkOrderEvidence | undefined;
    if (folio && voucherRows.length === 1) {
      const linkedId = voucherRows[0].work_order_id;
      workOrderEvidence = exactVoucherWorkOrder(linkedId, null);
      if (uuid(linkedId)) {
        try {
          const linked = await db.from('maintenance_work_orders').select('id,work_order_number,status')
            .eq('organization_id', org).eq('id', linkedId).maybeSingle();
          if (!linked.error) workOrderEvidence = exactVoucherWorkOrder(linkedId, linked.data);
        } catch {
          // Keep the authorized voucher visible if its linked order cannot be read.
        }
      }
    }
    // Scope extra ledger evidence to reviewers of the exact Central voucher.
    // Requesters, the picker and QR reads keep their existing payload and permissions.
    const exactVoucher = voucherRows.length === 1 ? voucherRows[0] : null;
    const centralPosition = warehouses.data?.length === 1 && warehouses.data[0].id;
    const movementEvidence = folio && (access.can_approve || access.can_deliver) && exactVoucher
      && centralPosition === exactVoucher.warehouse_id
      ? await readVoucherMovementEvidence(db, org, {
        id:exactVoucher.id,warehouseId:exactVoucher.warehouse_id,workOrderId:exactVoucher.work_order_id,
        lines:(exactVoucher.warehouse_consumption_voucher_lines || []).map(line=>({
          id:line.id,productId:line.canonical_product_id,delivered:line.delivered_exact ?? null,
        })),
      })
      : undefined;
    const productIds = Array.from(new Set(voucherRows.flatMap(v => (v.warehouse_consumption_voucher_lines || []).map(line => line.canonical_product_id))));
    const warehouseIds = Array.from(new Set(voucherRows.map(v => v.warehouse_id)));
    const lineIds = voucherRows.flatMap(v => (v.warehouse_consumption_voucher_lines || []).map(line => line.id));
    const pendingQueueLines = new Set<string>();
    if (lineIds.length) {
      const pendingQueue = await db.from('warehouse_voucher_stock_reconciliation_queue').select('voucher_line_id').eq('organization_id', org).eq('status', 'pending').in('voucher_line_id', lineIds);
      if (!pendingQueue.error) for (const row of pendingQueue.data || []) pendingQueueLines.add(row.voucher_line_id);
    }
    const reconciledPositions = new Set<string>();
    const blockedMotilPositions = new Set<string>();
    const sourceStates = new Map<string, string>();
    if (productIds.length) {
      const source = await db.from('bodega_inventory_operational_service_v1').select('canonical_product_id,reconciliation_state').eq('organization_id', org).in('canonical_product_id', productIds);
      if (!source.error) for (const row of source.data || []) sourceStates.set(row.canonical_product_id, row.reconciliation_state);
    }
    if (productIds.length && warehouseIds.length) {
      // Mirrors the MOTIL-first delivery gate: unique warehouse_stock row with an
      // approved physical-count review and balance equal to the posted movement book.
      const positions = await db.from('warehouse_stock').select('id,warehouse_id,canonical_product_id,quantity_on_hand,quantity_reserved').eq('organization_id', org).in('warehouse_id', warehouseIds).in('canonical_product_id', productIds);
      if (!positions.error && positions.data?.length) {
        const stockIds = positions.data.map(position => position.id);
        const [activations, bookRows] = await Promise.all([
          db.from('warehouse_voucher_stock_activation').select('stock_id,count_id').in('stock_id', stockIds),
          db.from('bodega_motil_movement_book_v1').select('stock_id,movement_kind,quantity_delta').eq('organization_id', org).eq('posting_state', 'posted').in('stock_id', stockIds),
        ]);
        const countIds = Array.from(new Set((activations.data || []).map(activation => activation.count_id)));
        const reviews = !activations.error && countIds.length
          ? await db.from('bodega_motil_stock_count_reviews_v1').select('count_id').eq('organization_id', org).eq('decision', 'approved_for_opening').in('count_id', countIds)
          : { data: [], error: activations.error };
        if (!activations.error && !reviews.error && !bookRows.error) {
          const approvedCounts = new Set((reviews.data || []).map(review => review.count_id));
          const approvedStocks = new Set((activations.data || []).filter(activation => approvedCounts.has(activation.count_id)).map(activation => activation.stock_id));
          const activatedStocks = new Set((activations.data || []).map(activation => activation.stock_id));
          const bookByStock = new Map<string, { sum: number; hasOpening: boolean }>();
          for (const row of bookRows.data || []) {
            const entry = bookByStock.get(row.stock_id) || { sum: 0, hasOpening: false };
            entry.sum += Number(row.quantity_delta);
            if (row.movement_kind === 'opening') entry.hasOpening = true;
            bookByStock.set(row.stock_id, entry);
          }
          const positionsByKey = new Map<string, NonNullable<typeof positions.data>>();
          for (const position of positions.data) {
            const key = position.warehouse_id + ':' + position.canonical_product_id;
            positionsByKey.set(key, [...(positionsByKey.get(key) || []), position]);
          }
          for (const [key, matches] of positionsByKey) {
            if (matches.length !== 1) continue;
            const position = matches[0];
            const onHand = position.quantity_on_hand === null ? NaN : Number(position.quantity_on_hand);
            const reserved = position.quantity_reserved === null ? NaN : Number(position.quantity_reserved);
            const book = bookByStock.get(position.id);
            const bookOk = Number.isFinite(onHand) && Number.isFinite(reserved)
              && onHand >= 0 && reserved >= 0 && reserved <= onHand
              && !!book?.hasOpening && Math.abs(onHand - book.sum) < 0.000001;
            if (bookOk && approvedStocks.has(position.id)) reconciledPositions.add(key);
            else if (activatedStocks.has(position.id)) blockedMotilPositions.add(key);
          }
        }
      }
    }
    const rowsWithStockStatus = voucherRows.map(voucher => ({
      ...voucher,
      warehouse_consumption_voucher_lines: (voucher.warehouse_consumption_voucher_lines || []).map(line => {
        const key = voucher.warehouse_id + ':' + line.canonical_product_id;
        const stockReconciled = reconciledPositions.has(key);
        return {
          ...line,
          sourceReconciliationState: sourceStates.get(line.canonical_product_id) || 'missing_source',
          nativeStockState: stockReconciled ? 'active' : blockedMotilPositions.has(key) ? 'blocked' : null,
          stockReconciled,
          stockReconciliationPending: pendingQueueLines.has(line.id),
        };
      }),
    }));
    return NextResponse.json({ rows: rowsWithStockStatus, users: users.data, warehouses: warehouses.data, orders: orders.data, requesters: requesters.data, access, settings, actorId: context.userId, checkedAt, ...(workOrderEvidence ? { workOrderEvidence } : {}), ...(movementEvidence === undefined ? {} : { movementEvidence }) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'No se pudieron cargar los vales.' }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  const gate = await voucherContext(request);
  if (!gate.ok) {
    // Authorization failed before the writer was invoked. The explicit outcome
    // is used only by the client to distinguish a rejection from lost replies.
    const denied = await gate.response.json().catch(() => null);
    return NextResponse.json({ error: denied?.error || 'No se pudo comprobar el acceso a vales.', outcome: 'rejected' }, { status: gate.response.status });
  }
  let action: string;
  let payload;
  try {
    const body = await request.json();
    action = body.action;
    if (action === 'create') payload = voucherInput(body.payload);
    else {
      payload = body.payload;
      if (!['approve', 'reject', 'deliver', 'cancel'].includes(action) || !uuid(payload?.voucherId) || !uuid(payload?.requestId)) throw new Error('Acción de vale inválida.');
      if (action === 'deliver' && (!uuid(payload.lineId) || !uuid(payload.qrReference) || !uuid(payload.receiverId) || payload.physicalConfirmed !== true)) throw new Error('Confirma la entrega física y el receptor del vale.');
    }
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Revisa los datos del vale.', outcome: 'rejected' }, { status: 400 });
  }
  const { data, error } = await gate.context.supabase.rpc('warehouse_voucher_command_v1', { p_org: gate.context.organizationId, p_actor: gate.context.userId, p_action: action, p_payload: payload });
  if (error) {
    const known: Record<string, string> = {
      not_authorized: 'No tienes permiso para esta acción en vales.',
      weekend_policy_pending: 'La autorización de fin de semana está pendiente de definición.',
      delivery_activation_pending: 'Las entregas aún no están habilitadas.',
      decimal_stock_contract_pending: 'La entrega fraccionaria requiere validar primero el contrato decimal de inventario.',
      stock_reconciliation_ack_required: 'Confirma que conoces la advertencia: el stock aún no está conciliado físicamente.',
      insufficient_available: 'No hay existencia disponible suficiente. No se registró la entrega; revisa el faltante con Compras.',
      central_voucher_opening_unverified: 'No cuadran los respaldos del saldo MOTIL. No se registró la entrega; revisa el libro de Bodega Central.',
      motil_book_out_of_sync: 'El saldo no cuadra con el libro de Bodega Central. No se registró la entrega; revisa los movimientos.',
      idempotency_conflict: 'Este intento ya fue utilizado con otros datos. Actualiza el vale.',
      voucher_expired: 'El vale venció. Solicita uno nuevo.',
      invalid_state: 'El vale cambió de estado. Actualiza la lista.',
      invalid_qr_or_state: 'El QR no corresponde a un vale aprobado y vigente.',
      exceeds_voucher: 'La cantidad supera el saldo pendiente del vale.',
      ambiguous_stock: 'Bodega debe confirmar la posición de inventario de este material.',
      invalid_work_order: 'La OT no está vigente o no corresponde a esta organización.',
      invalid_receiver: 'El receptor no está activo en esta organización.',
      invalid_warehouse: 'Selecciona Bodega Central (002).',
      invalid_product: 'El material no tiene identidad o unidad canónica válida.',
      physical_confirmation_required: 'Confirma el receptor exacto y la entrega física.',
      line_not_found: 'La línea no corresponde a este vale.',
      voucher_not_found: 'El vale no corresponde a esta organización.',
      invalid_quantity: 'Revisa la cantidad del material.',
      reason_required: 'Indica un motivo válido.',
      pilot_disabled: 'El módulo de vales no está habilitado.',
    };
    // Only recognized SQL-raised rejections prove that this transaction rolled
    // back. Transport/unknown errors and idempotency conflicts stay uncertain.
    const rejected = error.code === 'P0001' && Object.hasOwn(known, error.message) && error.message !== 'idempotency_conflict';
    return NextResponse.json({
      error: Object.hasOwn(known, error.message) ? known[error.message] : 'No se pudo confirmar la acción. Reintenta el mismo intento.',
      outcome: rejected ? 'rejected' : 'uncertain',
    }, { status: rejected ? error.message === 'not_authorized' ? 403 : 409 : error.message === 'idempotency_conflict' ? 409 : 503 });
  }
  if (!data || typeof data.id !== 'string') return NextResponse.json({ error: 'No se pudo confirmar la respuesta del vale.', outcome: 'uncertain' }, { status: 503 });
  return NextResponse.json({ voucher: data, outcome: 'committed', requestId: payload.requestId }, { status: action === 'create' ? 201 : 200 });
}
