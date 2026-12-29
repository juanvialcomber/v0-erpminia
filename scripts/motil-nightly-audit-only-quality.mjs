// Official-selector candidate for signed Monitor quality envelopes.
// No transport, no credentials, no runtime activation.
import {createHash,createPublicKey,verify} from 'node:crypto';
import {CHECKS} from './motil-nightly-report.mjs';
export const AUDIT_ONLY_POLICY='N3_MOTIL_AUDIT_ONLY_QUALITY_V1';
const REPO='juanvialcomber/v0-erpminia',WORKFLOW='.github/workflows/motil-audit-only.yml',ID='472915404';
const SHA=/^[a-f0-9]{40}$/;const DIGEST=/^sha256:[a-f0-9]{64}$/;
const h=x=>'sha256:'+createHash('sha256').update(x).digest('hex');
const serial=x=>JSON.stringify([x.protocol,x.repository,x.repositoryId,x.workflow,x.workflowId,x.night,x.sha,x.runId,x.actorId,x.nonce,x.intentDigest,x.auditDigest,x.intentReceiptDigest,x.authorityDigest,x.queueDigest,x.manifestDigest,x.maxBlocks,x.taskIds,x.reportGeneratedAt,x.issuedAt,x.expiresAt]);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function night(t){if(!Number.isFinite(t))return null;const p=Object.fromEntries(fmt.formatToParts(t).map(x=>[x.type,x.value]));const d=p.year+'-'+p.month+'-'+p.day,m=Number(p.hour)*60+Number(p.minute);return m>=1277?d:m<450?new Date(Date.parse(d+'T12:00:00Z')-86400000).toISOString().slice(0,10):null;}
// The public key is supplied ONLY from independently verified owner policy,
// never an artifact or PR. Its exact fingerprint must match that authority.
export function checkAuditOnlyQuality({quality,signature,publicKey,authority,reportBytes,report,run,rawManifest,now,currentMain}={}){
 try{
 const x=quality,t=now instanceof Date?now.getTime():NaN;
 if(authority?.sourceVerified!==true||authority.ownerApproved!==true||authority.singleControllerVerified!==true||authority.legacyScheduleDisabled!==true||authority.signedCronVerified!==true||authority.appIdentityVerified!==true||
 !x||x.protocol!==AUDIT_ONLY_POLICY||x.repository!==REPO||x.repositoryId!==1424367802||x.workflow!==WORKFLOW||x.workflowId!==ID||x.sha!==currentMain||!SHA.test(x.sha)||x.night!==night(t)||
 x.authorityDigest!==authority.authorityDigest||x.queueDigest!==authority.queueDigest||x.sha!==authority.sha||x.night!==authority.night||String(x.actorId)!==String(authority.appActorId)||authority.repo!=='motil'||authority.maxBlocks!==x.maxBlocks||!same(authority.taskIds,x.taskIds)||
 ![x.reportGeneratedAt,x.issuedAt,x.expiresAt,authority.expiresAt].every(Number.isSafeInteger)||x.reportGeneratedAt>x.issuedAt||night(x.issuedAt)!==x.night||night(x.expiresAt-1)!==x.night||x.issuedAt>t||t>=x.expiresAt||x.expiresAt>x.reportGeneratedAt+5*60*60000||x.expiresAt>authority.expiresAt||
 !Number.isSafeInteger(x.maxBlocks)||x.maxBlocks<1||x.maxBlocks>6||!Array.isArray(x.taskIds)||!x.taskIds.length||x.taskIds.length>x.maxBlocks||new Set(x.taskIds).size!==x.taskIds.length||x.taskIds.some(id=>typeof id!=='string'||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id))||
 !['intentDigest','auditDigest','intentReceiptDigest','authorityDigest','queueDigest','manifestDigest'].every(k=>DIGEST.test(x[k]||''))||
 !/^[1-9][0-9]{0,19}$/.test(x.runId||'')||!/^[1-9][0-9]{0,19}$/.test(x.actorId||'')||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x.nonce||''))return null;
 if(typeof publicKey!=='string'||!/^ed25519:[A-Za-z0-9_-]{59}$/.test(publicKey)||authority.publicKeyDigest!==h(publicKey)||!/^ed25519:[a-f0-9]{128}$/.test(signature||''))return null;
 const raw=Buffer.from(publicKey.slice(8),'base64url');if(raw.length!==44||raw.toString('base64url')!==publicKey.slice(8))return null;const key=createPublicKey({key:raw,format:'der',type:'spki'});
 if(key.asymmetricKeyType!=='ed25519'||!verify(null,Buffer.from(serial(x)),key,Buffer.from(signature.slice(8),'hex')))return null;
 if(typeof rawManifest!=='string'||h(rawManifest)!==x.manifestDigest||!Buffer.isBuffer(reportBytes)||reportBytes.length>65536||h(reportBytes)!==x.auditDigest||!same(JSON.parse(reportBytes.toString('utf8')),report))return null;
 if(run?.id!==x.runId||run.sha!==x.sha||run.event!=='workflow_dispatch'||run.attempt!==1||run.workflow!==WORKFLOW||String(run.workflowId)!==ID||String(run.actorId)!==x.actorId||String(run.triggeringActorId)!==x.actorId||run.nonce!==x.nonce||run.status!=='completed'||run.conclusion!=='success'||Date.parse(run.createdAt)>x.reportGeneratedAt||night(Date.parse(run.createdAt))!==x.night)return null;
 if(report.schemaVersion!==1||report.repository!==REPO||report.workflow!=='motil-nightly-quality.yml'||report.project!=='motil'||report.trigger!=='workflow_dispatch'||report.runId!==x.runId||report.commit!==x.sha||report.runAttempt!==1||report.outcome!=='passed'||Date.parse(report.generatedAt)!==x.reportGeneratedAt||report.counts?.passed!==CHECKS.length||report.counts?.failed!==0||report.counts?.incomplete!==0||report.firstFailure!==null||!Array.isArray(report.steps)||report.steps.length!==CHECKS.length||CHECKS.some(([id])=>report.steps.filter(s=>s?.id===id&&s?.outcome==='success').length!==1))return null;
 return {quality:x,qualityDigest:h(JSON.stringify([serial(x),signature]))};
 }catch{return null;}
}
