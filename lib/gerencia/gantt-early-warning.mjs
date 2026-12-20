const dayMs=86_400_000;
const span=(later,earlier)=>Math.round((Date.parse(later+'T12:00:00Z')-Date.parse(earlier+'T12:00:00Z'))/dayMs);
export const earlyWarningWindow=7;

// Only observable schedule and state signals. These are not probabilities or overdue notices.
export function buildEarlyWarningQueue(rows,day){
  const validDay=value=>{
    if(typeof value!=='string')return false;
    const match=/^(\d{4}|[+-]\d{6})-(\d{2})-(\d{2})$/.exec(value);
    if(!match)return false;
    const time=Date.parse(value+'T12:00:00Z');
    if(!Number.isFinite(time))return false;
    const date=new Date(time);
    return date.getUTCFullYear()===Number(match[1])&&date.getUTCMonth()+1===Number(match[2])&&date.getUTCDate()===Number(match[3]);
  };
  const safeSpan=(later,earlier)=>validDay(later)&&validDay(earlier)?span(later,earlier):NaN;
  const queue=[];
  for(const row of rows){
    if(!row.dueDate||!['open','in_progress','blocked'].includes(row.status))continue;
    const daysToDue=safeSpan(row.dueDate,day);
    if(!Number.isFinite(daysToDue)||daysToDue<0||daysToDue>earlyWarningWindow)continue;
    const reasons=[];
    if(daysToDue===0)reasons.push('due_today');
    if(row.status==='blocked')reasons.push('blocked');
    if(row.status==='open'&&daysToDue<=3)reasons.push('not_started');
    if((row.priority==='high'||row.priority==='urgent')&&daysToDue<=3)reasons.push('high_priority');
    const statusAge=row.lastStatusChangeDay?safeSpan(day,row.lastStatusChangeDay):NaN;
    if(row.status==='in_progress'&&daysToDue<=3&&statusAge>=4)reasons.push('no_status_change');
    const postponedAge=row.lastPostponedDay?safeSpan(day,row.lastPostponedDay):NaN;
    if(postponedAge>=0&&postponedAge<=7)reasons.push('recent_postponement');
    if(!reasons.length)continue;
    queue.push({id:row.id,title:row.title,module:row.module,assignee:row.assignee,
      dueDate:row.dueDate,status:row.status,daysToDue,reasons,
      level:daysToDue===0||(row.status==='blocked'&&daysToDue<=3)?'attention':'watch'});
  }
  return queue.sort((a,b)=>Number(b.level==='attention')-Number(a.level==='attention')||
    a.daysToDue-b.daysToDue||b.reasons.length-a.reasons.length||a.id.localeCompare(b.id));
}
