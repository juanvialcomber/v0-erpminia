import {currentChileDate} from '../production/engineering-plan-period.mjs';
import {isCalendarDate} from '../production/stock-reconciliation.mjs';
import {exceptionRuleForReference} from './operational-exceptions.mjs';

export const recurrenceWindows=[28,56];
const dayMs=86_400_000;
const firstDay=(day,days)=>new Date(Date.parse(day+'T12:00:00Z')-(days-1)*dayMs).toISOString().slice(0,10);

// Source references identify a daily indicator, not an incident or its root cause.
export function buildRecurringExceptions(tasks,day){
  if(!isCalendarDate(day))throw new Error('Invalid recurrence cutoff');
  const observed=[],unusable=[];
  for(const task of tasks){
    const stamp=new Date(task.created_at);
    if(!Number.isFinite(stamp.getTime()))throw new Error('Invalid commitment date');
    const createdOn=currentChileDate(stamp);
    const rule=exceptionRuleForReference(task.source_reference);
    const sourceDay=rule?task.source_reference.split(':')[2]:null;
    if(!rule||!sourceDay||!isCalendarDate(sourceDay)||sourceDay>createdOn||sourceDay>day){
      unusable.push(createdOn);
      continue;
    }
    const [code,module,label]=rule;
    observed.push({code,module,label,sourceDay,open:task.status!=='done'});
  }
  return recurrenceWindows.map(days=>{
    const from=firstDay(day,days);
    const groups=new Map(),trackedDays=new Set();
    let linkedCommitments=0;
    for(const row of observed){
      if(row.sourceDay<from)continue;
      trackedDays.add(row.sourceDay);
      linkedCommitments++;
      const group=groups.get(row.code)??{code:row.code,module:row.module,label:row.label,days:new Set(),commitments:0,active:0};
      group.days.add(row.sourceDay);
      group.commitments++;
      if(row.open)group.active++;
      groups.set(row.code,group);
    }
    const entries=[...groups.values()].map(group=>{
      const {days,...identity}=group;
      const evidenceDays=[...days].sort().reverse();
      return {...identity,evidenceDays,firstSeen:evidenceDays.at(-1),lastSeen:evidenceDays[0]};
    }).sort((a,b)=>b.evidenceDays.length-a.evidenceDays.length||b.active-a.active||b.lastSeen.localeCompare(a.lastSeen)||a.code.localeCompare(b.code));
    return {days,from,to:day,trackedDays:trackedDays.size,linkedCommitments,
      excludedCommitments:unusable.filter(date=>date>=from&&date<=day).length,
      recurringTypes:entries.filter(entry=>entry.evidenceDays.length>1).length,entries};
  });
}
