export const RPR_DOSSIER_LINK = '/dashboard/legal/casos/rpr-f55';
export const RPR_CASE_CODE = 'RPR_F55';
export const RPR_LAUDUS_KEYS = Object.freeze({ invoiceId: '49312', folio: '55', orderId: '29503' });

export function rprLaudusTrace(invoice, origins) {
  if (invoice.error || origins.error || !Number.isInteger(origins.count)) {
    return { state: 'unavailable' };
  }
  if (String(invoice.data?.external_id) !== RPR_LAUDUS_KEYS.invoiceId
      || String(invoice.data?.doc_number) !== RPR_LAUDUS_KEYS.folio
      || String(invoice.data?.supplier_external_id) !== '2006'
      || origins.count <= 0) {
    return { state: 'unverified' };
  }
  return { state: 'linked', ...RPR_LAUDUS_KEYS, originCount: origins.count };
}

export const RPR_WORKBOOK_SHEET = 'Control Contrato RPR Fase 1 Mon';

export function rprWorkbookExcerpt(result) {
  if (result.error || !Array.isArray(result.data) || result.data.length !== 3) return null;
  const rows = new Map(result.data.map((row) => [row.source_row, row]));
  const scope = rows.get(71)?.scope_text;
  const fraction = rows.get(80)?.advance_fraction;
  const bill = rows.get(83)?.invoice_text;
  const formula = rows.get(83)?.retention_formula;
  const base = typeof fraction === 'string' && /^\d+(?:\.\d+)?$/.test(fraction) ? Number(fraction) : NaN;
  const percent = typeof formula === 'string' ? /^=\+?B83\*(\d+(?:\.\d+)?)%$/i.exec(formula) : null;
  const retention = percent ? Number(percent[1]) : NaN;
  if (scope !== 'Torre de ciclones OC-29503' || bill !== 'F-55'
      || !Number.isFinite(base) || base < 0 || base > 1
      || !Number.isFinite(retention) || retention < 0 || retention > 100) return null;
  return {
    scope: 'Torre de ciclones · OC 29503', invoice: 'F-55',
    advancePercent: Math.round(base * 10_000) / 100, retentionPercent: retention,
  };
}

export function rprConformityDraft(trace) {
  if (trace?.state !== 'linked' || trace.invoiceId !== RPR_LAUDUS_KEYS.invoiceId
      || trace.folio !== RPR_LAUDUS_KEYS.folio || trace.orderId !== RPR_LAUDUS_KEYS.orderId) return null;
  return [
    'Asunto: Respaldo de conformidad del servicio · RPR, factura 55 / OC interna 29503',
    '',
    'Hola, ¿pueden compartir el acta de conformidad o el respaldo equivalente del servicio de la torre de ciclones asociado a la factura 55 de RPR y a la OC interna 29503?',
    '',
    'Si no está disponible, por favor indíquenme quién lo custodia o cuál es el siguiente paso. Gracias.',
  ].join('\n');
}

export function rprInternalRequests(trace, workbookVerified) {
  const conformity = rprConformityDraft(trace);
  if (!conformity) return [];
  const clause = [
    'Asunto: Cláusula de anticipo y retención · RPR, factura 55 / OC interna 29503',
    '',
    'Hola, ¿pueden compartir el contrato o anexo firmado que respalda el anticipo y la retención asociados a la factura 55 de RPR y a la OC interna 29503?',
    '',
    'Si el documento ya está archivado, basta con el enlace interno y el número de cláusula. Si no lo encuentran, por favor indíquenme quién lo custodia. Gracias.',
  ].join('\n');
  return [
    ...(workbookVerified ? [{ id: 'clause', label: 'Legal · Cláusula firmada', evidence: 'Contrato o anexo firmado y referencia exacta a la cláusula de anticipo y retención.', text: clause }] : []),
    { id: 'conformity', label: 'Ingeniería · Acta de conformidad', evidence: 'Acta o respaldo equivalente que identifique el servicio, la OC y quién recibió conforme.', text: conformity },
  ];
}
