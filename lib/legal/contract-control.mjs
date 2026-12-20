// Numeric source fields are nullable. An absent paid amount must not become a zero payment.
export function sourceNumber(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}
export function contractComparison(row) {
  const contractValue = sourceNumber(row.contract_value)
  const paidAmount = sourceNumber(row.paid_amount)
  const executionPercentage = sourceNumber(row.execution_percentage)
  const paidPercentage = contractValue !== null && contractValue > 0 && paidAmount !== null ? paidAmount / contractValue * 100 : null
  const delta = paidPercentage !== null && executionPercentage !== null ? paidPercentage - executionPercentage : null
  const attentionReason = delta !== null && delta > 0 ? 'El porcentaje pagado supera el avance físico informado.'
    : executionPercentage === null ? 'No existe avance físico informado.'
      : !row.file_url ? 'No hay respaldo documental visible.'
        : paidPercentage === null ? 'Falta valor contractual o monto pagado verificable.' : null
  return { contractValue, paidAmount, executionPercentage, paidPercentage, delta, attentionReason }
}
