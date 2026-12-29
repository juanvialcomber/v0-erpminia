import {createHash} from 'node:crypto';
import {chooseDaytimeBlock} from './motil-daytime-recovery.mjs';
import {checkAuditOnlyQuality,AUDIT_ONLY_POLICY} from './motil-nightly-audit-only-quality.mjs';
import {validateManifest,auditNight,MANUAL_OWNER,AUDIT_MAX_AGE_MS,SIX_SLOT_POLICY} from './motil-nightly-value-plan.mjs';

const SHA=/^[a-f0-9]{40}$/;
const marker=(body,key)=>String(body??'').split(/\r?\n/).filter(line=>line.startsWith(key+'=')).map(line=>line.slice(key.length+1));
const stop=reason=>({status:'no_action',reason});

export const CONTINUOUS_POLICY='continuous-v1';
const normalHours=policy=>policy===SIX_SLOT_POLICY?['23','23-45','00','00-45','01','01-45']:['23','00','01'];
export function chileSlot(now,{includeRecovery=false,capacityPolicy}={}){
  if(!(now instanceof Date)||!Number.isFinite(now.getTime())||
    (capacityPolicy!==undefined&&capacityPolicy!==SIX_SLOT_POLICY))return null;
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(p=>[p.type,p.value]));
  const hour=Number(parts.hour), minute=Number(parts.minute), wall=hour*60+minute;
  const elapsed=(wall-1395+1440)%1440;
  const recovery=includeRecovery===true&&wall>=180&&wall<240;
  if(elapsed>=180&&!recovery)return null;
  const interval=capacityPolicy===SIX_SLOT_POLICY?30:60;
  const index=Math.floor(elapsed/interval);
  const label=recovery?'03':normalHours(capacityPolicy)[index];
  let night=parts.year+'-'+parts.month+'-'+parts.day;
  if(hour<4){
    const d=new Date(night+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-1);night=d.toISOString().slice(0,10);
  }
  const duration=recovery?240-wall:interval-elapsed%interval;
  return {night,slot:night+'-'+label,...(recovery?{recovery:true}:{}),
    deadlineAt:new Date(now.getTime()+duration*60000-now.getUTCSeconds()*1000-now.getUTCMilliseconds()).toISOString()};
}

// Only the caller's already-verified owner decision can enable this bounded
// recovery lane. The pure gate cannot authenticate that decision or reserve a
// remote ref. Do not synthesize this object from a candidate or a QA result.
function receiptValid(slot,plan,audit,now){
  const report=Date.parse(audit?.reportGeneratedAt),generated=Date.parse(plan?.generatedAt),created=Date.parse(audit?.createdAt);
  const n=now.getTime();
  return Number.isFinite(created)&&Number.isFinite(report)&&Number.isFinite(generated)&&
    created<=report&&report<=generated&&generated<=n&&n-report<AUDIT_MAX_AGE_MS&&
    [created,report,generated,n].every(t=>auditNight(t)===slot.night);
}

function recoveryValid(auth,slot,plan,audit,now,currentMain){
  const expires=Date.parse(auth?.expiresAt);
  return auth?.ownerApproved===true&&auth.night===slot.night&&auth.runId===plan.runId&&auth.baseSha===currentMain&&
    auth.manifestDigest===plan.manifestDigest&&Number.isFinite(expires)&&now.getTime()<expires&&
    auditNight(expires-1)===slot.night&&receiptValid(slot,plan,audit,now);
}

