// Warehouse evidence is a reference from a dated Laudus cut, never a physical
// verification or a replacement for a canonical stock position.
const text = (value) => typeof value === 'string' ? value.trim() : '';
const number = (value) => (typeof value === 'number' || text(value)) && Number.isFinite(Number(value)) ? Number(value) : null;
const date = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0,10) : null;
const grouped = (rows,key) => {
  const map = new Map();
  for (const row of rows) {
    const id = row[key];
    if (id == null || id === '') continue;
    const list = map.get(id) || [];
    list.push(row);
    map.set(id,list);
  }
  return map;
};
export function classifyLocationEvidence(legacyRows, links, positions, warehouses, counts, authority) {
  const byProduct = grouped(links,'canonical_product_id');
  const byExternal = grouped(positions,'product_external_id');
  const byCode = grouped(warehouses,'code');
  const byCount = grouped(counts,'canonical_product_id');
  const externalOwners = new Map();
  for (const link of links) {
    const ext = link.product_external_id;
    const owners = externalOwners.get(ext) || new Set();
    owners.add(link.canonical_product_id);
    externalOwners.set(ext,owners);
  }
  return legacyRows.map((legacy) => {
    const base = { id: legacy.id, sku: legacy.sku, name: legacy.name, legacyQuantity: number(legacy.quantity),
      legacySnapshot: legacy.snapshot_date, sourceQuantity: null, sourceCutoff: null, unit: null,
      status: 'source_unavailable', warehouses: [], physicalCount: null, centralCountAvailable: false };
    if (authority?.authority_state !== 'laudus_primary' || !date(authority.latest_laudus_stock_date)) return base;
    const matched = byProduct.get(legacy.id) || [];
    if (matched.length !== 1 || matched[0].product_reconciliation_status !== 'matched' ||
      matched[0].inventory_eligibility !== 'eligible' || !text(matched[0].product_external_id) ||
      externalOwners.get(matched[0].product_external_id)?.size !== 1) return { ...base, status:'identity_review' };
    const link = matched[0];
    const evidence = byExternal.get(link.product_external_id) || [];
    const withSource = {...base, sourceQuantity:number(link.laudus_stock), sourceCutoff:link.source_date_to, unit:link.unit_of_measure};
    if (!evidence.length) return {...withSource,status:'no_positions'};
    const expected = number(link.stock_position_count);
    const positionKeys = new Set(evidence.map((row) => JSON.stringify([row.warehouse_external_id,row.lot ?? ''])));
    if (expected !== evidence.length || positionKeys.size !== evidence.length ||
      evidence.some((row) => !text(row.warehouse_external_id) || number(row.stock) === null || !date(row.source_date_to))) {
      return {...withSource,status:'incomplete_positions'};
    }
    const sums = new Map();
    for (const row of evidence) sums.set(row.warehouse_external_id,(sums.get(row.warehouse_external_id) || 0) + number(row.stock));
    const warehousesWithBalance = [...sums.entries()].filter(([,stock]) => stock !== 0).map(([code,quantity]) => {
      const matches = (byCode.get(code) || []).filter((w) => w.status === 'active');
      const mapped = matches.length === 1;
      return { code, quantity, name: mapped ? matches[0].name : null, warehouseId: mapped ? matches[0].id : null };
    }).sort((a,b) => a.code.localeCompare(b.code));
    const context = {...withSource,warehouses:warehousesWithBalance};
    const total = [...sums.values()].reduce((sum,n) => sum+n,0);
    if (withSource.sourceQuantity === null || Math.abs(total-withSource.sourceQuantity)>1e-6) return {...context,status:'quantity_conflict'};
    if (evidence.some((row)=>number(row.stock)<0)) return {...context,status:'negative_position'};
    const referenceDate = date(authority.latest_laudus_stock_date);
    if (date(link.source_date_to)!==referenceDate || evidence.some((row)=>number(row.stock)>0 && date(row.source_date_to)!==referenceDate)) return {...context,status:'stale_cut'};
    const positive = warehousesWithBalance.filter((row)=>row.quantity>0);
    if (!positive.length) return {...context,status:'no_positive'};
    if (positive.some((row)=>!row.warehouseId)) return {...context,status:'unmapped_warehouse'};
    if (positive.length>1) return {...context,status:'multiple_warehouses'};
    const location = positive[0];
    const observations = (byCount.get(legacy.id) || []).filter((row)=>row.warehouse_id===location.warehouseId)
      .sort((a,b)=>String(b.counted_at).localeCompare(String(a.counted_at)));
    // Only one unambiguous last observation is shown; it is never promoted.
    const last = observations[0];
    const physicalCount = last && (!observations[1] || last.counted_at!==observations[1].counted_at) && number(last.counted_quantity)!==null
      ? { quantity:number(last.counted_quantity), countedAt:last.counted_at, decision:last.decision ?? 'pending' } : null;
    return {...context,status:'single_warehouse',physicalCount,centralCountAvailable:location.code==='002'};
  });
}

