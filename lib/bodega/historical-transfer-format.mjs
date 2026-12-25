// Structural evidence only: preserve known label positions, never workbook cell values.
const labels = {
  sku: ['codigo','cod producto','codigo producto','sku','cod','item','codigo de producto','codigo material','cod material','codigo de material','codigo articulo','codigo interno','codigo sbs','cod sbs'],
  description: ['producto','descripcion','detalle','material','articulo','repuesto','descripcion producto','descripcion material','nombre producto','nombre material','descripcion del producto'],
  quantity: ['cantidad','cant','qty','unidades','cantidad traslado','cantidad enviada','cantidad a trasladar','cantidad a enviar','cantidad a entregar'],
  requested_quantity: ['cantidad solicitada','cant solicitada','solicitado','pedido','cantidad pedido','cantidad pedida'],
  issued_quantity: ['cantidad despachada','cant despachada','despachado','cantidad entregada','cant entregada','entregado','cantidad enviada','cant enviada','enviado'],
  received_quantity: ['cantidad recibida','cant recibida','recibido','recepcionado'],
  balance_quantity: ['stock','saldo','diferencia','existencia','existencias','stock disponible','saldo actual'],
  origin: ['origen','desde','bodega origen','sale de','despacho','bodega de origen'],
  destination: ['destino','hacia','bodega destino','entrega','recepcion','bodega de destino'],
  warehouse: ['bodega','cod bodega','codigo bodega'],
  unit: ['unidad','u m','um','unidad medida','u de m','und','unid','uds','unidad de medida'],
  date: ['fecha','fecha traslado','fecha despacho','fecha de traslado','fecha de despacho'],
  reference: ['referencia','folio','n solicitud','solicitud','numero','nro','guia','guia despacho','guia de despacho','n guia','nro guia','n orden','orden de compra','oc'],
};
const lookup = new Map();
for (const [field, words] of Object.entries(labels)) {
  for (const word of words) {
    const fields = lookup.get(word) ?? [];
    fields.push(field);
    lookup.set(word, fields);
  }
}
const roles = new Set(['entregar','check','gd traslado','compras','pegar','sbs','label','traslado','traslados']);
const normalize = value => typeof value === 'string' && value.length <= 80
  ? value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()
  : '';
const MAX_PROFILE_ROWS = 80;
const MAX_PROFILE_COLUMNS = 50;
const MAX_PROFILE_SHEETS = 20;
const MAX_HEADER_ROWS = 4;
const MAX_LABELS_PER_ROW = 12;

export function profileTransferFormat(sheets) {
  const profiles = sheets.slice(0, MAX_PROFILE_SHEETS).map((sheet,index) => {
    const candidates = [];
    for (let row = 0; row < Math.min(MAX_PROFILE_ROWS, sheet.matrix.length); row++) {
      const matches = [];
      const cells = sheet.matrix[row] ?? [];
      for(let column = 0; column < Math.min(MAX_PROFILE_COLUMNS, cells.length); column++) {
        const cell = cells[column];
        const key = normalize(cell && typeof cell === 'object' && 'v' in cell ? cell.v : cell);
        const fields = lookup.get(key);
        if (fields) matches.push({ column:column+1, label:key, fields,
          formula:Boolean(cell && typeof cell === 'object' && cell.f),
          hidden:Boolean(sheet.hiddenRows?.includes(row)||sheet.hiddenColumns?.includes(column)) });
      }
      if (!matches.length) continue;
      const distinctFields = new Set(matches.flatMap(match=>match.fields)).size;
      candidates.push({ row:row+1, distinctFields, labelCount:matches.length, labels:matches.slice(0,MAX_LABELS_PER_ROW) });
    }
    candidates.sort((a,b)=>b.distinctFields-a.distinctFields||b.labelCount-a.labelCount||a.row-b.row);
    const role = normalize(sheet.name);
    return {
      sheet:index+1, role:roles.has(role)?role:'other',
      hidden:Boolean(sheet.hidden), truncated:Boolean(sheet.truncated),
      usedRows:sheet.usedRows??sheet.matrix.length,
      usedColumns:sheet.usedColumns??Math.max(0,...sheet.matrix.slice(0,MAX_PROFILE_ROWS).map(row=>row.length)),
      scannedRows:Math.min(MAX_PROFILE_ROWS,sheet.matrix.length),
      scannedColumns:MAX_PROFILE_COLUMNS,
      candidates:candidates.slice(0,MAX_HEADER_ROWS),
    };
  });
  // The profile is not a parser result: no SKU, dates, names, quantities, raw cells or movement approvals.
  return {version:'transfer-format-v1',sheets:profiles,sheetLimitExceeded:sheets.length>MAX_PROFILE_SHEETS};
}
