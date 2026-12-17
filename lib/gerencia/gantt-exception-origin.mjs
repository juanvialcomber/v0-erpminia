import {isCalendarDate} from '../production/stock-reconciliation.mjs';
import {exceptionRuleForReference} from './operational-exceptions.mjs';

// A commitment stores the originating indicator and Chile day, not a source-row snapshot.
export function readGanttExceptionOrigin(reference){
  if(typeof reference!=='string')return null;
  const rule=exceptionRuleForReference(reference);
  if(!rule)return null;
  const day=reference.split(':')[2];
  if(!isCalendarDate(day))return null;
  return {code:rule[0],module:rule[1],label:rule[2],day};
}

export function compareGanttSourceRead(recordedDay,expected,live){
  if(!isCalendarDate(recordedDay)||!isCalendarDate(live.day))return 'unverified';
  if(recordedDay!==live.day)return 'different_day';
  if(!Number.isSafeInteger(expected)||expected<0||!Number.isSafeInteger(live.total)||live.total<0)return 'unverified';
  return expected===live.total?'same_count':'changed_count';
}
