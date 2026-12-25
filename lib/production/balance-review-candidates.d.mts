import type {BalanceReview} from './metal-balance-review.mjs';
type Field='treatedTms'|'headGrade'|'concentrateGrade'|'tailGrade'|'reportedRecovery'|'derivedRecovery';
type Turn=BalanceReview['turns'][number];
export const reviewedBalanceFields: Field[];
export function projectBalanceCandidates(turns: Turn[]): Array<{turn:Turn;visible:Record<Field,number|null>;conflictingFields:Field[]}>;
