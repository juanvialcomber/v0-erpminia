import test from 'node:test';
import assert from 'node:assert/strict';
import {environmentalWatch,latestGrade,latestLawReport} from '../lib/gerencia/executive-focus.mjs';
const now=Date.parse('2026-09-11T18:00:00Z');
test('separates compound reports, directives, old evidence and unknown assets',()=>{
 const rows=[
  {occurred_at:'2026-09-11T15:00:00Z',body:'Estado actual de piscinas de planta .. n1 limpia n2 nivel bajo. Lado maestranza nivel bajo',sender_name:'private',sender_chat_id:'private'},
  {occurred_at:'2026-09-11T16:00:00Z',body:'Favor revisar piscina 2 y mantener limpia'},
  {occurred_at:'2026-09-08T12:00:00Z',body:'Piscinas estación 2 de relave, en limpieza'},
  {occurred_at:'2026-09-12T00:00:00Z',body:'Piscina 1 en limpieza'},
  {occurred_at:'2026-09-11T16:00:00Z',body:'Equipo n1 limpio. Canaleta sin derrame'},
 ];
 const r=environmentalWatch(rows,now,true),map=Object.fromEntries(r.items.map(i=>[i.key,i]));
 assert.equal(map.plant1.state,'clean');assert.equal(map.plant2.state,'low');assert.equal(map.workshop.state,'low');
 assert.equal(map.emergency.state,'in_progress');assert.equal(map.emergency.stale,true);assert.equal(map.mataquito.state,'unknown');
 assert.equal(r.truncated,true);assert.doesNotMatch(JSON.stringify(r),/private|Favor revisar|sender_chat_id/);
});
test('shows dated valid heads even for an incomplete balance, refuses duplicate shifts, and marks historical data',()=>{
 const row={operation_date:'2026-08-18',shift_code:'A',head_grade:0.74,plant_validation_status:'valid',metallurgy_state:'assayed'};
 const r=latestGrade([row,{...row,shift_code:'B',head_grade:'0.81'},{...row,shift_code:'B',head_grade:0.82},{...row,operation_date:'2026-09-11',metallurgy_state:'partial'}],now);
 assert.equal(r.date,'2026-09-11');assert.equal(r.stale,false);assert.deepEqual(r.shifts,[{shift:'A',headGradePct:.74,balanceIncomplete:true}]);
 const historical=latestGrade([row,{...row,shift_code:'B',head_grade:'0.81'},{...row,shift_code:'B',head_grade:0.82}],now);
 assert.equal(historical.stale,true);assert.equal(historical.ambiguous,true);assert.equal(historical.shifts.length,1);
 assert.equal(latestGrade([{...row,head_grade:null}],now).date,null);
});
test('receipts disclose backup and review state but never claim official assay',()=>{
 const messages=[{id:44,occurred_at:'2026-09-10T16:00:00Z',body:'Últimas leyes de planta y cancha',message_type:'imageMessage',secret:'omit'},
 {id:45,occurred_at:'2026-09-11T17:00:00Z',body:'Se recibe turno a concentrado final',message_type:'imageMessage'}];
 const r=latestLawReport(messages,[{message_id:44,download_status:'stored',scan_status:'review_ready',extraction_json:{private:true}}],now);
 assert.deepEqual(r,{receivedAt:'2026-09-10T16:00:00Z',backupStored:true,reviewReady:true});
 assert.equal(latestLawReport([],[],now),null);
});

