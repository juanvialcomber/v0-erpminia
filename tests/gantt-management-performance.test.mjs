import {formatGanttEvidence,readGanttEvidence} from '../lib/gerencia/gantt-document-evidence.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {buildManagementPerformance,weekStart,weeklyPerformanceCsv} from '../lib/gerencia/gantt-management-performance.mjs';

const stamp=day=>day+'T15:00:00Z';
const task=(id,code,due,status='open',priority='medium')=>({id,title:id,source_reference:'gantt-review:'+code+':2026-12-01',due_date:due,status,priority,created_at:stamp('2026-12-01'),assignee_profile_id:'owner',assignee:'Responsable QA'});
const e=(id,commitment_id,day,status,previous_status)=>({id,commitment_id,created_at:stamp(day),status,previous_status,actor_profile_id:'owner',resolution_note:status==='done'?'Resultado informado':null});
const tasks=[task('a','ot-overdue','2026-12-08','done'),task('b','materials-purchase','2026-12-09'),task('c','credentials-expired','2026-12-16','blocked','high'),task('d','training-overdue','2026-12-17'),task('e','contract-file','2026-12-15','done'),task('f','contract-review','2026-12-14','done')];
const events=[e(1,'a','2026-12-01','open',null),e(2,'b','2026-12-01','open',null),e(3,'c','2026-12-01','open',null),e(4,'d','2026-12-01','open',null),e(5,'e','2026-12-01','open',null),e(6,'f','2026-12-01','open',null),e(7,'a','2026-12-08','done','open'),e(8,'a','2026-12-14','open','done'),e(9,'a','2026-12-16','done','open'),e(10,'c','2026-12-16','blocked','open'),e(11,'e','2026-12-15','done','open'),e(12,'f','2026-12-16','done','open')];
const receipts=[{closure_event_id:7,commitment_id:'a',evidence_reference:'Folio 1',review_note:'Revisión anterior',verified_at:stamp('2026-12-09')},{closure_event_id:11,commitment_id:'e',evidence_reference:'Folio 2',review_note:'Revisión independiente',verified_at:stamp('2026-12-16')}];

