// MOTIL owns this workflow. The scheduler may supply a lease; it cannot turn
// review into approval or change the repository, edit scope, or spend ceiling.
import { createHash } from 'node:crypto';

const fullSha=/^[a-f0-9]{40}$/;
const digest=/^[a-f0-9]{64}$/;
const component=/^components\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.(?:ts|tsx)$/;
const library=/^lib\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.(?:ts|mjs)$/;
const tests=/^tests\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.test\.mjs$/;
const testName=/^[A-Za-z0-9_.-]{1,100}$/;
const identity=/^[A-Za-z0-9:_.\/-]{1,180}$/;
const taskId=/^[A-Z][A-Z0-9-]{1,60}$/;
const correctable=new Set(['ACCEPTANCE_GAP','REGRESSION_GAP']);
const terminalReason=/^[A-Z][A-Z0-9_]{2,80}$/;
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const need=(yes,code)=>{if(!yes)throw Error(code)};
const cleanPath=path=>typeof path==='string'&&path.length<=240&&path.split('/').every(p=>p[0]!=='.')&&
 (component.test(path)||library.test(path)||tests.test(path));
const cleanTest=probe=>probe?.suite&&tests.test(probe.suite)&&testName.test(probe.caseId);
const mic=v=>Number.isSafeInteger(v)&&v>=0;
const exactKeys=(x,keys)=>x!=null&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));