// Inert candidate: callers must independently verify the owner's exact
// authority AND the persisted coordinator checkpoint. Neither flag is a
// receipt, and no production scheduler currently supplies this policy.
function continuousSlot(auth,slot,plan,audit,now,currentMain,currentPR){
  if(!slot||slot.recovery||plan?.capacityPolicy!==SIX_SLOT_POLICY||
    auth?.policy!==CONTINUOUS_POLICY||auth.checkpointVerified!==true||
    !recoveryValid(auth,slot,plan,audit,now,currentMain))return null;
  if(!Array.isArray(plan.tasks))return null;
  const cursor=auth.cursor, expectedHead=currentPR?.head?.sha??currentMain;
  if(!Number.isSafeInteger(cursor)||cursor<0||cursor>=plan.tasks?.length||cursor>=6||
    auth.expectedHead!==expectedHead||auth.taskId!==plan.tasks[cursor]?.id||
    (currentPR?auth.prNumber!==currentPR.number||cursor===0:auth.prNumber!==null||cursor!==0))return null;
  const label=slot.slot.slice(slot.night.length+1),position=normalHours(SIX_SLOT_POLICY).indexOf(label);
  if(position<0)return null;
  const deadline=Date.parse(slot.deadlineAt)+(5-position)*30*60000;
  // Never extend beyond the final natural window, including a DST anomaly.
  const final=chileSlot(new Date(deadline-1),{capacityPolicy:SIX_SLOT_POLICY});
  if(final?.night!==slot.night||final.slot!==slot.night+'-01-45')return null;
  return {night:slot.night,slot:slot.night+'-step-'+(cursor+1),deadlineAt:new Date(Math.min(deadline,Date.parse(auth.expiresAt))).toISOString()};
}

// REST inventory is the complete current-night history for this main workflow.
// Use real creation times (not workflow cron guesses). "candidate" is true
// only for independently verified green first-attempt report + plan artifacts;
// false is a proven terminal noncandidate, null an unresolved run. A pending
// earlier run cannot be silently discarded. Competing candidates choose one
// by creation time, then run ID. A claimed PR locks that exact run forever.
function auditLane({audit,plan,slot,currentPR,auditRuns,auditInventoryComplete,now}){
  if(auditInventoryComplete!==true||!Array.isArray(auditRuns)||auditRuns.length===0)return 'audit_inventory_incomplete';
  const ids=new Set();
  for(const r of auditRuns){
    const t=Date.parse(r?.createdAt);
    if(!r||typeof r.id!=='string'||!/^[1-9]\d*$/.test(r.id)||ids.has(r.id)||!['schedule','workflow_dispatch'].includes(r.event)||
      !SHA.test(r.sha)||!Number.isSafeInteger(r.attempt)||r.attempt<1||!Number.isFinite(t)||t>now.getTime()||
      auditNight(t)!==slot.night||![true,false,null].includes(r.candidate)||
      (r.candidate===true&&(r.attempt!==1||r.conclusion!=='success'||r.status!=='completed'))||
      (r.candidate===false&&r.status!=='completed'))return 'audit_inventory_invalid';
    ids.add(r.id);
  }
  const matching=auditRuns.filter(r=>r.id===plan.runId);
  if(matching.length!==1)return 'audit_inventory_invalid';
  const selected=matching[0];
  if(selected.event!==audit.event||selected.sha!==audit.sha||selected.attempt!==audit.attempt||
    selected.createdAt!==audit.createdAt||selected.candidate!==true)return 'audit_inventory_invalid';
  if(currentPR){
    // An existing verified reservation is the only authority after claiming.
    // Do not switch a manual draft to a newly arrived scheduled run (or vice versa).
    if(marker(currentPR.body,'MOTIL_VALUE_RUN').join()!==plan.runId)return 'draft_changed';
    return null;
  }
  const relevant=auditRuns.filter(r=>r.sha===audit.sha&&r.attempt===1&&r.candidate!==false);
  relevant.sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt)||
    (BigInt(a.id)<BigInt(b.id)?-1:BigInt(a.id)>BigInt(b.id)?1:0));
  if(relevant.length===0||relevant[0].candidate!==true)return 'earlier_audit_unresolved';
  return relevant[0].id===plan.runId?null:'different_audit_selected';
}

function manualReceiptValid(auth,slot,plan,audit,now,currentMain){
  return plan.manualRecovery?.night===slot.night&&plan.manualRecovery?.actor===MANUAL_OWNER&&
    audit.actor===MANUAL_OWNER&&audit.triggeringActor===MANUAL_OWNER&&
    audit.manualRecoveryNight===slot.night&&
    recoveryValid(auth,slot,plan,audit,now,currentMain);
}

