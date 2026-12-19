const scale=1_000_000n;
const ZERO=0n;
const expiry=(value,now)=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&Date.parse(value)>now;
function micros(raw) {
  if(typeof raw!=='string')return null;
  const value=/^(0|[1-9][0-9]{0,13})(?:\.(\d{1,6}))?$/.exec(raw);
  return value?BigInt(value[1])*scale+BigInt((value[2]??'').padEnd(6,'0')):null;
}
function decimal(value){
  const tail=String(value%scale).padStart(6,'0').replace(/0+$/,'');
  return String(value/scale)+(tail?'.'+tail:'');
}

export function workOrderVoucherDecision({requirement,order,product,selection,stock,vouchers,movements,pending,deliveryEnabled,now}){
  const decide=(key,label,detail,values=null)=>({key,label,detail,values});
  const inactive=()=>decide('inactive','OT no operativa','Esta orden ya no admite un nuevo retiro.');
  const unverified=()=>decide('unverified','Verificar saldo y entregas','El corte no permite confirmar cantidades de esta OT y material. No se indica un retiro.');
  if(!order?.created_by||!['open','planned','in_progress'].includes(order.status))return inactive();
  if(['cancelled','fulfilled'].includes(requirement.status))
    return decide('closed_requirement','Requerimiento sin nuevo retiro','El requerimiento está cancelado o atendido en su flujo actual.');
  const requested=micros(requirement.requested);
  const unit=product?.unit;
  if(order.id!==requirement.work_order_id||product?.id!==requirement.canonical_product_id||
    !product?.is_active||product.validation_status!=='valid'||!unit||requested===null||requested<=ZERO||!Number.isFinite(now))return unverified();
  const byId=new Map(), seenFolios=new Set();
  let handed=ZERO, posted=ZERO, pendingQuantity=ZERO;
  const byVoucherPosted=new Map(),byVoucherPending=new Map(),activeFolios=[];
  for(const voucher of vouchers){
    const line=voucher.lines?.length===1?voucher.lines[0]:null;
    if(!voucher.id||byId.has(voucher.id)||voucher.work_order_id!==order.id||!line||line.canonical_product_id!==product.id||line.unit!==unit||
      !['pending','approved','delivered','rejected','cancelled'].includes(voucher.status))return unverified();
    const quantity=micros(line.requested),delivered=micros(line.delivered);
    if(quantity===null||delivered===null||quantity<=ZERO||delivered>quantity)return unverified();
    const folio=typeof voucher.folio==='string'&&/^[1-9]\d*$/.test(voucher.folio)?voucher.folio:null;
    if((folio&&seenFolios.has(folio))||(!folio&&delivered>ZERO))return unverified();
    if(folio)seenFolios.add(folio);
    byId.set(voucher.id,{id:line.id,folio,delivered});
    handed+=delivered;
    if(['pending','approved'].includes(voucher.status)&&expiry(voucher.expires_at,now)&&quantity>delivered&&folio)
      activeFolios.push({folio,status:voucher.status,remaining:decimal(quantity-delivered)});
  }
  const movementIds=new Set(), pendingIds=new Set();
  for(const movement of movements){
    const amount=micros(movement.quantity);
    if(!movement.stock_movement_id||movementIds.has(movement.stock_movement_id)||!byId.has(movement.reference_id)||
      movement.unit!==unit||amount===null||amount<=ZERO)return unverified();
    movementIds.add(movement.stock_movement_id);
    posted+=amount;
    byVoucherPosted.set(movement.reference_id,(byVoucherPosted.get(movement.reference_id)??ZERO)+amount);
  }
  for(const queued of pending){
    const line=byId.get(queued.voucher_id),amount=micros(queued.quantity);
    if(!queued.id||pendingIds.has(queued.id)||!line||line.id!==queued.voucher_line_id||queued.unit!==unit||
      amount===null||amount<=ZERO)return unverified();
    pendingIds.add(queued.id);
    pendingQuantity+=amount;
    byVoucherPending.set(queued.voucher_id,(byVoucherPending.get(queued.voucher_id)??ZERO)+amount);
  }
  const deliveryFolios=[];
  for(const [id,line] of byId){
    const registered=byVoucherPosted.get(id)??ZERO;
    const queued=byVoucherPending.get(id)??ZERO;
    if(registered+queued>line.delivered)return unverified();
    if(line.delivered>ZERO)deliveryFolios.push({
      folio:line.folio,handed:decimal(line.delivered),posted:decimal(registered),
      pending:decimal(queued),untracked:decimal(line.delivered-registered-queued),
    });
  }
  const values={unit,requested:decimal(requested),handed:decimal(handed),posted:decimal(posted),pendingReconciliation:decimal(pendingQuantity),
    remaining:posted>requested||handed!==posted?null:decimal(requested-posted),available:null,reserved:null,activeFolios,deliveryFolios};
  if(handed!==posted||posted>requested){
    return decide('reconcile','Conciliar entregas de los vales','La entrega física y el movimiento de stock no coinciden, o exceden el requerimiento. No solicites otro retiro desde este corte.',values);
  }
  if(posted===requested)return decide('covered','Cantidad cubierta según vales','Los movimientos de vales registrados cubren este requerimiento. Esto no cierra la OT.',values);
  if(!deliveryEnabled)return decide('disabled','Entrega de vales deshabilitada','La configuración actual no habilita entregas. El corte no permite prometer un retiro.',values);
  if(!selection||selection.canonical_product_id!==product.id)
    return decide('opening','Sin saldo MOTIL habilitado para este material','El conteo publicado por sí solo no habilita retiro. Bodega debe revisar la apertura y la selección del piloto Central.',values);
  if(!selection.verified||!stock||stock.count_id!==selection.count_id||stock.unit!==unit)
    return decide('unverified','Saldo Central por verificar','El piloto y el libro de movimientos no acreditan un saldo utilizable en este corte.',values);
  const onHand=micros(stock.onHand),reserved=micros(stock.reserved),available=micros(stock.available);
  if(onHand===null||reserved===null||available===null||onHand<reserved||onHand-reserved!==available)return unverified();
  const current={...values,available:decimal(available),reserved:decimal(reserved)};
  if(activeFolios.length)return decide('existing','Revisar vale vigente antes de solicitar otro','Ya hay un vale de esta OT y material con unidades pendientes. Revisa su folio y lo ya entregado.',current);
  if(available===ZERO)return decide('shortage','Saldo verificado sin unidades disponibles','Bodega puede revisar reposición por separado. No se creó una compra ni se descontó stock.',current);
  if(available<requested-posted)return decide('partial','Solo alcanzaría para un retiro parcial','Este saldo es una consulta, no una reserva. Bodega confirma lo entregado y revalida el saldo al escanear el QR.',current);
  return decide('available','Saldo verificado para revisar retiro','El saldo actual cubre lo pendiente según vales. No reserva material; el QR y los permisos se verifican al entregar.',current);
}
