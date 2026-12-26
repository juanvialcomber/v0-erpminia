// Bounded, evidence-first projection. No raw chat content, phone, sender, or
// attachment URL is serialized to the executive browser.
const rules=[
 {key:'plant1',label:'Piscina planta 1',pattern:/\b(?:piscina\s*(?:n[º°o.]?\s*)?1|n[º°o.]?\s*1)\b/},
 {key:'plant2',label:'Piscina planta 2',pattern:/\b(?:piscina\s*(?:n[º°o.]?\s*)?2(?!\s*(?:del\s+)?relave)|n[º°o.]?\s*2)\b/},
 {key:'workshop',label:'Piscina maestranza / taller',pattern:/\b(?:lado\s+(?:maestranza|taller)|piscina\s+(?:lado\s+)?taller)\b/},
 {key:'mataquito',label:'Piscina Mataquito',pattern:/\bpiscina\s+(?:de\s+)?mataquito\b/},
 {key:'drains',label:'Canaletas / drenaje',pattern:/\b(?:canaleta[s]?|canala|rejilla)\b/},
 {key:'emergency',label:'Piscina estación de relave',pattern:/\b(?:piscinas?\s+(?:de\s+)?estacion\s*(?:2|de bombeo)|piscina\s+de\s+emergencia)\b/},
 {key:'tailings',label:'Línea de relave',pattern:/\blinea\s+de\s+relave\b/},
];
const normalize=s=>String(s??'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
const iso=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?v:null;
const number=v=>v===null||v===undefined||v===''?null:Number.isFinite(Number(v))?Number(v):null;
const directive=/\b(?:favor|se instruye|revisar|mantener|limpiar|debe|solicit|informar estado)\b/;
const statusOf=clause=>{
 if(directive.test(clause)||/\b(?:no\s+limpi[oa]|suci[oa]|derrame(?!s?\s+(?:no|controlado))|residuos)\b/.test(clause)&&!/\bsin\s+(?:derrame|residuos)\b/.test(clause))return null;
 if(/\b(?:en limpieza|haciendo limpieza|continua haciendo limpieza|limpieza en curso)\b/.test(clause))return 'in_progress';
 if(/\b(?:nivel(?:es)? bajo[s]?|bajo nivel)\b/.test(clause) && /\blimpi[oa]s?\b/.test(clause))return 'clean_low';
 if(/\b(?:nivel(?:es)? bajo[s]?|bajo nivel)\b/.test(clause))return 'low';
 if(/\blimpi[oa]s?\b/.test(clause)||/\bsin residuos\b/.test(clause))return 'clean';
 if(/\b(?:tapad[oa]|sin derrame)\b/.test(clause))return 'reported_control';
 return null;
};
export function environmentalWatch(messages, now=Date.now(), truncated=false){
 const cells=new Map();
 const rows=[...messages].filter(m=>iso(m.occurred_at)&&Date.parse(m.occurred_at)<=now).sort((a,b)=>Date.parse(b.occurred_at)-Date.parse(a.occurred_at));
 for(const row of rows){
  const body=normalize(row.body);
  if(directive.test(body))continue;
  // Split compound captions; never transfer one asset's condition to the next.
  const clauses=body.split(/[\n;]+|\.\s+|(?=\bn[º°o.]?\s*[12]\b)|(?=\blado maestranza\b)/).map(s=>s.trim()).filter(Boolean);
  for(const clause of clauses){
    const matching=rules.filter(r=>r.pattern.test(clause) && (!(r.key==='plant1'||r.key==='plant2') || /\bpiscina/.test(clause) || /\bestado actual de piscinas?/.test(body)));
    if(matching.length!==1)continue;
    const rule=matching[0],status=statusOf(clause);
    if(!status||cells.has(rule.key))continue;
    cells.set(rule.key,{key:rule.key,label:rule.label,state:status,reportedAt:row.occurred_at,stale:now-Date.parse(row.occurred_at)>48*3600000});
  }
 }
 return {status:'available',truncated,items:rules.map(r=>cells.get(r.key)??{key:r.key,label:r.label,state:'unknown',reportedAt:null,stale:false})};
}
export function latestGrade(rows,now=Date.now()){
 const valid=rows.filter(r=>r.plant_validation_status==='valid'&&r.metallurgy_state==='assayed'&&/^\d{4}-\d{2}-\d{2}$/.test(r.operation_date)&&Date.parse(r.operation_date+'T12:00:00Z')<=now&&number(r.head_grade)!==null&&number(r.head_grade)>=0&&number(r.head_grade)<=100);
 const date=valid.map(r=>r.operation_date).sort().at(-1)??null;
 const atDate=valid.filter(r=>r.operation_date===date);
 const counts=new Map();
 for(const r of atDate)counts.set(r.shift_code,(counts.get(r.shift_code)??0)+1);
 const shifts=atDate.filter(r=>typeof r.shift_code==='string'&&r.shift_code.trim()&&counts.get(r.shift_code)===1).map(r=>({shift:r.shift_code,headGradePct:number(r.head_grade)}));
 return {date,shifts,ambiguous:atDate.length!==shifts.length,stale:date?now-Date.parse(date+'T12:00:00Z')>48*3600000:false};
}
export function latestLawReport(messages,attachments,now=Date.now()){
 const rows=messages.filter(m=>m.message_type==='imageMessage'&&iso(m.occurred_at)&&Date.parse(m.occurred_at)<=now&&/\b(?:ultimas?\s+leyes|leyes\s+(?:de\s+planta|del\s+dia|de\s+cancha))\b/.test(normalize(m.body))).sort((a,b)=>Date.parse(b.occurred_at)-Date.parse(a.occurred_at));
 const row=rows[0];if(!row)return null;
 const matches=attachments.filter(a=>String(a.message_id)===String(row.id));
 return {receivedAt:row.occurred_at,backupStored:matches.some(a=>a.download_status==='stored'),reviewReady:matches.some(a=>a.download_status==='stored'&&a.scan_status==='review_ready')};
}
