// Presentation only: conflict detection never chooses or publishes an official value.
export const reviewedBalanceFields = ['treatedTms','headGrade','concentrateGrade','tailGrade','reportedRecovery','derivedRecovery'];
const dayTurn = (row) => JSON.stringify([row.date,row.shift]);
const fieldValue = (version, field) => field === 'derivedRecovery' ? version?.derivedRecovery : version?.values?.[field];

export function projectBalanceCandidates(turns) {
  const valuesByTurn = new Map();
  for (const turn of turns) {
    const k=dayTurn(turn);
    if (!valuesByTurn.has(k)) valuesByTurn.set(k, new Map());
    const fields=valuesByTurn.get(k);
    for (const field of reviewedBalanceFields) {
      if (!fields.has(field)) fields.set(field,new Set());
      const values=fields.get(field);
      for (const version of turn.versions) {
        const value=fieldValue(version,field);
        if (typeof value==='number'&&Number.isFinite(value)) values.add(value);
      }
    }
  }
  return turns.map(turn=>{
    const fields=valuesByTurn.get(dayTurn(turn));
    const conflictingFields=reviewedBalanceFields.filter(field=>fields.get(field).size>1);
    const visible=Object.fromEntries(reviewedBalanceFields.map(field=>{
      const value=fieldValue(turn.latest,field);
      return [field,!conflictingFields.includes(field)&&Number.isFinite(value)?value:null];
    }));
    return {turn,visible,conflictingFields};
  });
}