// Never assign the consolidated ERP total to a warehouse-specific MOTIL row.
// Negative observations remain visible for reconciliation, not availability.
export function scopedStockReference(warehouseCode,motilQuantity,laudusTotal,laudusIsPrimary,localReference=null) {
  const hasWarehouse=Boolean(text(warehouseCode));
  const motil=number(motilQuantity);
  const laudus=number(laudusTotal);
  const useLocal=hasWarehouse&&laudusIsPrimary&&localReference!==null;
  const useConsolidated=!hasWarehouse && laudusIsPrimary && laudus!==null;
  const selected=useLocal?number(localReference.quantity):useConsolidated?laudus:motil;
  const blocked=(useLocal&&localReference.hasNegativePosition===true)||(selected!==null&&selected<0);
  return {
    effective_quantity:selected!==null&&!blocked?selected:null,
    effective_source:useLocal||useConsolidated?'laudus':'motil',
    stock_reference_scope:useConsolidated?'consolidated':hasWarehouse?'warehouse':'unassigned',
    stock_blocked:blocked,
    reported_reference_quantity:selected,
  };
}

export function warehouseRegistry(sourceWarehouses,motilWarehouses) {
  const mapped=grouped(motilWarehouses,'code');
  const source=grouped(sourceWarehouses,'external_id');
  const codes=[...new Set([...mapped.keys(),...source.keys()])].sort();
  return codes.map(code=>{
    const erp=source.get(code)||[];
    const motil=mapped.get(code)||[];
    const active=motil.filter(w=>w.status==='active');
    const state=erp.length===1&&active.length===1&&motil.length===1?'mapped':
      erp.length===0&&active.length===1&&motil.length===1?'motil_only':
      erp.length===1&&motil.length===0?'unmapped':'review';
    return {code,laudusName:erp.length===1?erp[0].name:null,motilName:motil.length===1?motil[0].name:null,state};
  });
}

export function negativeStockEvidence(positions,products,kardex,registry,allPositions=positions) {
  const allByProduct=grouped(allPositions,'product_external_id');
  const byProduct=grouped(products,'external_id');
  const byKardex=grouped(kardex,'product_external_id');
  const byCode=new Map(registry.map(w=>[w.code,w]));
  return positions.filter(p=>number(p.stock)!==null&&number(p.stock)<0).map(p=>{
    const matches=byProduct.get(p.product_external_id)||[];
    const product=matches.length===1?matches[0]:null;
    const history=byKardex.get(p.product_external_id)||[];
    const movement=history.length===1?history[0]:null;
    const rows=allByProduct.get(p.product_external_id)||[];
    const totals=new Map();
    const complete=rows.length>0&&rows.every(r=>number(r.stock)!==null&&text(r.warehouse_external_id))&&new Set(rows.map(r=>JSON.stringify([r.warehouse_external_id,r.lot??'']))).size===rows.length;
    if(complete)for(const position of rows)totals.set(position.warehouse_external_id,(totals.get(position.warehouse_external_id)||0)+number(position.stock));
    const warehouseBalances=[...totals.entries()].map(([code,stock])=>({code,stock})).sort((a,b)=>a.code.localeCompare(b.code));
    return {productExternalId:p.product_external_id,productId:product?.canonical_product_id??null,sku:product?.sku??null,name:product?.description??null,
      unit:product?.unit_of_measure??null,warehouseCode:p.warehouse_external_id,warehouseName:byCode.get(p.warehouse_external_id)?.laudusName??null,
      reportedStock:number(p.stock),sourceCutoff:p.source_date_to,lot:p.lot??null,
      eligibility:product?.inventory_eligibility??'unknown',identity:product?.reconciliation_status??'unknown',
      availabilityBlocked:true,warehouseBalances,consolidatedStock:complete?[...totals.values()].reduce((sum,stock)=>sum+stock,0):null,latestMovement:movement?{date:movement.movement_date,description:movement.description,quantity:number(movement.quantity),resultingStock:number(movement.resulting_stock),syncedAt:movement.synced_at}:null};
  });
}

// A numeric zero is permitted only when the exact warehouse has a real row.
// Missing position is not a zero balance.
export function warehouseScopedLaudusReference(link,positions,warehouseCode,authority) {
  if(!link||authority?.authority_state!=='laudus_primary'||!text(warehouseCode)||!text(link.product_external_id))return null;
  const selected=positions.filter(r=>r.product_external_id===link.product_external_id);
  if(!selected.length||number(link.stock_position_count)!==selected.length||new Set(selected.map(r=>JSON.stringify([r.warehouse_external_id,r.lot??'']))).size!==selected.length||
    selected.some(r=>number(r.stock)===null||!text(r.warehouse_external_id)))return null;
  const total=selected.reduce((sum,r)=>sum+number(r.stock),0);
  if(number(link.laudus_stock)===null||Math.abs(total-number(link.laudus_stock))>1e-6)return null;
  const local=selected.filter(r=>r.warehouse_external_id===warehouseCode);
  const cut=date(authority.latest_laudus_stock_date);
  if(!cut||!local.length||local.some(r=>date(r.source_date_to)!==cut))return null;
  // A negative lot is not netted away by another lot.
  return {quantity:local.reduce((sum,r)=>sum+number(r.stock),0),hasNegativePosition:local.some(r=>number(r.stock)<0)};
}
