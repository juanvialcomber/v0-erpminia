export function readGanttCommitmentId(value){
 return typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
   ?value.toLowerCase():null;
}

export function ganttCommitmentHref(value){
 const id=readGanttCommitmentId(value);
 return id?'/dashboard/acciones?ganttCommitment='+encodeURIComponent(id):'/dashboard/acciones';
}
