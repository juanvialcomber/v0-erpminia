import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {workloadByAssignee} from '../lib/gerencia/gantt-workload.mjs';
import {buildManagementPerformance} from '../lib/gerencia/gantt-management-performance.mjs';
test('workload separates identical names, current active, blocked, today and done',()=>{
 const t=(id,status,due_date)=>({assignee_profile_id:id,assignee:'QA',status,due_date});
 assert.deepEqual(workloadByAssignee([t('a','blocked','2026-12-16'),t('a','done','2026-12-15'),t('b','open','2026-12-17')],'2026-12-17').map(r=>[r.id,r.active,r.overdue,r.blocked,r.dueToday,r.done]),[['a',1,1,1,0,1],['b',1,0,0,1,0]]);
});
test('rescheduling does not rewrite a historical week',()=>{
 const tasks=[{id:'a',title:'QA',source_reference:'gantt-review:ot-overdue:2026-12-01',due_date:'2026-12-20',status:'open',priority:'medium',created_at:'2026-12-01T15:00Z',assignee_profile_id:'a',assignee:'QA'}];
 const events=[{id:1,commitment_id:'a',created_at:'2026-12-01T15:00Z',status:'open',previous_status:null}];
 const schedule=[{id:1,commitment_id:'a',created_at:'2026-12-15T15:00Z',previous_due_date:'2026-12-09',new_due_date:'2026-12-20'}];
 const result=buildManagementPerformance(tasks,events,[],'2026-12-17','reviewer',true,schedule);
 assert.equal(result.weeks[1].summary.due,1);
 assert.equal(result.weeks[1].summary.rate,0);
 assert.equal(result.queue.length,0);
 assert.throws(()=>buildManagementPerformance(tasks,events,[],'2026-12-17','reviewer',true,[{...schedule[0],new_due_date:'2026-12-19'}]));
});
test('assignment SQL requires active admin, tenant and module access; preserves audited deadline and rejects stale edits',async()=>{
 const db=new PGlite();
 const read=name=>readFileSync(new URL('../supabase/migrations/'+name,import.meta.url),'utf8');
 const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
 const [org,otherOrg,owner,actor,foreign,taskId,member,cargo]=[1,2,3,4,5,6,7,8].map(uid);
 try{
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create table public.organizations(id uuid primary key); create table public.profiles(id uuid primary key, organization_id uuid, status text, role text,cargo_id uuid); create table public.role_matrix(cargo_id uuid,module_key text,access_level text); grant select on public.profiles,public.role_matrix to service_role;");
  await db.exec(read('20261122150000_motil_operational_commitments.sql'));
  await db.exec(read('20261122170000_motil_commitment_audit_immutability.sql'));
  await db.exec(read('20261217150500_motil_gantt_assignment_history.sql'));
  await db.query('insert into organizations values($1),($2)',[org,otherOrg]);
  await db.query("insert into profiles values($1,$2,'active','admin',null),($3,$2,'active','admin',null),($4,$5,'active','admin',null),($6,$2,'active','employee',$7)",[owner,org,actor,foreign,otherOrg,member,cargo]);
  await db.query("insert into motil_operational_commitments(id,organization_id,assignee_profile_id,created_by_profile_id,title,domain,source_reference,due_date) values($1,$2,$3,$3,'Gantt QA','coordination','gantt-review:ot-overdue:2026-12-17',(now() at time zone 'America/Santiago')::date)",[taskId,org,owner]);
  const before=(await db.query("select updated_at::text,due_date::text,((now() at time zone 'America/Santiago')::date+1)::text as next from motil_operational_commitments")).rows[0];
  const change=(assignee=member,user=actor,expected=before.updated_at)=>db.query("select public.motil_change_gantt_assignment($1,$2,$3,$4,$5,$6,$7)",[org,taskId,user,assignee,before.next,'Revisión documentada del plazo',expected]);
  await db.exec('set role service_role');
  await assert.rejects(change(foreign),e=>e.code==='42501');
  await assert.rejects(change(member),e=>e.code==='42501');
  await assert.rejects(change(owner,member),e=>e.code==='42501');
  await db.exec('reset role');
  await db.query("insert into role_matrix values($1,'mant_gerencial','ED')",[cargo]);
  await db.exec('set role service_role');
  await change();
  const row=(await db.query('select previous_assignee,new_assignee,previous_due_date::text,new_due_date::text from motil_gantt_assignment_history')).rows[0];
  assert.deepEqual(row,{previous_assignee:owner,new_assignee:member,previous_due_date:before.due_date,new_due_date:before.next});
  await assert.rejects(change(owner),e=>e.code==='P0001');
  await assert.rejects(db.exec('delete from motil_gantt_assignment_history'),e=>e.code==='42501');
  await db.exec('reset role; set role authenticated');
  await assert.rejects(db.exec('select * from motil_gantt_assignment_history'),e=>e.code==='42501');
 }finally{await db.close();}
});
