// A case can carry secondary signals alongside its primary review status.
export function filterByReason(rows, reason) {
  if (reason === 'all') return rows
  return rows.filter(row => {
    if (row.status === reason) return true
    switch (reason) {
      case 'conflicting_sources': return row.conflictingFields?.length > 0
      case 'ocr_disagreement': return row.ocrDisagreementFields?.length > 0
      case 'source_formula_error': return row.hasFormulaError === true
      case 'structure_review': return row.structureReview === true
      default: return false
    }
  })
}
