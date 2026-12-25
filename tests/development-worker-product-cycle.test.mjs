import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { runProductTask } from '../lib/development-worker/product-cycle.mjs';

const path='components/production/shift-table.tsx';
const suite='tests/shift-review.test.mjs';
const date=Date.parse('2026-12-19T20:00:00Z');
const baseSha='a'.repeat(40);
const proofId='b'.repeat(64);
const matcher=(x)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const task={id:'PLA-03',objective:'Preserve the selected shift date when filtering evidence.',acceptance:['Only turns from the selected date can match.'],paths:[path,suite]};
const lease={id:'pla-worker-001',repository:'juanvialcomber/v0-erpminia',taskId:task.id,baseSha,draftOnly:true,maxMicros:91956,expiresAt:date+600000};
const actors={coder:{provider:'openai',model:'travis',maxMicros:17000},reviewer:{provider:'openai',model:'qalito',maxMicros:20000}};
const rejected={reason:'ACCEPTANCE_GAP',path,evidence:'Cause filter includes the next day after the user selected a date.',probe:{suite,caseId:'retains-selected-date'}};
const file=(content,p=path)=>({path:p,beforeBlob:'c'.repeat(40),content});
const first={files:[file("return rows.filter(row => row.cause === cause);")]};
const second={files:[file("return rows.filter(row => row.date === day && row.cause === cause);")]};

function fixture(options={}){
 const {initial=first,fixed=second,firstReview='HOLD',lastReview='PASS',proof='ASSERTION_FAILED',
  finding=rejected,publishLost=false,gateLost=false,deniedStage=null}=options;
 const claimed=new Set(),events=[],models=[];
 let roundObserve=0,pr=0,finish=0;
 const io={
  authorize:async({lease:grant})=>({active:options.revoked!==true,leaseId:grant.id,repository:grant.repository,
   baseSha:options.changedBase?'0'.repeat(40):grant.baseSha,taskId:grant.taskId,draftOnly:true,overlap:false}),
  claim:async({stage,key})=>{events.push(stage);if(claimed.has(key)||deniedStage===stage)return {claimed:false,key};claimed.add(key);return {claimed:true,key};},
  record:async({key})=>({recorded:true,key}),
  program:async({round,priorReview,lease:grant})=>{
   const value=round===0?initial:fixed;
   if(round===1)assert.equal(priorReview.probe.proofId,proofId);
   models.push('coder');
   return {value,receipt:receipt(actors.coder,grant.id,'code-'+round,7000,value)};
  },
  preflight:async({lease:grant,candidate,round,requiredProbe})=>{
   if(round===1)assert.equal(requiredProbe.proofId,proofId);
   roundObserve++;
   return {leaseId:grant.id,baseSha:candidate.baseSha,artifact:candidate.artifact,state:gateLost?'FAIL':'PASS',
    logHash:'d'.repeat(64),lint:true,typecheck:true,tests:true,build:true,sourceBlobsVerified:true,
    probe:requiredProbe?{state:'PASS',proofId:requiredProbe.proofId}:null};
  },
  review:async({candidate,gate,round,lease:grant})=>{
   assert.equal(gate.artifact,candidate.artifact);
   const decision=round===0?firstReview:lastReview;
   const value={artifact:candidate.artifact,decision,...(decision==='HOLD'?{finding}:{})};
   models.push('reviewer');
   return {value,receipt:receipt(actors.reviewer,grant.id,'review-'+round,9000,value)};
  },
  reproduce:async({lease:grant,candidate,probe})=>({leaseId:grant.id,artifact:candidate.artifact,state:proof,suite:probe.suite,caseId:probe.caseId,proofId}),
  publishDraft:async({candidate,gate,review,draft})=>{
   assert.equal(candidate.artifact,gate.artifact);
   assert.equal(candidate.artifact,review.artifact);
   assert.equal(draft,true);
   pr++;
   if(publishLost)throw Error('ambiguous write');
   return {draft:true,base:'main',artifact:candidate.artifact,url:'https://github.com/juanvialcomber/v0-erpminia/pull/600'};
  },
  finish:async()=>{finish++;return {recorded:true};},
 };
 return {run:()=>runProductTask({task,lease:{...lease,...options.lease},actors:options.actors??actors,io,now:()=>date}),
  counts:()=>({events,models,pr,finish,roundObserve})};
}
function receipt(actor,leaseId,callId,costMicros,value){
 return {leaseId,callId,provider:actor.provider,model:actor.model,costMicros,outputHash:matcher(value)};
}
test('returns the real review finding to the coder once and opens the draft only after the corrected artifact passes',async()=>{
 const f=fixture();
 const result=await f.run();
 assert.deepEqual(f.counts(),{events:['code-0','preflight-0','review-0','reproduce','code-1','preflight-1','review-1','publish-draft'],models:['coder','reviewer','coder','reviewer'],pr:1,finish:1,roundObserve:2});
 assert.equal(result.state,'DRAFT_PUBLISHED');
 assert.equal(result.repairUsed,true);
 assert.equal(result.spentMicros,32000);
});
test('first-pass success skips the repair instead of counting extra work',async()=>{
 const f=fixture({firstReview:'PASS'});
 assert.equal((await f.run()).state,'DRAFT_PUBLISHED');
 assert.deepEqual(f.counts().models,['coder','reviewer']);
});
test('a second HOLD stops; no third attempt and no draft',async()=>{
 const f=fixture({lastReview:'HOLD'});
 assert.equal((await f.run()).reason,'REPAIR_REVIEW_FAILED');
 assert.equal(f.counts().models.length,4);
 assert.equal(f.counts().pr,0);
});
test('unreproducible evidence, unsafe review reasons, budget, scope and missing ESLint never bypass the gates',async()=>{
 for(const [opts,reason] of [
  [{proof:'PASS'},'WORKER_REVIEW_CASE_UNVERIFIED'],
  [{finding:{...rejected,reason:'SECURITY_RISK'}},'REVIEW_REQUIRES_HUMAN'],
  [{lease:{maxMicros:35000}},'REPAIR_BUDGET_EXCEEDED'],
  [{fixed:{files:[file('change'),file('weaken tests',suite)]}},'WORKER_REPAIR_SCOPE_DENIED'],
  [{gateLost:true},'PREFLIGHT_FAILED'],
  [{revoked:true},'WORKER_AUTHORITY_CHANGED'],
  [{changedBase:true},'WORKER_AUTHORITY_CHANGED'],
  [{deniedStage:'code-1'},'WORKER_STAGE_ALREADY_CLAIMED'],
 ]){
  const f=fixture(opts);
  assert.equal((await f.run()).reason,reason);
  assert.equal(f.counts().pr,0);
 }
});
test('never repeats an uncertain GitHub publication',async()=>{
 const f=fixture({firstReview:'PASS',publishLost:true});
 assert.equal((await f.run()).reason,'WORKER_PUBLICATION_RECONCILE');
 assert.equal(f.counts().pr,1);
});
test('the programmer cannot be its own reviewer',async()=>{
 const f=fixture({actors:{coder:actors.coder,reviewer:actors.coder}});
 await assert.rejects(f.run(),/WORKER_INDEPENDENT_REVIEW_DENIED/);
 assert.equal(f.counts().models.length,0);
});

test('duplicate claims do not close another worker’s reservation',async()=>{
 const f=fixture({deniedStage:'code-0'});
 const result=await f.run();
 assert.equal(result.state,'RECONCILE');
 assert.equal(result.reason,'WORKER_STAGE_ALREADY_CLAIMED');
 assert.equal(f.counts().finish,0);
 assert.equal(f.counts().pr,0);
});