test('escalation ranks overdue, excludes today, and distinguishes verified and reported closures',()=>{
 const result=buildManagementPerformance(tasks,events,receipts,'2026-12-17','reviewer');
 assert.deepEqual(result.queue.map(q=>[q.id,q.days,q.level]),[['b',8,'critical'],['c',1,'management']]);
 assert.equal(result.summary.due,5);
 assert.equal(result.summary.onTime,1);
 assert.equal(result.summary.rate,20);
 assert.equal(result.summary.completed,3);
 assert.equal(result.summary.verified,1);
 assert.equal(result.closures.find(c=>c.id==='a').receipt,null);
 assert.equal(result.closures.find(c=>c.id==='a').canVerify,true);
 assert.equal(result.closures.find(c=>c.id==='e').canVerify,false);
});
test('historical weekly cohorts reconstruct prior status, not current status, at Chile cutoff',()=>{
 const result=buildManagementPerformance(tasks,events,receipts,'2026-12-17','reviewer');
 assert.equal(weekStart('2026-12-17'),'2026-12-14');
 assert.equal(result.weeks[1].summary.rate,50);
 assert.equal(result.weeks[1].summary.verified,1);
 assert.equal(result.weeks[0].summary.due,3);
 assert.equal(result.weeks[0].summary.rate,33);
 assert.equal(result.weeks[0].modules.find(m=>m.key==='hse').rate,null);
 assert.equal(buildManagementPerformance(tasks,events,receipts,'2026-12-17','owner').closures.every(c=>!c.canVerify),true);
});
test('missing ledger, mismatched status, and duplicate events fail closed',()=>{
 for(const history of [events.filter(e=>e.commitment_id!=='a'),events.filter(e=>e.id!==9),[...events,events[0]]])
  assert.throws(()=>buildManagementPerformance(tasks,history,receipts,'2026-12-17','reviewer'));
});
test('verification migration pending is explicitly unavailable and weekly export uses N/D',()=>{
 const result=buildManagementPerformance(tasks,events,receipts,'2026-12-17','reviewer',false);
 assert.equal(result.verificationAvailable,false);
 assert.equal(result.closures.every(c=>!c.receipt&&!c.canVerify),true);
 const csv=weeklyPerformanceCsv(result.weeks[0],false);
 assert.match(csv,/"Legal";"2";"2";"1";"N\/D";"0";"0";"50"/);
 assert.ok(csv.startsWith('\uFEFF'));
});
test('real local SQL verifies only the exact current closure, independent active admin, and immutable receipt',async()=>{
 const db=new PGlite();
 const read=name=>readFileSync(new URL('../supabase/migrations/'+name,import.meta.url),'utf8');
 const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
 const [org,otherOrg,owner,reviewer,foreign,taskId]=[1,2,3,4,5,6].map(uid);
 try{
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create table public.organizations(id uuid primary key); create table public.profiles(id uuid primary key, organization_id uuid, status text, role text); grant select on public.profiles to service_role;");
  await db.exec(read('20261122150000_motil_operational_commitments.sql'));
  await db.exec(read('20261122170000_motil_commitment_audit_immutability.sql'));
  await db.exec(read('20261217143000_motil_gantt_closure_verifications.sql'));
  await db.query('insert into organizations values($1),($2)',[org,otherOrg]);
  await db.query("insert into profiles values($1,$2,'active','admin'),($3,$2,'active','admin'),($4,$5,'active','admin')",[owner,org,reviewer,foreign,otherOrg]);
  await db.query("insert into motil_operational_commitments(id,organization_id,assignee_profile_id,created_by_profile_id,title,domain,source_reference) values($1,$2,$3,$3,'Gantt QA','coordination','gantt-review:ot-overdue:2026-12-17')",[taskId,org,owner]);
  const close=()=>db.query("update motil_operational_commitments set status='done',resolution_note='Resultado documentado',updated_by_profile_id=$2 where id=$1",[taskId,owner]);
  await close();
  const current=async()=>String((await db.query('select id from motil_operational_commitment_events where commitment_id=$1 order by id desc limit 1',[taskId])).rows[0].id);
  const first=await current();
  const verify=(event,user=reviewer,organization=org,evidence='Folio QA')=>db.query('select public.motil_verify_gantt_closure($1,$2,$3,$4,$5,$6)',[organization,taskId,event,user,evidence,'Resultado verificado por revisión']);
  await db.exec('set role service_role');
  await assert.rejects(verify(first,owner),e=>e.code==='P0001');
  await assert.rejects(verify(first,foreign),e=>e.code==='42501');
  await assert.rejects(verify(first,foreign,otherOrg),e=>e.code==='P0001');
  await verify(first);
  await assert.rejects(verify(first),e=>e.code==='23505');
  await assert.rejects(db.exec('delete from motil_gantt_closure_verifications'),e=>e.code==='42501');
  await db.query("update motil_operational_commitments set status='open',resolution_note=null where id=$1",[taskId]);
  await assert.rejects(verify(first),e=>e.code==='P0001');
  await close();
  await assert.rejects(verify(first),e=>e.code==='P0001');
  const recent=await current();
  const document={id:uid(7),version:'2'};
  await verify(recent,reviewer,org,formatGanttEvidence('Pág. 3',document));
  const persisted=await db.query('select evidence_reference from motil_gantt_closure_verifications where closure_event_id=$1',[recent]);
  assert.deepEqual(readGanttEvidence(persisted.rows[0].evidence_reference),{kind:'storage-checked',reference:'Pág. 3',document});
  assert.equal(Number((await db.query('select count(*) from motil_gantt_closure_verifications')).rows[0].count),2);
  await db.exec('reset role; set role authenticated');
  await assert.rejects(db.exec('select * from motil_gantt_closure_verifications'),e=>e.code==='42501');
  await assert.rejects(verify(first),e=>e.code==='42501');
 }finally{await db.close();}
});
