import {chileDate,projectPlantReportReview} from '../production/plant-report-review.mjs';
import {projectBalanceCandidates} from '../production/balance-review-candidates.mjs';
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
 if(/\b(?:nivel(?:es)?(?: de agua)? bajo[s]?|bajo nivel)\b/.test(clause) && /\blimpi[oa]s?\b/.test(clause))return 'clean_low';
 if(/\b(?:nivel(?:es)?(?: de agua)? bajo[s]?|bajo nivel)\b/.test(clause))return 'low';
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
  // Joint inspection wording has one condition for both numbered pools.
  if(/^(?:estado (?:actual )?de (?:las )?)?piscinas\s+n[º°o.]?\s*1\s+y\s+n[º°o.]?\s*2\s+limpias\s+y\s+nivel(?:es)? (?:de agua )?bajos?\.?$/.test(body)){
    const state=statusOf(body);
    if(state)for(const key of ['plant1','plant2'])if(!cells.has(key))cells.set(key,{key,label:rules.find(r=>r.key===key).label,state,reportedAt:row.occurred_at,stale:now-Date.parse(row.occurred_at)>48*3600000});
    continue;
  }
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
 const valid=rows.filter(r=>r.plant_validation_status==='valid'&&['assayed','partial'].includes(r.metallurgy_state)&&/^\d{4}-\d{2}-\d{2}$/.test(r.operation_date)&&Date.parse(r.operation_date+'T12:00:00Z')<=now&&number(r.head_grade)!==null&&number(r.head_grade)>=0&&number(r.head_grade)<=100);
 const dates=[...new Set(valid.map(r=>r.operation_date))].sort().reverse();
 function snapshot(date){
   const atDate=valid.filter(r=>r.operation_date===date);
   const counts=new Map();
   for(const r of atDate)counts.set(r.shift_code,(counts.get(r.shift_code)??0)+1);
   const shifts=atDate.filter(r=>typeof r.shift_code==='string'&&r.shift_code.trim()&&counts.get(r.shift_code)===1).map(r=>({shift:r.shift_code,headGradePct:number(r.head_grade),balanceIncomplete:r.metallurgy_state!=='assayed'}));
   return {date,shifts,ambiguous:atDate.length!==shifts.length,stale:date?now-Date.parse(date+'T12:00:00Z')>48*3600000:false};
 }
 const latest=snapshot(dates[0]??null);
 const previousComplete=latest.shifts.some(r=>r.shift==='A')&&latest.shifts.some(r=>r.shift==='B')?null:dates.slice(1).map(snapshot).find(r=>!r.ambiguous&&r.shifts.some(s=>s.shift==='A')&&r.shifts.some(s=>s.shift==='B'))??null;
 return {...latest,previousComplete};
}
export function recentLawMessages(messages,now=Date.now()){
 return messages.filter(m=>m.message_type==='imageMessage'&&iso(m.occurred_at)&&Date.parse(m.occurred_at)<=now&&/\b(?:ultimas?\s+leyes|leyes\s+(?:de\s+planta|del\s+dia|de\s+cancha))\b/.test(normalize(m.body))).sort((a,b)=>Date.parse(b.occurred_at)-Date.parse(a.occurred_at));
}
export function latestLawReport(messages,attachments,now=Date.now()){
 const row=recentLawMessages(messages,now)[0];if(!row)return null;
 const matches=attachments.filter(a=>String(a.message_id)===String(row.id));
 return {receivedAt:row.occurred_at,backupStored:matches.some(a=>a.download_status==='stored'),reviewReady:matches.some(a=>a.download_status==='stored'&&a.scan_status==='review_ready')};
}

// Latest reported heads are a bounded projection of the existing pending review,
// not assays. Conflicts, missing turns and incomplete balances stay explicit.
export function latestReportedGrades(messages,attachments,organizationId,groupIds,now=Date.now()){
 const selected=recentLawMessages(messages,now).slice(0,3);
 const today=chileDate(new Date(now).toISOString());
 const months=[...new Set(selected.map(m=>chileDate(m.occurred_at)?.slice(0,7)).filter(Boolean))];
 const turns=months.flatMap(month=>projectPlantReportReview({messages:selected,attachments,organizationId,allowedGroupIds:groupIds,month,scope:'chemistry'}).balanceReview.turns)
   .filter(t=>today&&t.date<=today);
 const projected=projectBalanceCandidates(turns);
 const dates=[...new Set(turns.filter(t=>t.versions.some(v=>Number.isFinite(v.values?.headGrade))).map(t=>t.date))].sort().reverse();
 function snapshot(date){
   if(!date)return null;
   const shifts=['A','B'].map(shift=>{
     const rows=projected.filter(r=>r.turn.date===date&&r.turn.shift===shift);
     if(rows.some(r=>r.conflictingFields.includes('headGrade')))return {shift,state:'conflict',headGradePct:null,balanceIncomplete:true};
     const candidates=rows.filter(r=>Number.isFinite(r.visible.headGrade)&&r.visible.headGrade>=0&&r.visible.headGrade<=100);
     if(!candidates.length)return {shift,state:'missing',headGradePct:null,balanceIncomplete:true};
     const values=new Set(candidates.map(r=>r.visible.headGrade));
     if(values.size!==1)return {shift,state:'conflict',headGradePct:null,balanceIncomplete:true};
     return {shift,state:'reported',headGradePct:candidates[0].visible.headGrade,balanceIncomplete:candidates.some(r=>r.turn.issues.includes('medición incompleta')||r.turn.issues.includes('error de fórmula')||r.turn.issues.includes('base de cálculo incompleta o inválida'))};
   });
   return {date,shifts};
 }
 const latest=snapshot(dates[0]);
 const previousComplete=latest&&latest.shifts.some(r=>r.state!=='reported')?dates.slice(1).map(snapshot).find(d=>d.shifts.every(r=>r.state==='reported'))??null:null;
 return {latest,previousComplete,publicationAllowed:false};
}
