const plain = value => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,140) : '';

export function purchaseEvidenceRequest({kind,orderId,orderNumber,invoiceId,invoiceNumber,supplier}) {
  const invoiceLabel=plain(invoiceNumber);
  const orderLabel=plain(orderNumber);
  const refs=[
    invoiceLabel ? 'Factura '+invoiceLabel+' (ID Laudus '+plain(invoiceId)+')' : 'Factura ID Laudus '+plain(invoiceId),
    orderLabel ? 'OC '+orderLabel+' (ID Laudus '+plain(orderId)+')' : 'OC ID interno Laudus '+plain(orderId),
    plain(supplier) || null,
  ].filter(Boolean).join(' · ');
  const request=kind==='service'
    ? '¿Pueden compartir la conformidad del área solicitante, el acta o el estado de avance visado que respalde el servicio? Indiquen el período y las partidas cubiertas.'
    : kind==='materials'
      ? '¿Pueden compartir el comprobante de recepción de Bodega? Indiquen el folio, la fecha y las partidas recibidas, y si queda algo pendiente.'
      : '¿Pueden confirmar si corresponde a compra de materiales, servicio o ambos, y compartir el respaldo de recepción o conformidad que corresponda?';
  return 'Hola. Necesitamos verificar el respaldo de este caso:\n'+refs+'.\n\n'+request+'\n\nSi aún no está disponible, indiquen quién puede confirmarlo. Esta solicitud no confirma recepción ni autoriza pagos.';
}
