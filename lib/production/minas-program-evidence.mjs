import {isCalendarDate} from './stock-reconciliation.mjs';

/** A monthly approval is not an approved daily baseline. */
export function assessMineProgramEvidence(day,documented,minePlan){
 if(!isCalendarDate(day))return 'no_closure';
 if(!documented||documented.state==='unavailable')return 'unavailable';
 if(documented.state==='missing')return 'missing';
 if(documented.state==='conflict')return 'conflict';
 if(!isCalendarDate(documented.start)||!isCalendarDate(documented.end)||
   day<documented.start||day>documented.end)return 'period';
 if(documented.state==='received')return 'received';
 if(documented.state!=='approved')return 'unavailable';
 if(!minePlan)return 'line_missing';
 if(!minePlan.code||minePlan.code!==documented.code||minePlan.periodStart!==documented.start||
    minePlan.periodEnd!==documented.end)return 'conflict';
 const source=minePlan.source;
 if(!source?.file||!/^[0-9a-f]{64}$/i.test(source.sha256??'')||
    source.periodStart!==minePlan.periodStart||source.periodEnd!==minePlan.periodEnd||
    !minePlan.sourceReference?.trim())return 'source_missing';
 return 'approved_monthly';
}