// Inputs are independently verified REST metadata and exact local manifest bytes.
// This pure function is a second fail-closed gate: no GitHub mutations or network.
export function chooseHourlyBlock({rawManifest,plan,now,currentMain,audit,open,history,branches,currentPR,commits=[],ci,recoveryAuthorization,manualAuthorization,capacityAuthorization,continuousAuthorization,auditOnlyAuthorization,auditRuns,auditInventoryComplete,daytimeAuthorization}){
  if(daytimeAuthorization!==undefined){
    if([recoveryAuthorization,manualAuthorization,capacityAuthorization,continuousAuthorization,auditOnlyAuthorization].some(x=>x!==undefined))return stop('daytime_mixed_authorization');
    return chooseDaytimeBlock({rawManifest,plan,now,currentMain,audit,open,history,branches,currentPR,commits,ci,auditRuns,auditInventoryComplete,daytimeAuthorization});
  }
  if(plan?.daytime!==undefined)return stop('daytime_legacy_consumer_denied');
  const manifest=JSON.parse(rawManifest);
  const tasks=validateManifest(manifest);
  let slot=chileSlot(now,{includeRecovery:recoveryAuthorization?.ownerApproved===true,capacityPolicy:manifest.capacityPolicy});
  const continuous=continuousAuthorization!==undefined;
  const auditOnly=auditOnlyAuthorization!==undefined;
  const signed=auditOnly?checkAuditOnlyQuality({...auditOnlyAuthorization,rawManifest,now,currentMain,run:{id:audit?.id,sha:audit?.sha,event:audit?.event,attempt:audit?.attempt,workflow:audit?.workflow,workflowId:audit?.workflowId,actorId:audit?.actorId,triggeringActorId:audit?.triggeringActorId,nonce:audit?.nonce,status:audit?.status,conclusion:audit?.conclusion,createdAt:audit?.createdAt}}):null;
  if(auditOnly&&(!signed||!continuous||auditOnlyAuthorization.planVerified!==true||auditOnlyAuthorization.ledgerVerified!==true||signed.quality.maxBlocks>manifest.maxBlocksPerNight||
   plan?.auditOnly?.protocol!==AUDIT_ONLY_POLICY||plan.auditOnly.qualityDigest!==signed.qualityDigest||plan.auditOnly.queueDigest!==signed.quality.queueDigest||plan.maxBlocks!==signed.quality.maxBlocks||
   JSON.stringify(plan.tasks?.map(t=>t.id))!==JSON.stringify(signed.quality.taskIds)||plan.manualRecovery!==undefined))return stop('audit_only_policy_or_plan_invalid');
  if(!auditOnly&&plan?.auditOnly!==undefined)return stop('audit_only_legacy_consumer_denied');
  if(continuous){
    slot=continuousSlot(continuousAuthorization,slot,plan,audit,now,currentMain,currentPR);
    if(!slot)return stop('continuous_authorization_or_checkpoint_invalid');
  }
  if(!slot||plan?.status!=='candidate'||plan.schemaVersion!==1||plan.repository!==manifest.repository||
     plan.night!==slot.night||plan.capacityPolicy!==manifest.capacityPolicy||plan.maxBlocks!==(auditOnly?signed.quality.maxBlocks:manifest.maxBlocksPerNight)||!SHA.test(plan.commit)||plan.commit!==currentMain||
     plan.manifestDigest!==createHash('sha256').update(rawManifest).digest('hex')||
     audit?.sha!==currentMain||audit.id!==plan.runId||audit.attempt!==1||!['schedule','workflow_dispatch'].includes(audit.event)||audit.night!==slot.night||
     audit.conclusion!=='success'||audit.reportUploaded!==true||(!auditOnly&&audit.planUploaded!==true)||audit.allTenChecksPassed!==true||plan.runAttempt!==1)
    return stop('baseline_or_receipt_invalid');
  const manual=audit.event==='workflow_dispatch'&&!auditOnly;
  if(manual){
    if(!manualReceiptValid(manualAuthorization,slot,plan,audit,now,currentMain))return stop('manual_authorization_or_receipt_invalid');
  }else if(plan.manualRecovery!==undefined)return stop('baseline_or_receipt_invalid');
  if(!manual&&!slot.recovery&&!receiptValid(slot,plan,audit,now))return stop('baseline_or_receipt_invalid');
  if(slot.recovery&&!recoveryValid(recoveryAuthorization,slot,plan,audit,now,currentMain))return stop('recovery_authorization_or_receipt_invalid');
  // The new capacity is inert without the explicit owner decision bound to
  // the verified night, base, run and digest; cannot reuse expired permissions.
  const compact=manifest.capacityPolicy===SIX_SLOT_POLICY;
  if(compact&&(!auditOnly||signed.quality.maxBlocks===6)&&!recoveryValid(capacityAuthorization,slot,plan,audit,now,currentMain))return stop('capacity_authorization_invalid');
  const lane=auditLane({audit,plan,slot,currentPR,auditRuns,auditInventoryComplete,now});
  if(lane)return stop(lane);
  if(!Array.isArray(plan.tasks)||plan.tasks.length===0||plan.tasks.length>(auditOnly?signed.quality.maxBlocks:manifest.maxBlocksPerNight))return stop('plan_invalid');
  const ids=new Set(),paths=new Set();let priority=0;
  if(plan.tasks.some(t=>(manifest.daytimeCompleted??[]).some(c=>c.taskId===t.id)))return stop('task_already_retired');
  for(const t of plan.tasks){
    const listed=tasks.find(x=>x.id===t.id);
    if(!listed||JSON.stringify(listed)!==JSON.stringify(t)||ids.has(t.id)||t.priority<=priority||t.paths.some(p=>paths.has(p)))return stop('plan_invalid');
    ids.add(t.id);priority=t.priority;t.paths.forEach(p=>paths.add(p));
  }
  if(plan.branch!=='codex/motil-value-'+plan.tasks[0].id)return stop('plan_invalid');
  if(!Array.isArray(open)||open.length>=100)return stop('open_inventory_invalid');
  if(auditOnly&&open.length!==(currentPR?1:0))return stop('review_pending');
  const allowed=p=>p.number===311&&p.draft===true&&p.head?.sha===manifest.protectedDraft.head&&p.base?.ref==='main';
  const candidates=open.filter(p=>!allowed(p));
  if(candidates.some(p=>!currentPR||p.number!==currentPR.number)||candidates.length>1||
    (currentPR&&candidates.length!==1))return stop('review_pending');
  const old=new Set();
  for(const t of tasks){
    const list=history?.[t.id];
    if(!Array.isArray(list)||list.length>=100)return stop('history_invalid');
    for(const pr of list.filter(p=>p.number!==currentPR?.number)){
      if(!pr.created_at||!Number.isFinite(Date.parse(pr.created_at)))return stop('history_invalid');
      if(marker(pr.body,'MOTIL_VALUE_NIGHT').includes(slot.night)||auditNight(pr.created_at)===slot.night)return stop('night_already_closed');
      old.add(t.id);
      for(const id of marker(pr.body,'MOTIL_VALUE_TASK'))old.add(id);
    }
    if(branches?.[t.id]!==true&&branches?.[t.id]!==false)return stop('branch_inventory_invalid');
    if(branches[t.id]&&!list.length&&(!currentPR||plan.branch!=='codex/motil-value-'+t.id))return stop('orphan_branch');
  }
  // Revalidate before every external effect, using the earliest of the slot,
  // receipt freshness and exact written approval(s); never extend an approval.
  const deadline=Math.min(Date.parse(slot.deadlineAt),
    Date.parse(audit.reportGeneratedAt)+AUDIT_MAX_AGE_MS,
    slot.recovery?Date.parse(recoveryAuthorization.expiresAt):Infinity,
    manual?Date.parse(manualAuthorization.expiresAt):Infinity,
    (compact&&(!auditOnly||signed.quality.maxBlocks===6))?Date.parse(capacityAuthorization.expiresAt):Infinity,
    auditOnly?signed.quality.expiresAt:Infinity);
  if(deadline<=now.getTime())return stop('baseline_or_receipt_invalid');
  const recoveryEvidence={deadlineAt:new Date(deadline).toISOString(),
    ...(slot.recovery?{recovery:true}:{}),
    ...(compact?{capacityPolicy:SIX_SLOT_POLICY}:{}),
    ...(continuous?{continuousPolicy:CONTINUOUS_POLICY}:{}),
    ...(auditOnly?{auditOnlyPolicy:AUDIT_ONLY_POLICY,auditOnlyQualityDigest:signed.qualityDigest}:{}),
    ...(manual?{manualRecovery:true,runId:plan.runId}:{})};
  if(!currentPR){
    if(candidates.length||branches[plan.tasks[0].id]||plan.tasks.some(t=>old.has(t.id)))return stop('history_or_branch_changed');
    return {status:'execute',kind:'create',...recoveryEvidence,slot:slot.slot,branch:plan.branch,parentSha:currentMain,task:plan.tasks[0]};
  }
  if(currentPR.state!=='open'||currentPR.draft!==true||currentPR.base?.ref!=='main'||currentPR.head?.ref!==plan.branch||
      !SHA.test(currentPR.head?.sha)||!branches[plan.tasks[0].id]||
      marker(currentPR.body,'MOTIL_VALUE_RUN').join()!==plan.runId||
      marker(currentPR.body,'MOTIL_VALUE_NIGHT').join()!==slot.night||
      marker(currentPR.body,'MOTIL_VALUE_BASE').join()!==currentMain||
      marker(currentPR.body,'MOTIL_VALUE_CAPACITY').join()!==(compact?SIX_SLOT_POLICY:'')||
      marker(currentPR.body,'MOTIL_VALUE_CONTINUOUS').join()!==(continuous?CONTINUOUS_POLICY:'')||
      marker(currentPR.body,'MOTIL_VALUE_AUDIT_ONLY').join()!==(auditOnly?signed.qualityDigest:''))return stop('draft_changed');
  const done=marker(currentPR.body,'MOTIL_VALUE_TASK'),slots=marker(currentPR.body,'MOTIL_VALUE_SLOT');
  const order=continuous?plan.tasks.map((_,i)=>slot.night+'-step-'+(i+1)):[...normalHours(manifest.capacityPolicy),'03'].map(h=>slot.night+'-'+h);
  if(continuous&&(done.length!==continuousAuthorization.cursor||slots.some((s,i)=>s!==order[i])))return stop('continuous_checkpoint_mismatch');
  if(done.length===0||done.length>plan.tasks.length||done.some((id,i)=>id!==plan.tasks[i].id)||
      slots.length!==done.length||new Set(slots).size!==slots.length||slots.some(s=>!order.includes(s)))return stop('reservation_invalid');
  if(slots.includes(slot.slot))return stop('slot_used');
  if(slots.some((s,i)=>i>0&&order.indexOf(s)<=order.indexOf(slots[i-1]))||order.indexOf(slots.at(-1))>=order.indexOf(slot.slot))return stop('slot_order_invalid');
  // Every reserved task must have committed exactly its own allowed files,
  // in order, contiguous with main. Corrections may share the same task ID.
  let parent=currentMain,index=0,seen=new Set();
  for(const c of commits){
    if(c.parentSha!==parent||!SHA.test(c.sha)||!Array.isArray(c.files)||c.files.length===0)return stop('commit_chain_invalid');
    if(c.taskId!==done[index]&&c.taskId===done[index+1])index++;
    if(c.taskId!==done[index]||!c.files.every(f=>plan.tasks[index].paths.includes(f)))return stop('commit_scope_invalid');
    seen.add(c.taskId);parent=c.sha;
  }
  if(parent!==currentPR.head.sha||seen.size!==done.length||done.some(id=>!seen.has(id)))return stop('reservation_not_committed');
  if(ci?.sha!==parent||ci.event!=='pull_request'||ci.conclusion!=='success'||ci.allReleaseChecksPassed!==true)return stop('prior_ci_not_green');
  if(done.length===plan.tasks.length)return stop('plan_complete');
  const next=plan.tasks[done.length];
  if(old.has(next.id))return stop('task_already_retired');
  if(branches[next.id])return stop('unexpected_task_branch');
  return {status:'execute',kind:'append',...recoveryEvidence,slot:slot.slot,branch:plan.branch,parentSha:parent,task:next};
}

