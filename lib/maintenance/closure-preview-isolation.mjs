// MB-13 candidate preview only: fail closed before any auth/session/DB lookup.
// A deployment flag is not proof of schema parity or a release credential.
import { atomicClosePreviewAllowed } from './atomic-close-api.mjs';
const candidateBranch='fix/preventive-close-semantics';
const disabled='__MOTIL_QA_DISABLED__';
const present=(v)=>typeof v==='string'&&v.trim()!==''&&v!==disabled;
const externalNames=/^(OPENAI_|ANTHROPIC_|REPLICATE_|LAUDUS_|GREENAPI_|MOTIL_GMAIL_|N3_MODEL_ROUTER_|N3URALIA_ACCOUNTING_|N3URALIA_TAX_|N3URALIA_CONTINUITY_|WEATHER_API_|VAPID_|WEB_PUSH_VAPID_|BLOB_READ_WRITE_TOKEN$|ADMIN_INIT_TOKEN$|CRON_SECRET$|SMTP_|RESEND_|SENDGRID_|TWILIO_|SLACK_|WHATSAPP_)/;
const rawDbNames=/^(PG(?:HOST|HOSTADDR|USER|PASSWORD|DATABASE|PORT|SERVICE|SERVICEFILE|PASSFILE|OPTIONS)|DATABASE_URL|DIRECT_URL|SUPABASE_DB_URL|POSTGRES_(?:HOST|USER|PASSWORD|DATABASE|PORT|URL.*|PRISMA_URL))$/;
const requiredKeys=['NEXT_PUBLIC_SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY'];
const aliasKeys=['SUPABASE_ANON_KEY','NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY','SUPABASE_PUBLISHABLE_KEY','SUPABASE_SECRET_KEY','SUPABASE_JWT_SECRET'];
const readOnly=['GET','HEAD','OPTIONS'];
const reads=(method)=>readOnly.includes(method);
const id='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const workOrderPath=new RegExp('^/api/maintenance/work-orders/'+id+'(?:/(?:close|evidence|execution|final-cost|fluids(?:/closure)?|issue-materials|materials|offline-notes|release-readiness|reserve-parts|review|standard-plan|switch|terrain|timer|waste))?$','i');
const exactRead=new Set([
 '/api/health','/api/auth/session','/api/me/access','/api/actions/inbox',
 '/api/maintenance/viewer-context','/api/maintenance/assignees','/api/maintenance/assets','/api/maintenance/my-work',
 '/api/maintenance/work-order-close-queue','/api/maintenance/work-order-flow','/api/maintenance/material-catalog','/api/maintenance/supply-intelligence',
 '/api/maintenance/runtime-readings/history','/api/warehouse/stock','/api/bodega/stock','/api/bodega/inventory',
 '/api/bodega/maintenance-supply','/api/procurement/order-receipt-evidence','/api/procurement/receipt-inbox',
 '/api/finance/intelligence',
]);
const exactWrite=new Set([
 '/api/maintenance/work-orders','/api/maintenance/work-order-runtime-evidence','/api/field/work-orders',
 '/api/maintenance/standard-job-plans','/api/maintenance/standard-job-plans/progressive',
 '/api/maintenance/preventive','/api/maintenance/preventive-hours',
 '/api/planning/maintenance','/api/procurement/receipt-inbox','/api/bodega/vales','/api/bodega/vales/qr',
 '/api/maintenance/costs/import',
]);
function keyRoleRef(value,role,expected){
 // Only classic JWT keys whose claims identify the intended branch are
 // admitted. This is a routing preflight, never token signature or auth
 // verification. Opaque key support requires a separate proven binding.
 if(typeof value!=='string')return false;
 const chunks=value.split('.');
 if(chunks.length!==3)return false;
 try{
  const p=chunks[1].replace(/-/g,'+').replace(/_/g,'/');
  const claims=JSON.parse(atob(p+'='.repeat((4-p.length%4)%4)));
  return claims.ref===expected&&claims.role===role;
 }catch{return false;}
}
export function isMotilClosurePreview(env){
 return env.VERCEL_ENV==='preview'&&(env.VERCEL_GIT_COMMIT_REF===candidateBranch||env.MOTIL_ATOMIC_CLOSE_PREVIEW_ENABLED==='true');
}
export function qaPreviewConfiguration(env){
 if(!atomicClosePreviewAllowed(env)||env.MOTIL_QA_NO_OUTBOUND!=='true')return false;
 // MB15: these receipts must be set only after an approved private schema-only
 // restoration and integrated qualification. Syntax/equality is not attestation.
 if(env.MOTIL_QA_SCHEMA_ONLY_RESTORED!=='true'||!/^[a-f0-9]{64}$/.test(env.MOTIL_QA_SCHEMA_ONLY_SHA256||''))return false;
 if(!/^[a-f0-9]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA||'')||env.MOTIL_QA_QUALIFIED_COMMIT_SHA!==env.VERCEL_GIT_COMMIT_SHA)return false;
 const expected=env.MOTIL_ATOMIC_CLOSE_PREVIEW_PROJECT_REF;
 if(!requiredKeys.every(key=>present(env[key]))||!keyRoleRef(env.NEXT_PUBLIC_SUPABASE_ANON_KEY,'anon',expected)||!keyRoleRef(env.SUPABASE_SERVICE_ROLE_KEY,'service_role',expected))return false;
 if(typeof env.AUTH_SESSION_SECRET!=='string'||env.AUTH_SESSION_SECRET.length<32||env.AUTH_SESSION_SECRET===env.SUPABASE_SERVICE_ROLE_KEY||env.AUTH_SESSION_SECRET===disabled)return false;
 // QA uses HTTP PostgREST/Storage only. Inherited raw connection pieces,
 // duplicate credential aliases and production integration credentials are
 // not needed for the isolated closure browser matrix.
 if(Object.keys(env).some(key=>(externalNames.test(key)||rawDbNames.test(key)||aliasKeys.includes(key))&&present(env[key])))return false;
 if(env.DEMO_PUBLIC_READ==='true'||env.HSE_CANONICAL_IMPORT_ENABLED==='true')return false;
 return true;
}
function normalizedPath(path){
 if(typeof path!=='string'||!path.startsWith('/')||path.includes('\\')||/%(?:2f|5c|2e)/i.test(path)||path.includes('//')||path.includes('/../'))return null;
 const result=path.replace(/^\/(es|en)(?=\/|$)/,'')||'/';
 return result.length>1&&result.endsWith('/')?result.slice(0,-1):result;
}
export function qaPreviewRouteAllowed(path,method){
 const p=normalizedPath(path);
 if(!p)return false;
 const m=String(method).toUpperCase();
 if(!['GET','HEAD','OPTIONS','POST','PATCH','DELETE','PUT'].includes(m))return false;
 if(p==='/api/auth/login'||p==='/api/auth/logout')return m==='POST';
 if(p==='/api/procurement/workflow')return reads(m)||m==='POST';
 if(exactWrite.has(p))return reads(m)||m==='POST'||m==='PATCH';
 if(exactRead.has(p))return reads(m);
 if(new RegExp('^/api/maintenance/preventive/'+id+'/generate$','i').test(p))return m==='POST';
 if(workOrderPath.test(p))return reads(m)||m==='POST'||m==='PATCH'; // route's own actor/mutation contract still applies
 if(p.startsWith('/api/')||p.startsWith('/admin')||p.startsWith('/setup')||p.startsWith('/auth/callback'))return false;
 return reads(m)&&(p==='/'||p==='/auth/login'||p==='/dashboard'||p==='/dashboard/mantenimiento'||p.startsWith('/dashboard/mantenimiento/')||p==='/dashboard/bodega'||p==='/dashboard/bodega/recepciones'||p==='/dashboard/bodega/vales'||p==='/dashboard/compras'||p.startsWith('/dashboard/compras/')||p.startsWith('/dashboard/finanzas/centros/'));
}
export function closurePreviewDecision(env,path,method){
 if(!isMotilClosurePreview(env))return {allowed:true,isolated:false};
 if(!qaPreviewConfiguration(env))return {allowed:false,isolated:true,code:'QA_PREVIEW_CONFIG_REQUIRED'};
 if(!qaPreviewRouteAllowed(path,method))return {allowed:false,isolated:true,code:'QA_PREVIEW_ROUTE_BLOCKED'};
 return {allowed:true,isolated:true};
}

