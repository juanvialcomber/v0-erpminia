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
test('shows only dated valid assays, refuses duplicate shifts, and marks historical data',()=>{
 const row={operation_date:'2026-08-18',shift_code:'A',head_grade:0.74,plant_validation_status:'valid',metallurgy_state:'assayed'};
 const r=latestGrade([row,{...row,shift_code:'B',head_grade:'0.81'},{...row,shift_code:'B',head_grade:0.82},{...row,operation_date:'2026-09-11',metallurgy_state:'partial'}],now);
 assert.equal(r.date,'2026-08-18');assert.equal(r.stale,true);assert.equal(r.ambiguous,true);assert.deepEqual(r.shifts,[{shift:'A',headGradePct:.74}]);
 assert.equal(latestGrade([{...row,head_grade:null}],now).date,null);
});
test('receipts disclose backup and review state but never claim official assay',()=>{
 const messages=[{id:44,occurred_at:'2026-09-10T16:00:00Z',body:'Últimas leyes de planta y cancha',message_type:'imageMessage',secret:'omit'},
 {id:45,occurred_at:'2026-09-11T17:00:00Z',body:'Se recibe turno a concentrado final',message_type:'imageMessage'}];
 const r=latestLawReport(messages,[{message_id:44,download_status:'stored',scan_status:'review_ready',extraction_json:{private:true}}],now);
 assert.deepEqual(r,{receivedAt:'2026-09-10T16:00:00Z',backupStored:true,reviewReady:true});
 assert.equal(latestLawReport([],[],now),null);
});