// Bridge from the existing Monitor checkpoint to officialNext. The caller
// must read the authoritative persisted checkpoint and verify the owner
// authorization, GitHub inventories and artifact digests before calling.
// No transport, reservation, scheduler, merge or permissive fallback here.
export function continuousOfficialNext({source,checkpoint,checkpointVerified,ownerAuthorization}){
  const p=checkpoint?.plan, i=checkpoint?.cursor, task=p?.tasks?.[i];
  const samePlan=checkpointVerified===true&&checkpoint?.terminal===false&&p?.repo==='motil'&&
    p?.sha===source?.currentMain&&p?.night===source?.plan?.night&&p?.runId===source?.plan?.runId&&
    [p.opensAt,p.deadline,p.expiresAt].every(Number.isSafeInteger)&&source?.now instanceof Date&&
    source.now.getTime()>=p.opensAt&&source.now.getTime()<Math.min(p.deadline,p.expiresAt)&&
    p?.planDigest==='sha256:'+source?.plan?.manifestDigest&&
    Array.isArray(p.tasks)&&Array.isArray(source?.plan?.tasks)&&
    p.tasks.length===source.plan.tasks.length&&p.tasks.every((t,j)=>t.id===source.plan.tasks[j]?.id)&&
    Number.isInteger(i)&&i>=0&&!!task&&
    (checkpoint.active==null||checkpoint.active.taskId===task.id)&&
    (checkpoint.prNumber===null?source.currentPR==null:String(source.currentPR?.number)===checkpoint.prNumber);
  if(!samePlan)return {status:'no_action',reason:'continuous_checkpoint_unverified'};
  if(source?.plan?.auditOnly){
    const q=source.auditOnlyAuthorization?.quality;
    if(!q||p.queueDigest!==q.queueDigest||p.queueDigest!==source.plan.auditOnly.queueDigest||
       p.auditDigest!==q.auditDigest||p.authorityDigest!==q.authorityDigest||
       p.maxBlocks!==q.maxBlocks||p.expiresAt>q.expiresAt)return stop('audit_only_checkpoint_digest_mismatch');
  }
  const authorization={...ownerAuthorization,checkpointVerified:true,cursor:i,taskId:task.id,
    expectedHead:checkpoint.headSha,prNumber:source.currentPR?.number??null};
  const selected=chooseHourlyBlock({...source,continuousAuthorization:authorization});
  if(selected.status!=='execute')return selected;
  return {status:'execute',officialNext:{verified:true,action:selected.kind,taskId:selected.task.id,
    expectedHead:selected.parentSha,planDigest:p.planDigest,night:p.night,sha:p.sha,
    prNumber:checkpoint.prNumber},deadlineAt:new Date(Math.min(Date.parse(selected.deadlineAt),p.deadline,p.expiresAt)).toISOString(),slot:selected.slot,branch:selected.branch,continuousPolicy:selected.continuousPolicy,...(selected.auditOnlyPolicy?{auditOnlyPolicy:selected.auditOnlyPolicy,auditOnlyQualityDigest:selected.auditOnlyQualityDigest}:{})};
}
