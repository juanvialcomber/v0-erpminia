// Read-only summaries of authorized operational reports. Never mutate equipment,
// dispatches, stock, drilling or OT. No raw sender, file paths or chat bodies.
import {chileDate} from '../production/plant-report-review.mjs';
import {declaredMineHint,extractWhatsappSections} from '../messages/whatsapp-triage.mjs';
const norm=s=>String(s??'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim();
const time=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))?Date.parse(s):null;
const validDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s+'T12:00:00Z').toISOString().slice(0,10)===s;
const mines=['Don Jaime','Peumo','Raíz del Cobre','San Pedro'];
const mineLabel=s=>mines.find(m=>norm(m)===norm(s))??null;
const dated=(rows,now)=>rows.filter(r=>time(r.occurred_at)!==null&&time(r.occurred_at)<=now).sort((a,b)=>time(b.occurred_at)-time(a.occurred_at));

export function mineTripPlans(messages,now=Date.now()){
 const today=chileDate(new Date(now).toISOString()), seen=new Set(), plans=[];
 for(const m of dated(messages,now)){
  if(chileDate(m.occurred_at)!==today||typeof m.body!=='string'||m.body.length>16000)continue;
  const sections=extractWhatsappSections({groupName:'Grupo 2',text:m.body});
  const blocks=sections.filter(s=>/^\s*\*?viajes para hoy\b/.test(norm(s.title)));
  if(blocks.length!==1)continue;
  const b=blocks[0], lines=m.body.replace(/\r/g,'').split('\n').slice(b.lineStart-1,b.lineEnd);
  const numbers=[];
  for(const line of lines){
   const matches=[...norm(line).matchAll(/\b([1-9]\d{0,2})\s+viajes?\b/g)];
   if(matches.length===1)numbers.push(Number(matches[0][1]));
   else if(matches.length>1){numbers.length=0;break;}
  }
  if(!numbers.length)continue;
  const mine=declaredMineHint(m.body)?.replace(/^Mina /,'')??null;
  // Unattributed reports remain separate; do not merge or assume a mine.
  const key=mine??'unknown';
  if(seen.has(key))continue;
  seen.add(key);plans.push({mine,trips:numbers.reduce((a,b)=>a+b,0),reportedAt:m.occurred_at});
 }
 return plans;
}

const weekdays=['domingo','lunes','martes','miercoles','jueves','viernes','sabado'];
function nextWeekday(date,weekday){
 const d=new Date(date+'T12:00:00Z');
 const offset=(weekdays.indexOf(weekday)-d.getUTCDay()+7)%7;
 if(!Number.isInteger(offset)||offset<0)return null;
 d.setUTCDate(d.getUTCDate()+offset);
 return d.toISOString().slice(0,10);
}
export function dispatchSignals(messages,now=Date.now()){
 const today=chileDate(new Date(now).toISOString());
 let trucks=null,qualityRequest=null;
 for(const m of dated(messages,now)){
  const body=norm(m.body),sent=chileDate(m.occurred_at);
  if(!sent||!body)continue;
  if(!qualityRequest&&sent===today&&/\b(?:favor|necesitamos|solicitamos)\b/.test(body)&&/\bhumedad(?:es)?\b/.test(body)&&/\bleyes\b/.test(body)&&/\bdespachos?\b/.test(body)){
   const reference=body.match(/\b(?:del|de los)\s+(lunes|martes|miercoles|jueves|viernes|sabado|domingo)\s+(\d{1,2})\b/);
   qualityRequest={reportedAt:m.occurred_at,reference:reference?reference[1]+' '+reference[2]:null};
  }
  if(!trucks){
   const match=body.match(/\b(?:se solicitaron|se solicitan|se solicitaran)\s+([1-9]\d{0,2})\s+camiones\s+(?:el\s+)?(?:dia\s+)?(lunes|martes|miercoles|jueves|viernes|sabado|domingo|hoy)\b/);
   if(match&&(match[2]==='hoy'?sent:nextWeekday(sent,match[2]))===today)trucks={count:Number(match[1]),date:today,reportedAt:m.occurred_at};
  }
 }
 return {trucks,qualityRequest};
}

export function equipmentReports(manifests,rows,today){
 const byId=new Map(manifests.filter(m=>m.download_state==='downloaded'&&m.ingest_state==='staged'&&validDate(m.source_cutoff_date)&&m.source_cutoff_date<=today&&/^[a-f0-9]{64}$/i.test(m.source_sha256??'')&&time(m.email_sent_at)!==null).map(m=>[m.id,m]));
 const bySource=new Map();
 for(const r of rows){
  const m=byId.get(r.source_manifest_id),mine=mineLabel(r.mine_name);
  if(!m||!mine||r.source_file_sha256!==m.source_sha256||r.report_date!==m.source_cutoff_date||!norm(r.asset_name_raw)||r.evidence_status!=='email_workbook_no_meter_photo')continue;
  const entry=bySource.get(m.id)??{mine,date:r.report_date,receivedAt:m.email_sent_at,expected:Number(m.source_profile?.meter_rows),hash:m.source_sha256,rows:[]};
  if(entry.mine!==mine)entry.conflict=true;
  entry.rows.push(r);bySource.set(m.id,entry);
 }
 return mines.map(mine=>{
  const sources=[...bySource.values()].filter(s=>s.mine===mine).sort((a,b)=>b.date.localeCompare(a.date)||time(b.receivedAt)-time(a.receivedAt));
  const latest=sources[0];
  if(!latest)return {mine,status:'missing'};
  const same=sources.filter(s=>s.date===latest.date&&time(s.receivedAt)===time(latest.receivedAt));
  const identities=new Set(latest.rows.map(r=>norm(r.asset_name_raw)));
  if(latest.conflict||same.length!==1||identities.size!==latest.rows.length||latest.expected!==latest.rows.length)return {mine,status:'ambiguous',date:latest.date};
  const counts={operational:0,observation:0,out:0,standby:0,unknown:0};
  const risks=new Set(),attentionRows=[];
  for(const r of latest.rows){
   const s=norm(r.reported_equipment_status);
   const k=s==='operativo'?'operational':s==='operativo + obs'?'observation':s==='fuera de servicio'?'out':s==='standby'?'standby':'unknown';
   counts[k]++;
   const issue=norm(r.reported_issue),rowRisks=[];
   if(/\bsin (?:sistema (?:de )?)?h(?:o|o?m)b?re muerto\b/.test(issue)||/\bsin sistema hobre muerto\b/.test(issue))rowRisks.push('Falta sistema hombre muerto');
   if(/\b(?:fuga|perdida)\b.{0,50}\b(?:combustible|petroleo|diesel)\b/.test(issue))rowRisks.push('Fuga de combustible reportada');
   for(const risk of rowRisks)risks.add(risk);
   if((k==='out'||rowRisks.length)&&Number.isSafeInteger(r.source_row)&&r.source_row>0)attentionRows.push({row:r.source_row,sheet:typeof r.source_sheet==='string'&&r.source_sheet.length<=100?r.source_sheet:null,state:k==='out'?'Fuera de servicio':'Observación de seguridad',risks:rowRisks});
  }
  return {mine,status:'reported',date:latest.date,receivedAt:latest.receivedAt,total:latest.rows.length,versions:new Set(sources.filter(s=>s.date===latest.date).map(s=>s.hash)).size,risks:[...risks].sort(),attentionRows:attentionRows.sort((a,b)=>a.row-b.row),...counts};
 });
}
