const identity=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const routeByArea={engineering:'/dashboard/ingenieria/proyectos',finance:'/dashboard/finanzas',legal:'/dashboard/legal'};

export function sharedProjectId(value){
  return typeof value==='string'&&identity.test(value)?value.toLowerCase():null;
}
export function sharedProjectHref(area,value){
  const id=sharedProjectId(value);
  if(!id||!Object.hasOwn(routeByArea,area))return null;
  return routeByArea[area]+'?project='+encodeURIComponent(id)+'#cartera-compartida';
}
export function projectEvidenceHref(kind,value){
  const id=sharedProjectId(value);
  if(!id||!['invoice','order'].includes(kind))return null;
  return '/dashboard/finanzas/conciliacion-proyectos?project='+encodeURIComponent(id)+'&fuente='+kind;
}
export function visibleProjectRows(rows,value){
  const id=sharedProjectId(value);
  return id?rows.filter(row=>sharedProjectId(row.id)===id):rows;
}
