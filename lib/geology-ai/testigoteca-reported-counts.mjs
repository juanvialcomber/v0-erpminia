// Documentary drilling-report counts are not physical boxes, custody or
// an additive stock total. The reader already scopes these rows to the
// selected canonical hole and its organization.
const text=v=>typeof v==='string'&&v.trim()?v.trim():null;
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/i.test(v)?v.toLowerCase():null;
const integer=v=>{
 if(typeof v==='string'&&!/^\d+(?:\.0+)?$/.test(v.trim()))return null;
 const n=typeof v==='number'?v:typeof v==='string'?Number(v):NaN;
 return Number.isSafeInteger(n)&&n>=0?n:null;
};
const day=v=>{
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return null;
 const d=new Date(v+'T12:00:00Z');
 return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v?v:null;
};

export function reportedBoxCounts(rows,complete=true){
 const normalized=[],seen=new Set();
 let invalid=0;
 for(const row of rows??[]){
  if(!row||row.box_count==null)continue;
  const count=integer(row.box_count),date=day(row.operation_date),file=text(row.source_file),sheet=text(row.source_sheet),
   line=integer(row.source_row),shift=text(row.shift_code_raw),hash=digest(row.source_file_sha256);
  if(count===null||!date||!file||!sheet||line===null||line===0){invalid++;continue;}
  // Repeated exact source and value is one documentary row. When the source
  // does not identify a byte-level version, do not collapse plausible versions.
  const key=hash?JSON.stringify([hash,sheet,line,date,shift,count]):null;
  if(key&&seen.has(key))continue;
  if(key)seen.add(key);
  normalized.push({id:text(row.id),date,shift,count,file,sheet,line});
 }
 normalized.sort((a,b)=>b.date.localeCompare(a.date)||(a.shift??'').localeCompare(b.shift??'')||a.file.localeCompare(b.file)||a.sheet.localeCompare(b.sheet)||a.line-b.line);
 const lastDate=normalized[0]?.date??null;
 const latest=normalized.filter(row=>row.date===lastDate);
 return {state:!complete||invalid>0?'partial':latest.length?'available':'empty',lastDate,
  evidenceRows:normalized.length,invalidRows:invalid,latestRows:latest.slice(0,20),moreLatestRows:latest.length>20};
}

export function catalogBoxEvidence(physical,report){
 return {physicalBoxes:physical?.error?null:integer(physical?.count),
  linkedReportRows:report?.error?null:integer(report?.count),
  lastReportedDate:report?.error?null:day(report?.data?.[0]?.operation_date)};
}
