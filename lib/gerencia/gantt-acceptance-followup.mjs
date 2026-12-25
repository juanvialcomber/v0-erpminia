import {isCalendarDate} from '../production/stock-reconciliation.mjs';

export const acceptanceStates=['changes','missing','pending','accepted','unavailable'];

export function buildAcceptanceFollowup(units,latest,day,unavailableUnitKeys=[]) {
  const unavailable=new Set(unavailableUnitKeys);
  const byUnit=new Map();
  for(const review of latest??[]) if(!byUnit.has(review.unit_key)) byUnit.set(review.unit_key,review);
  const knownDay=isCalendarDate(day)?day:null;
  const counts=Object.fromEntries(acceptanceStates.map(state=>[state,0]));
  const rows=units.map(unit=>{
    const inaccessible=!latest||unavailable.has(unit.key);
    const review=inaccessible?null:byUnit.get(unit.key)??null;
    const state=inaccessible?'unavailable':!review?'pending':
      review.decision==='accepted'?(review.evidence_reference?.trim()?'accepted':'missing'):
        review.decision==='changes_requested'?'changes':'unavailable';
    const due=isCalendarDate(unit.endsOn)?unit.endsOn:null;
    const pastPlanEnd=!!(knownDay&&due&&due<knownDay&&['changes','missing','pending'].includes(state));
    counts[state]++;
    return {unit,review,state,due,pastPlanEnd};
  });
  // Show areas requiring follow-up first, then their earliest recorded plan ends.
  rows.sort((a,b)=>acceptanceStates.indexOf(a.state)-acceptanceStates.indexOf(b.state)||
    Number(b.pastPlanEnd)-Number(a.pastPlanEnd)||
    (a.due??'9999-12-31').localeCompare(b.due??'9999-12-31'));
  return {rows,counts,day:knownDay,pastPlanEnd:knownDay&&latest&&counts.unavailable<units.length?rows.filter(row=>row.pastPlanEnd).length:null};
}
