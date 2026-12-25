export const OPENING_CANDIDATE_STATES:readonly string[];
export function centralOpeningPlan(summary:{existing_zero_rows_to_assign:number;opening_rows_to_create:number}|null,positive:number,zero:number):{positiveCandidates:number;zeroCandidates:number};
export function isPositiveOpeningCandidate(row:unknown):boolean;
