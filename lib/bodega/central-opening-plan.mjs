export const OPENING_CANDIDATE_STATES=['candidate_assign_zero_row','candidate_create_opening_row'];
export function centralOpeningPlan(summary,positive,zero){
 if(!summary||![positive,zero].every(n=>Number.isSafeInteger(n)&&n>=0))
   throw new Error('Incomplete opening plan');
 const parts=[summary.existing_zero_rows_to_assign,summary.opening_rows_to_create];
 if(!parts.every(n=>Number.isSafeInteger(n)&&n>=0)||positive+zero!==parts[0]+parts[1])
   throw new Error('Inconsistent opening plan');
 return {positiveCandidates:positive,zeroCandidates:zero};
}
export function isPositiveOpeningCandidate(row){
 const raw=row?.source_quantity;
 const quantity=typeof raw==='number'||typeof raw==='string'&&raw.trim()?Number(raw):NaN;
 return OPENING_CANDIDATE_STATES.includes(row?.canonicalization_state)&&row?.source_identity_count===1&&
   row?.source_position_count>0&&Number.isFinite(quantity)&&quantity>0&&row.has_negative_position===false&&row.has_fractional_position===false&&
   typeof row.source_cutoff==='string'&&row.source_cutoff.length>0;
}
