const normalize = (value) => String(value ?? '')
  .normalize('NFD')
  .replace(/\p{M}/gu, '')
  .toLowerCase()
  .trim()
  .replace(/\s+/g, ' ');

const hseModules = new Set(['hse', 'sostenibilidad', 'prevencion', 'prevencion-riesgos', 'prevencion_riesgos', 'prevencion de riesgos']);
// The imported Legal case stores a name, not a user ID. Match the full recorded
// owner exactly, and only for HSE. An explicit Legal assignment takes precedence.
const gonzaloCanales = 'gonzalo canales';

export function isGonzaloHseAction(caseRow) {
  const legalOwner = normalize(caseRow.legal_owner);
  return hseModules.has(normalize(caseRow.source_module))
    && normalize(caseRow.operational_owner) === gonzaloCanales
    && (!legalOwner || legalOwner === gonzaloCanales);
}

export function isControlledUatPayable(invoice, supplier) {
  // Same explicit UAT prefix as the existing MOTIL invoice reconciliation.
  return [invoice?.invoice_number, supplier?.trade_name, supplier?.legal_name]
    .some((value) => /^UAT-/i.test(String(value ?? '').trim()));
}
