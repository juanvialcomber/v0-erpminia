export type CentralPilotProduct = { id: string; code: string; name: string; unit: string | null };
type Quantity = {amount: string | null; unit: string | null};
export type CentralPilotEvidence = {
  product: CentralPilotProduct;
  laudus: (Quantity & {cutoff: string | null; positions: number | null; state: string | null}) | null;
  physical: (Quantity & {id: string; at: string | null; decision: string | null}) | null;
  opening: (Quantity & {countId: string | null; at: string | null}) | null;
  motil: (Quantity & {countId: string | null}) | null;
  voucherSourceState: string | null;
  unavailable: string[];
  nativeVoucher?: {
    state: 'unavailable' | 'not_selected' | 'another_selected' | 'active' | 'blocked';
    canSelect: boolean;
  };
  readOnly: true;
};
export function compareCentralPilot(evidence: CentralPilotEvidence): {
  hasLaudusPosition: boolean;
  numbers: 'unknown' | 'unit_mismatch' | 'equal' | 'different';
  step: 'unavailable' | 'count' | 'recount' | 'opening' | 'new_count' | 'ledger' | 'check_records';
};
