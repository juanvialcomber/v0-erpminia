export const ganttUuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const modules=new Map([
  ['mantenimiento',['mantenimiento']],['bodega',['bodega']],['hse',['prevención','prevencion','hse']],['legal',['legal']],
]);
export const documentModulesForArea=area=>modules.get(area)??[];
const checkedPrefix='gantt-storage-v1:';
const legacyPrefix='module_documents:';
export const documentVersion=value=>value==null?'':String(value);
export const documentSearchPattern=value=>'%'+value.trim().replace(/[\\%_]/g,'\\$&')+'%';

export function formatGanttEvidence(reference,document){
  const text=reference.trim();
  if(!document){
    if(text.length<5||text.length>1000||text.startsWith(checkedPrefix)||text.startsWith(legacyPrefix))return null;
    return text;
  }
  if(!ganttUuid.test(document.id)||typeof document.version!=='string'||document.version.length>80)return null;
  let version;
  try{version=encodeURIComponent(document.version);}catch{return null;}
  const result=checkedPrefix+document.id+':'+version+' · '+text;
  return result.length<=1000?result.trimEnd():null;
}

export function readGanttEvidence(reference){
  const checked=/^gantt-storage-v1:([a-f0-9-]{36}):([^ ]*) ·(?: (.*))?$/is.exec(reference);
  if(checked&&ganttUuid.test(checked[1])){
    try{
      const version=decodeURIComponent(checked[2]);
      if(version.length<=80)return {kind:'storage-checked',reference:checked[3]??'',document:{id:checked[1],version}};
    }catch{/* A malformed record is never counted as checked. */}
  }
  if(reference.startsWith(legacyPrefix))return {kind:'legacy-document',reference,document:null};
  return {kind:'manual',reference,document:null};
}

export function summarizeDocumentCoverage(closures){
  const eligible=closures.filter(item=>documentModulesForArea(item.module).length>0);
  const checked=eligible.filter(item=>item.receipt?.kind==='storage-checked').length;
  return {eligible:eligible.length,checked,rate:eligible.length?Math.round(100*checked/eligible.length):null};
}
