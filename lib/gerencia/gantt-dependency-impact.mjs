// Programmed dependencies only: reachability indicates exposure, not a predicted late date.
export function buildDependencyIndex(tasks){
  const tasksByKey=new Map();
  const successors=new Map();
  const pending=new Map();
  for(const task of tasks){
    if(tasksByKey.has(task.key))throw new Error('Duplicate task key: '+task.key);
    tasksByKey.set(task.key,task);
    successors.set(task.key,[]);
    pending.set(task.key,task.dependsOn.length);
  }
  for(const task of tasks){
    const seen=new Set();
    for(const parent of task.dependsOn){
      if(!tasksByKey.has(parent))throw new Error('Unknown dependency: '+parent);
      if(seen.has(parent))throw new Error('Duplicate dependency: '+parent+' → '+task.key);
      seen.add(parent);
      successors.get(parent).push(task.key);
    }
  }
  // A cyclic plan cannot be called a dependency chain.
  const frontier=[...pending].filter(([,count])=>count===0).map(([key])=>key);
  for(let i=0;i<frontier.length;i++){
    for(const child of successors.get(frontier[i])){
      const remaining=pending.get(child)-1;
      pending.set(child,remaining);
      if(remaining===0)frontier.push(child);
    }
  }
  if(frontier.length!==tasksByKey.size)throw new Error('Cyclic dependency plan');
  for(const children of successors.values())children.sort();
  return {tasksByKey,successors};
}

const priority=key=>/^P[0-3]$/.test(key)?Number(key.slice(1)):4;

export function dependencyImpact(index,selected){
  const root=index.tasksByKey.get(selected);
  if(!root)return null;
  const queue=[selected];
  const paths=new Map([[selected,[selected]]]);
  for(let i=0;i<queue.length;i++){
    for(const child of index.successors.get(queue[i])){
      if(paths.has(child))continue;
      paths.set(child,[...paths.get(queue[i]),child]);
      queue.push(child);
    }
  }
  const downstream=queue.slice(1).map(key=>{
    const task=index.tasksByKey.get(key),path=paths.get(key);
    return {task,path,depth:path.length-1,crossArea:task.unit!==root.unit};
  }).sort((a,b)=>a.depth-b.depth||priority(a.task.priority)-priority(b.task.priority)||a.task.key.localeCompare(b.task.key));
  return {
    root,
    upstream:root.dependsOn.map(key=>index.tasksByKey.get(key)),
    downstream,
    directCount:downstream.filter(row=>row.depth===1).length,
    indirectCount:downstream.filter(row=>row.depth>1).length,
    crossAreaCount:downstream.filter(row=>row.crossArea).length,
    otherAreas:[...new Set(downstream.filter(row=>row.crossArea).map(row=>row.task.unit))].sort(),
  };
}

export function strongestCrossAreaDependencies(index,limit=3){
  return [...index.tasksByKey.keys()].map(key=>dependencyImpact(index,key))
    .filter(item=>item.crossAreaCount>0)
    .sort((a,b)=>b.otherAreas.length-a.otherAreas.length||b.crossAreaCount-a.crossAreaCount||a.root.key.localeCompare(b.root.key))
    .slice(0,limit);
}
