export function workloadByAssignee(tasks,day){
 const groups=new Map();
 for(const task of tasks){
   let row=groups.get(task.assignee_profile_id);
   if(!row){row={id:task.assignee_profile_id,name:task.assignee,total:0,active:0,overdue:0,blocked:0,dueToday:0,done:0};groups.set(row.id,row);}
   row.total++;
   if(task.status==='done')row.done++;
   else{
     row.active++;
     if(task.status==='blocked')row.blocked++;
     if(task.due_date&&task.due_date<day)row.overdue++;
     if(task.due_date===day)row.dueToday++;
   }
 }
 return [...groups.values()].sort((a,b)=>b.overdue-a.overdue||b.active-a.active||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
}
