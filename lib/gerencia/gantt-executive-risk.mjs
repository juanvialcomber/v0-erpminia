import {isCalendarDate} from '../production/stock-reconciliation.mjs';

export const executiveRiskTargets={
  today:'gantt-priority-detail',
  overdue:'gantt-overdue-detail',
  upcoming:'gantt-upcoming-detail',
  persistent:'gantt-persistent-detail',
  recurring:'gantt-recurrence-detail',
};
const flags=['today','overdue','upcoming','persistent'];
const counts=()=>({commitments:0,today:0,overdue:0,upcoming:0,persistent:0,recurring:0});

// All live signals use the same already reconciled snapshot. Recurrence is a different unit.
export function buildExecutiveRisk(performance,persistentEscalations,recurringExceptions){
  if(!isCalendarDate(performance.day))throw new Error('Invalid executive risk cutoff');
  const recurrence=recurringExceptions.find(period=>period.days===28);
  if(!recurrence||recurrence.to!==performance.day)throw new Error('Missing recurrence cutoff');
  const activeCount=performance.summary.total-performance.summary.completed;
  if(!Number.isSafeInteger(activeCount)||activeCount<0)throw new Error('Invalid active commitment count');

  const byId=new Map(),byArea=new Map(),total=counts();
  const areaFor=key=>{
    if(!byArea.has(key))byArea.set(key,{key,...counts()});
    return byArea.get(key);
  };
  for(const [flag,rows] of [
    ['today',performance.correctivePriority.filter(row=>row.tier==='today')],
    ['overdue',performance.queue],['upcoming',performance.riskQueue],['persistent',persistentEscalations],
  ]){
    for(const row of rows){
      const stored=byId.get(row.id)??{module:row.module,flags:new Set()};
      if(stored.module!==row.module)throw new Error('Inconsistent risk area');
      stored.flags.add(flag);
      byId.set(row.id,stored);
    }
  }
  if(byId.size>activeCount)throw new Error('Risks exceed active commitments');
  for(const row of byId.values()){
    const area=areaFor(row.module);
    area.commitments++;
    total.commitments++;
    for(const flag of flags)if(row.flags.has(flag)){area[flag]++;total[flag]++;}
  }

  // One recurrence per recorded indicator; do not add these to the live commitment total.
  const recurringKeys=new Set();
  for(const entry of recurrence.entries){
    if(new Set(entry.evidenceDays).size<2||recurringKeys.has(entry.code))continue;
    recurringKeys.add(entry.code);
    areaFor(entry.module).recurring++;
    total.recurring++;
  }
  const areas=[...byArea.values()].sort((a,b)=>b.today-a.today||b.persistent-a.persistent||
    b.commitments-a.commitments||b.recurring-a.recurring||a.key.localeCompare(b.key));
  return {day:performance.day,activeCount,total,areas,recurrence:{from:recurrence.from,days:recurrence.days,trackedDays:recurrence.trackedDays}};
}
