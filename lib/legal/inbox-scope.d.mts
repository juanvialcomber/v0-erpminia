export function isGonzaloHseAction(caseRow: {
  source_module?: string | null;
  operational_owner?: string | null;
  legal_owner?: string | null;
}): boolean;

export function isControlledUatPayable(
  invoice?: { invoice_number?: string | null } | null,
  supplier?: { trade_name?: string | null; legal_name?: string | null } | null,
): boolean;