// Stage adapters are trusted runtime capabilities. Claim must persist the
// stage, budget and idempotency key atomically before invoking any provider.
// A failed commit to the ledger is never retried by this coordinator.
export async function runProductTask({task,lease,actors,io,now=Date.now}){
 const usedCalls=new Set();
 let candidate=null,gate=null,review=null,spent=0,repairUsed=false,publishing=false,finishAttempted=false;
 const options=['authorize','claim','record','program','preflight','review','reproduce','publishDraft','finish'];
 need(options.every(n=>typeof io?.[n]==='function'),'WORKER_ADAPTERS_REQUIRED');
 const pathList=task?.paths;
 need(taskId.test(task?.id??'')&&Array.isArray(pathList)&&pathList.length>=1&&pathList.length<=8&&
   new Set(pathList).size===pathList.length&&pathList.every(cleanPath)&&pathList.some(p=>!tests.test(p))&&
   Array.isArray(task.acceptance)&&task.acceptance.length>=1&&task.acceptance.length<=12&&task.acceptance.every(x=>typeof x==='string'&&x.length>=8&&x.length<=400)&&
   typeof task.objective==='string'&&task.objective.length>=8&&task.objective.length<=240,'WORKER_TASK_SCOPE_DENIED');
 const scope=Object.freeze({taskId:task.id,objective:task.objective,acceptance:Object.freeze([...task.acceptance]),paths:Object.freeze([...pathList])});
 const sameActor=(a,b)=>a?.provider===b?.provider&&a?.model===b?.model;
 const actorValid=a=>identity.test(a?.provider??'')&&identity.test(a?.model??'')&&mic(a?.maxMicros)&&a.maxMicros>0;
 need(actorValid(actors?.coder)&&actorValid(actors?.reviewer)&&!sameActor(actors.coder,actors.reviewer),'WORKER_INDEPENDENT_REVIEW_DENIED');
 const coderActor=Object.freeze({...actors.coder}),reviewerActor=Object.freeze({...actors.reviewer});
 need(identity.test(lease?.id??'')&&lease?.repository==='juanvialcomber/v0-erpminia'&&lease.taskId===scope.taskId&&
   fullSha.test(lease.baseSha??'')&&mic(lease.maxMicros)&&lease.maxMicros>0&&lease.draftOnly===true&&
   Number.isSafeInteger(lease.expiresAt)&&lease.expiresAt>now(),'WORKER_LEASE_DENIED');
 const reservation=Object.freeze({...lease});
 const bound=(extra={})=>({scope,lease:reservation,...extra});
 const live=async()=>{
  need(now()<reservation.expiresAt,'WORKER_LEASE_EXPIRED');
  const a=await io.authorize(bound());
  need(a?.active===true&&a.leaseId===reservation.id&&a.repository===reservation.repository&&
    a.baseSha===reservation.baseSha&&a.taskId===scope.taskId&&a.draftOnly===true&&a.overlap===false,'WORKER_AUTHORITY_CHANGED');
 };
 const claim=async(stage,maxMicros=0)=>{
  await live();
  need(spent+maxMicros<=reservation.maxMicros,'WORKER_BUDGET_EXCEEDED');
  const key=reservation.id+':'+stage;
  const a=await io.claim(bound({stage,key,maxMicros}));
  need(a?.claimed===true&&a.key===key,'WORKER_STAGE_ALREADY_CLAIMED');
  return key;
 };
 const save=async(stage,key,evidence)=>{
  const a=await io.record(bound({stage,key,evidence}));
  need(a?.recorded===true&&a.key===key,'WORKER_RECEIPT_UNCONFIRMED');
 };
 const model=async(stage,actor,call,payload)=>{
  const key=await claim(stage,actor.maxMicros);
  const {value,receipt}=await call(bound({key,stage,...payload,maxMicros:actor.maxMicros}));
  need(receipt?.leaseId===reservation.id&&identity.test(receipt?.callId??'')&&!usedCalls.has(receipt.callId)&&sameActor(actor,receipt)&&
    mic(receipt.costMicros)&&receipt.costMicros<=actor.maxMicros&&receipt.outputHash===hash(value),'WORKER_MODEL_RECEIPT_DENIED');
  usedCalls.add(receipt.callId);spent+=receipt.costMicros;
  await save(stage,key,{receipt});
  return value;
 };
 const compile=value=>{
  need(exactKeys(value,['files'])&&Array.isArray(value.files)&&value.files.length>0&&value.files.length<=scope.paths.length,'WORKER_EDIT_DENIED');
  const seen=new Set();
  const files=value.files.map(f=>{
   need(exactKeys(f,['path','beforeBlob','content'])&&scope.paths.includes(f.path)&&!seen.has(f.path)&&fullSha.test(f.beforeBlob??'')&&
     typeof f.content==='string'&&f.content.length>0&&Buffer.byteLength(f.content)<=65536&&!f.content.includes('\0'),'WORKER_EDIT_DENIED');
   seen.add(f.path);
   return Object.freeze({...f});
  }).sort((a,b)=>a.path.localeCompare(b.path));
  need(files.some(f=>!tests.test(f.path)),'WORKER_PRODUCT_EDIT_REQUIRED');
  return Object.freeze({baseSha:reservation.baseSha,artifact:hash({baseSha:reservation.baseSha,files}),files:Object.freeze(files)});
 };
 const runGate=async(round,prior=null)=>{
  const stage='preflight-'+round,key=await claim(stage);
  const value=await io.preflight(bound({key,candidate,round,requiredProbe:prior}));
  need(value?.leaseId===reservation.id&&value.artifact===candidate.artifact&&value.baseSha===reservation.baseSha&&
    ['PASS','FAIL'].includes(value.state)&&digest.test(value.logHash??''),'WORKER_GATE_RECEIPT_DENIED');
  if(value.state==='PASS'){
   need(value.lint===true&&value.typecheck===true&&value.tests===true&&value.build===true&&value.sourceBlobsVerified===true,'WORKER_REQUIRED_GATES_MISSING');
   if(prior)need(value.probe?.state==='PASS'&&value.probe.proofId===prior.proofId,'WORKER_REVIEW_CASE_UNVERIFIED');
  }
  await save(stage,key,value);
  return value;
 };
 const runReview=async(round,prior=null)=>{
  const value=await model('review-'+round,reviewerActor,io.review,{candidate,gate,round,prior});
  need(value?.artifact===candidate.artifact&&['PASS','HOLD'].includes(value.decision),'WORKER_REVIEW_RECEIPT_DENIED');
  return value;
 };
 const stop=async(reason)=>{
  const result={state:'HOLD',reason,repairUsed,spentMicros:spent,artifact:candidate?.artifact??null};
  need(!finishAttempted,'WORKER_FINISH_UNCONFIRMED');
  finishAttempted=true;
  const saved=await io.finish(bound({result}));
  need(saved?.recorded===true,'WORKER_FINISH_UNCONFIRMED');
  return result;
 };
 try{
  candidate=compile(await model('code-0',coderActor,io.program,{round:0}));
  gate=await runGate(0);
  if(gate.state!=='PASS')return await stop('PREFLIGHT_FAILED');
  review=await runReview(0);
  if(review.decision==='HOLD'){
   const issue=review.finding;
   if(!correctable.has(issue?.reason)||!candidate.files.some(f=>f.path===issue.path)||
    typeof issue.evidence!=='string'||issue.evidence.length<12||issue.evidence.length>500||
    !cleanTest(issue.probe)||!scope.paths.includes(issue.probe.suite))return await stop('REVIEW_REQUIRES_HUMAN');
   if(spent+coderActor.maxMicros+reviewerActor.maxMicros>reservation.maxMicros)return await stop('REPAIR_BUDGET_EXCEEDED');
   const stage='reproduce',key=await claim(stage);
   const proof=await io.reproduce(bound({key,candidate,probe:{suite:issue.probe.suite,caseId:issue.probe.caseId}}));
   need(proof?.leaseId===reservation.id&&proof.artifact===candidate.artifact&&proof.state==='ASSERTION_FAILED'&&
     proof.suite===issue.probe.suite&&proof.caseId===issue.probe.caseId&&digest.test(proof.proofId??''),'WORKER_REVIEW_CASE_UNVERIFIED');
   await save(stage,key,proof);
   const prior={reason:issue.reason,path:issue.path,evidence:issue.evidence,probe:{suite:proof.suite,caseId:proof.caseId,proofId:proof.proofId}};
   const first=candidate;
   repairUsed=true;
   const edited=compile(await model('code-1',coderActor,io.program,{round:1,candidate:first,priorReview:prior}));
   need(edited.artifact!==first.artifact&&JSON.stringify(edited.files.map(f=>[f.path,f.beforeBlob]))===
     JSON.stringify(first.files.map(f=>[f.path,f.beforeBlob]))&&edited.files.some((f,i)=>!tests.test(f.path)&&f.content!==first.files[i].content)&&
     edited.files.every((f,i)=>!tests.test(f.path)||f.content===first.files[i].content),'WORKER_REPAIR_SCOPE_DENIED');
   candidate=edited;
   gate=await runGate(1,prior.probe);
   if(gate.state!=='PASS')return await stop('REPAIR_PREFLIGHT_FAILED');
   review=await runReview(1,prior);
   if(review.decision!=='PASS')return await stop('REPAIR_REVIEW_FAILED');
  }
  const key=await claim('publish-draft');
  publishing=true;
  const p=await io.publishDraft(bound({key,candidate,gate,review,draft:true}));
  const url=typeof p?.url==='string'?new URL(p.url):null;
  need(p?.draft===true&&p.base==='main'&&p.artifact===candidate.artifact&&url?.origin==='https://github.com'&&
    new RegExp('^/'+reservation.repository+'/pull/[1-9][0-9]*$').test(url.pathname)&&!url.search&&!url.hash,'WORKER_PUBLICATION_UNCONFIRMED');
  await save('publish-draft',key,{url:p.url,artifact:candidate.artifact});
  const result={state:'DRAFT_PUBLISHED',url:p.url,repairUsed,spentMicros:spent,artifact:candidate.artifact};
  finishAttempted=true;
  const saved=await io.finish(bound({result}));
  need(saved?.recorded===true,'WORKER_FINISH_UNCONFIRMED');
  return result;
 }catch(error){
  // A claim or a write may have happened. Never repeat a provider/GitHub action
  // just because its response was lost, especially after the publication claim.
  const reason=publishing?'WORKER_PUBLICATION_RECONCILE':terminalReason.test(error?.message??'')?error.message:'WORKER_EXECUTION_UNCONFIRMED';
  if(finishAttempted||reason==='WORKER_STAGE_ALREADY_CLAIMED')return {state:'RECONCILE',reason,repairUsed,spentMicros:spent,artifact:candidate?.artifact??null};
  try{return await stop(reason);}catch{return {state:'HOLD',reason:'WORKER_FINISH_UNCONFIRMED',repairUsed,spentMicros:spent,artifact:candidate?.artifact??null};}
 }
}