const org='test-org',sourceGroup='plant';
const headers=['FECHA','DIA','TURNOS','','Humedad','Tratado [TMS]','Ley Cabeza [%]','Ley Concentrado [%]','Ley Relave [%]','Recup Teorica [%]'];
function reportedFixture(messageId,occurred_at,rows,patch={}){
 const message={id:messageId,organization_id:org,group_id:sourceGroup,occurred_at,message_type:'imageMessage',body:'Últimas leyes de planta',sender_name:'do-not-expose'};
 const attachment={id:'attachment-'+messageId,message_id:messageId,organization_id:org,group_id:sourceGroup,mime_type:'image/jpeg',download_status:'stored',scan_status:'review_ready',sha256:String(messageId).padStart(64,'0'),storage_path:org+'/private-original',extraction_json:{document_kind:'balance metalúrgico',needs_human_review:true,tables:[{headers,rows}]},...patch};
 return {message,attachment};
}
const a=['10-09-2026','Jueves','A','4','0,985','110,001','1,23','20,15','0,25','80,00'];
const b=[null,null,'B','4','0,985','111,001','1,41','19,11','0,21','81,00'];
const current=['11-09-2026','Viernes','A','4','0,985',null,'1,72',null,null,'#DIV/0!'];

test('reported grades expose the newest partial shift and previous paired readings without promotion',async()=>{
 const {latestReportedGrades}=await import('../lib/gerencia/executive-focus.mjs');
 const first=reportedFixture(11,'2026-09-10T20:00:00Z',[a,b]);
 const second=reportedFixture(12,'2026-09-11T17:00:00Z',[a,b,current]);
 const result=latestReportedGrades([first.message,second.message],[first.attachment,second.attachment],org,[sourceGroup],now);
 assert.equal(result.publicationAllowed,false);
 assert.deepEqual(result.latest,{date:'2026-09-11',shifts:[{shift:'A',state:'reported',headGradePct:1.72,balanceIncomplete:true},{shift:'B',state:'missing',headGradePct:null,balanceIncomplete:true}]});
 assert.equal(result.previousComplete.date,'2026-09-10');
 assert.deepEqual(result.previousComplete.shifts.map(r=>r.headGradePct),[1.23,1.41]);
 assert.doesNotMatch(JSON.stringify(result),/private-original|do-not-expose|sourceGroup|attachment-|extraction_json/);
});

test('conflicting values, manual/unavailable media, cross-tenant and future source dates cannot be promoted',async()=>{
 const {latestReportedGrades}=await import('../lib/gerencia/executive-focus.mjs');
 const prev=reportedFixture(11,'2026-09-10T20:00:00Z',[a,b]);
 const first=reportedFixture(12,'2026-09-11T17:00:00Z',[current]);
 const changed=[...current];changed[6]='1,93';
 const second=reportedFixture(13,'2026-09-11T17:30:00Z',[changed]);
 const msgs=[prev.message,first.message,second.message],files=[prev.attachment,first.attachment,second.attachment];
 const result=latestReportedGrades(msgs,files,org,[sourceGroup],now);
 assert.equal(result.latest.shifts[0].state,'conflict');assert.equal(result.latest.shifts[0].headGradePct,null);
 assert.equal(latestReportedGrades([first.message],[{...first.attachment,organization_id:'other'}],org,[sourceGroup],now).latest,null);
 assert.equal(latestReportedGrades([first.message],[{...first.attachment,scan_status:'manual'}],org,[sourceGroup],now).latest,null);
 const future=reportedFixture(14,'2026-09-11T17:00:00Z',[[...current].map((v,i)=>i===0?'12-09-2026':v)]);
 assert.equal(latestReportedGrades([future.message],[future.attachment],org,[sourceGroup],now).latest,null);
});

test('canonical partial current day keeps previous paired heads without inventing the missing shift',()=>{
 const row={operation_date:'2026-09-10',shift_code:'A',head_grade:1.2,plant_validation_status:'valid',metallurgy_state:'assayed'};
 const r=latestGrade([row,{...row,shift_code:'B',head_grade:1.4},{...row,operation_date:'2026-09-11',head_grade:1.7,metallurgy_state:'partial'}],now);
 assert.equal(r.date,'2026-09-11');assert.equal(r.shifts.length,1);assert.equal(r.shifts[0].balanceIncomplete,true);assert.equal(r.previousComplete.date,'2026-09-10');assert.deepEqual(r.previousComplete.shifts.map(x=>x.headGradePct),[1.2,1.4]);
});
