import {currentChileDate} from '../production/engineering-plan-period.mjs';
import {isCalendarDate} from '../production/stock-reconciliation.mjs';
import {exceptionRuleForReference} from './operational-exceptions.mjs';

export const persistentOverdueDays=7;
export const persistentBlockedDays=3;
const dayMs=86_400_000;
const calendarDays=(later,earlier)=>Math.round((Date.parse(later+'T12:00:00Z')-Date.parse(earlier+'T12:00:00Z'))/dayMs);

// Consume the already reconciled overdue queue and validated commitment ledger.
export function buildPersistentEscalations(tasks,events,overdueQueue,day){
  if(!isCalendarDate(day))throw new Error('Invalid escalation cutoff');
  const overdue=new Map(overdueQueue.map(item=>[item.id,item]));
  const enteredBlocked=new Map(),reopened=new Map();
  const remember=(map,event)=>{
    const previous=map.get(event.commitment_id);
    if(!previous||BigInt(event.id)>BigInt(previous.id))map.set(event.commitment_id,event);
  };
  for(const event of events){
    if(event.status==='blocked'&&event.previous_status!=='blocked')remember(enteredBlocked,event);
    if(event.previous_status==='done'&&event.status!=='done')remember(reopened,event);
  }
  return tasks.flatMap(task=>{
    if(!['open','in_progress','blocked'].includes(task.status))return [];
    const module=exceptionRuleForReference(task.source_reference)?.[1];
    if(!module)throw new Error('Unknown escalation area');
    const late=overdue.get(task.id);
    const overdueDays=late?.days??null;
    const blockedEntry=task.status==='blocked'?enteredBlocked.get(task.id):null;
    if(task.status==='blocked'&&!blockedEntry)throw new Error('Missing start of blocked status');
    const blockedSince=blockedEntry?currentChileDate(new Date(blockedEntry.created_at)):null;
    const blockedDays=blockedSince?calendarDays(day,blockedSince):null;
    if(blockedDays!==null&&(!Number.isFinite(blockedDays)||blockedDays<0))throw new Error('Invalid blocked history');
    const reopenedEntry=reopened.get(task.id);
    const reopenedOn=reopenedEntry?currentChileDate(new Date(reopenedEntry.created_at)):null;
    const daysUnresolved=overdueDays===null?null:reopenedOn?Math.min(overdueDays,calendarDays(day,reopenedOn)):overdueDays;
    const overduePersistent=daysUnresolved!==null&&daysUnresolved>=persistentOverdueDays;
    const blockedPersistent=blockedDays!==null&&blockedDays>=persistentBlockedDays;
    if(!overduePersistent&&!blockedPersistent)return [];
    return [{
      id:task.id,title:task.title,assignee:task.assignee,module,
      overdueDays,daysUnresolved,reopenedOn,blockedDays,blockedSince,dueDate:late?.dueDate??null,
      kind:overduePersistent&&blockedPersistent?'both':overduePersistent?'overdue':'blocked',
    }];
  }).sort((a,b)=>Number(b.kind==='both')-Number(a.kind==='both')||
    (b.daysUnresolved??0)-(a.daysUnresolved??0)||(b.blockedDays??0)-(a.blockedDays??0)||a.id.localeCompare(b.id));
}
