const dayMs=86_400_000;
const span=(later,earlier)=>Math.round((Date.parse(later+'T12:00:00Z')-Date.parse(earlier+'T12:00:00Z'))/dayMs);
export const earlyWarningWindow=7;

// Only observable schedule and state signals. These are not probabilities or overdue notices.
export function buildEarlyWarningQueue(rows,day){
  const queue=[];
  for(const row of rows){
    if(!row.dueDate||!['open','in_progress','blocked'].includes(row.status))continue;
    const daysToDue=span(row.dueDate,day);
    if(!Number.isFinite(daysToDue)||daysToDue<0||daysToDue>earlyWarningWindow)continue;
    const reasons=[];
    if(daysToDue===0)reasons.push('due_today');
    if(row.status==='blocked')reasons.push('blocked');
    if(row.status==='open'&&daysToDue<=3)reasons.push('not_started');
    if((row.priority==='high'||row.priority==='urgent')&&daysToDue<=3)reasons.push('high_priority');
    if(row.status==='in_progress'&&daysToDue<=3&&row.lastStatusChangeDay&&span(day,row.lastStatusChangeDay)>=4)reasons.push('no_status_change');
    if(row.lastPostponedDay&&span(day,row.lastPostponedDay)>=0&&span(day,row.lastPostponedDay)<=7)reasons.push('recent_postponement');
    if(!reasons.length)continue;
    queue.push({id:row.id,title:row.title,module:row.module,assignee:row.assignee,
      dueDate:row.dueDate,status:row.status,daysToDue,reasons,
      level:daysToDue===0||(row.status==='blocked'&&daysToDue<=3)?'attention':'watch'});
  }
  return queue.sort((a,b)=>Number(b.level==='attention')-Number(a.level==='attention')||
    a.daysToDue-b.daysToDue||b.reasons.length-a.reasons.length||a.id.localeCompare(b.id));
}
