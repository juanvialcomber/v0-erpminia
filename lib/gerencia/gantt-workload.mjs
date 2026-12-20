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

// Use profile identity, not display names, for all workload-to-queue links.
export function overdueCountsByAssignee(queue){
 const counts=new Map();
 for(const row of queue){
   if(!row.assigneeId)continue;
   counts.set(row.assigneeId,(counts.get(row.assigneeId)??0)+1);
 }
 return counts;
}

export function filterGanttOverdueQueue(queue,{assigneeId=null,level='all'}={}){
 return queue.filter(row=>(assigneeId===null||row.assigneeId===assigneeId)&&(level==='all'||row.level===level));
}

export function workloadOwnerLabels(rows){
 const names=new Map();
 for(const row of rows)names.set(row.name,(names.get(row.name)??0)+1);
 return new Map(rows.map(row=>[row.id,names.get(row.name)>1?row.name+' · perfil '+row.id.slice(-8):row.name]));
}
