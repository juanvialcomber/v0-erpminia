import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {isGanttCreationEvidenceColumnMissing,makeGanttCreationEvidence,readGanttCreationEvidence} from '../lib/gerencia/gantt-creation-evidence.mjs';

const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const at='2026-12-17T16:00:00.000Z';
const ref='gantt-review:ot-overdue:2026-12-17';
const refs=(n)=>Array.from({length:n},(_,i)=>({id:uid(100+i)}));

test('creation evidence has an exact total and a bounded, identifier-only receipt',()=>{
 const rows=refs(50).map(row=>({...row,title:'discard',private_note:'discard'}));
 const capture=makeGanttCreationEvidence(ref,at,64,rows);
 assert.equal(capture.total,64);
 assert.equal(capture.ids.length,50);
 assert.equal(JSON.stringify(capture).includes('discard'),false);
 assert.deepEqual(readGanttCreationEvidence(ref,capture),capture);
 assert.equal(readGanttCreationEvidence('gantt-review:ot-overdue:2026-12-18',capture),null);
 assert.equal(readGanttCreationEvidence(ref,null),null);
 for(const [total,items] of [[0,[]],[2,refs(1)],[1,refs(2)],[2,[rows[0],rows[0]]],[1,[{id:'bad'}]],[50,null]])
   assert.equal(makeGanttCreationEvidence(ref,at,total,items),null);
});

test('rolling migration compatibility recognizes only the named missing field',()=>{
 assert.equal(isGanttCreationEvidenceColumnMissing({code:'42703',message:'column motil_operational_commitments.gantt_creation_evidence does not exist'}),true);
 assert.equal(isGanttCreationEvidenceColumnMissing({code:'PGRST204',message:"Could not find the 'gantt_creation_evidence' column"}),true);
 assert.equal(isGanttCreationEvidenceColumnMissing({code:'42703',message:'unknown different_column'}),false);
 assert.equal(isGanttCreationEvidenceColumnMissing({code:'42501',message:'no access to gantt_creation_evidence'}),false);
});

test('database saves evidence atomically, keeps legacy rows unchanged and permits later operational updates',async()=>{
 const db=new PGlite();
 const sql=name=>readFileSync(new URL('../supabase/migrations/'+name,import.meta.url),'utf8');
 const [org,owner,legacy,task,rejected]=[1,2,3,4,5].map(uid);
 const capture=makeGanttCreationEvidence(ref,at,64,refs(50));
 const insert=(id,reference,evidence)=>db.query(`insert into public.motil_operational_commitments
   (id,organization_id,assignee_profile_id,created_by_profile_id,title,source_reference,domain,created_at,gantt_creation_evidence)
   values($1,$2,$3,$3,'Commitment QA',$4,'coordination',$5,$6)`,[id,org,owner,reference,at,evidence]);
 try {
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create table public.organizations(id uuid primary key); create table public.profiles(id uuid primary key,organization_id uuid,status text); grant select on public.profiles to service_role;");
  await db.exec(sql('20261122150000_motil_operational_commitments.sql'));
  await db.exec(sql('20261122170000_motil_commitment_audit_immutability.sql'));
  await db.query('insert into public.organizations values($1)',[org]);
  await db.query("insert into public.profiles values($1,$2,'active')",[owner,org]);
  await db.query("insert into public.motil_operational_commitments(id,organization_id,assignee_profile_id,created_by_profile_id,title,source_reference,domain) values($1,$2,$3,$3,'Legacy commitment QA','gantt-review:ot-overdue:2026-12-17','coordination')",[legacy,org,owner]);
  await db.exec(sql('20261217162448_motil_gantt_creation_evidence.sql'));
  await db.exec('set role service_role');
  await insert(task,ref,capture);
  for(const invalid of [
    {...capture,code:'contract-file'},
    {...capture,day:'2026-12-18'},
    {...capture,ids:capture.ids.slice(1)},
    {...capture,ids:capture.ids.map(()=>uid(99))},
    {...capture,ids:capture.ids.map((id,i)=>i?'no identifier':id)},
    {...capture,privateTitle:'discard'},
  ]) await assert.rejects(insert(rejected,ref,invalid),e=>e.code==='23514');
  await assert.rejects(insert(rejected,'manual:other',capture),e=>e.code==='23514');
  await assert.rejects(db.query('update public.motil_operational_commitments set gantt_creation_evidence=null where id=$1',[task]),e=>e.code==='23514');
  await assert.rejects(db.query('update public.motil_operational_commitments set source_reference=$1 where id=$2',['gantt-review:contract-file:2026-12-17',task]),e=>e.code==='23514');
  await assert.rejects(db.query('update public.motil_operational_commitments set gantt_creation_evidence=$1 where id=$2',[capture,legacy]),e=>e.code==='23514');
  await db.query("update public.motil_operational_commitments set status='blocked',due_date='2026-12-20' where id=$1",[task]);
  const {rows}=await db.query('select id,status,gantt_creation_evidence from public.motil_operational_commitments order by id');
  assert.deepEqual(rows,[{id:legacy,status:'open',gantt_creation_evidence:null},{id:task,status:'blocked',gantt_creation_evidence:capture}]);
  await db.exec('reset role; set role authenticated');
  await assert.rejects(db.exec('select gantt_creation_evidence from public.motil_operational_commitments'),e=>e.code==='42501');
 } finally {await db.close();}
});
