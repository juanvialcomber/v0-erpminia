import {isCalendarDate} from '../production/stock-reconciliation.mjs';

const active=new Set(['open','in_progress','blocked']);
const priorityOrder=new Map([['urgent',0],['high',1],['medium',2],['low',3]]);
const tierOrder={today:0,review:1,followup:2};
const dayMs=86_400_000;
const relativeDay=(date,cutoff)=>Math.round((Date.parse(date+'T12:00:00Z')-Date.parse(cutoff+'T12:00:00Z'))/dayMs);

// Recommendation from verified status/date snapshots; never a change to saved priority.
export function rankCorrectiveActions(rows,day,riskQueue=[],escalations=[]){
  if(!isCalendarDate(day))throw new Error('Invalid cutoff');
  const risk=new Map(riskQueue.map(row=>[row.id,row]));
  const escalation=new Map(escalations.map(row=>[row.id,row.level]));
  return rows.flatMap(row=>{
    if(!active.has(row.status))return [];
    if(row.dueDate!==null&&!isCalendarDate(row.dueDate))throw new Error('Invalid commitment deadline');
    const days=row.dueDate===null?null:relativeDay(row.dueDate,day);
    const overdue=days!==null&&days<0, dueToday=days===0;
    const near=days!==null&&days>=0&&days<=3;
    const blocked=row.status==='blocked', urgent=row.priority==='urgent',high=row.priority==='high';
    const critical=escalation.get(row.id)==='critical';
    const signals=risk.get(row.id)?.reasons??[];
    const tier=critical||dueToday||((blocked||urgent)&&(overdue||near))?'today':
      overdue||near||blocked||urgent||signals.length?'review':'followup';
    const reasons=[
      overdue?'overdue':dueToday?'due_today':near?'due_soon':days===null?'no_deadline':'scheduled',
      ...(blocked?['blocked']:[]),
      ...(urgent?['priority_urgent']:high?['priority_high']:[]),
      ...signals.filter(signal=>signal==='not_started'||signal==='no_status_change'||signal==='recent_postponement'),
    ];
    const next=blocked?'unblock':overdue?'recovery':days===null?'set_deadline':
      row.status==='open'&&near?'start':'check_progress';
    return [{id:row.id,title:row.title,module:row.module,assignee:row.assignee,priority:row.priority,
      status:row.status,dueDate:row.dueDate,days,tier,reasons,next}];
  }).sort((a,b)=>tierOrder[a.tier]-tierOrder[b.tier]||
    Number(b.days!==null&&b.days<0)-Number(a.days!==null&&a.days<0)||
    (priorityOrder.get(a.priority)??4)-(priorityOrder.get(b.priority)??4)||
    Number(b.status==='blocked')-Number(a.status==='blocked')||
    (a.days??Number.MAX_SAFE_INTEGER)-(b.days??Number.MAX_SAFE_INTEGER)||a.id.localeCompare(b.id));
}
