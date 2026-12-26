import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {closurePreviewDecision,qaPreviewConfiguration,qaPreviewRouteAllowed,isMotilClosurePreview} from '../lib/maintenance/closure-preview-isolation.mjs';
const ref='abcdefghijklmnopqrst';
const key=(ref,role)=>['eyJhbGciOiJIUzI1NiJ9',Buffer.from(JSON.stringify({ref,role})).toString('base64url'),'fixture-signature'].join('.');
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'fix/preventive-close-semantics',MOTIL_ATOMIC_CLOSE_PREVIEW_ENABLED:'true',MOTIL_ATOMIC_CLOSE_PREVIEW_PROJECT_REF:ref,MOTIL_QA_NO_OUTBOUND:'true',MOTIL_QA_SCHEMA_ONLY_RESTORED:'true',MOTIL_QA_SCHEMA_ONLY_SHA256:'a'.repeat(64),VERCEL_GIT_COMMIT_SHA:'b'.repeat(40),MOTIL_QA_QUALIFIED_COMMIT_SHA:'b'.repeat(40),NEXT_PUBLIC_SUPABASE_URL:'https://'+ref+'.supabase.co',NEXT_PUBLIC_SUPABASE_ANON_KEY:key(ref,'anon'),SUPABASE_SERVICE_ROLE_KEY:key(ref,'service_role'),AUTH_SESSION_SECRET:'fixture-session-only-not-a-real-secret-1234'};
const wrong='ttlptyheuqeotadtcbaw';
const order='00000000-0000-4000-8000-000000000001';
test('candidate exact preview fails closed before flag and qualified branch binding; production and unrelated preview untouched',()=>{
 assert.equal(isMotilClosurePreview({...env,MOTIL_ATOMIC_CLOSE_PREVIEW_ENABLED:'false'}),true);
 assert.equal(closurePreviewDecision({VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'fix/preventive-close-semantics'},'/auth/login','GET').allowed,false);
 for(const e of [{...env,VERCEL_ENV:'production'},{VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'other-feature'}])assert.deepEqual(closurePreviewDecision(e,'/api/cron/weather-capture','GET'),{allowed:true,isolated:false});
 assert.equal(qaPreviewConfiguration(env),true);
});
test('candidate denies different project credentials, inherited DB fragments, fallback session secret and outbound credentials',()=>{
 for(const patch of [
 {NEXT_PUBLIC_SUPABASE_URL:'https://'+wrong+'.supabase.co'},
 {NEXT_PUBLIC_SUPABASE_ANON_KEY:key(wrong,'anon')},
 {SUPABASE_SERVICE_ROLE_KEY:key(wrong,'service_role')},
 {SUPABASE_SERVICE_ROLE_KEY:key(ref,'anon')},
 {SUPABASE_SERVICE_ROLE_KEY:'sb_secret_fixture'},
 {AUTH_SESSION_SECRET:env.SUPABASE_SERVICE_ROLE_KEY},{AUTH_SESSION_SECRET:''},
 {MOTIL_QA_NO_OUTBOUND:'false'},{SUPABASE_JWT_SECRET:'nonempty-fixture'},
 {CRON_SECRET:'nonempty-fixture'},{OPENAI_API_KEY:'nonempty-fixture'},
 {MOTIL_GMAIL_READONLY_REFRESH_TOKEN:'nonempty-fixture'},{LAUDUS_PASSWORD:'nonempty-fixture'},
 {GREENAPI_API_TOKEN_INSTANCE:'nonempty-fixture'},{N3URALIA_ACCOUNTING_SEND_TOKEN:'nonempty-fixture'},
 {POSTGRES_HOST:'db.'+wrong+'.supabase.co'},{PGHOST:'host-fixture'},
 {POSTGRES_URL:'postgres://postgres@db.'+ref+'.supabase.co/postgres'},
 {SUPABASE_SECRET_KEY:'nonempty-fixture'},{DEMO_PUBLIC_READ:'true'},{HSE_CANONICAL_IMPORT_ENABLED:'true'}
 ])assert.equal(qaPreviewConfiguration({...env,...patch}),false,JSON.stringify(Object.keys(patch)));
 assert.equal(qaPreviewConfiguration({...env,CRON_SECRET:'__MOTIL_QA_DISABLED__',OPENAI_API_KEY:'__MOTIL_QA_DISABLED__'}),true);
});
test('scope allows only reviewed QA paths; blocks cron/webhooks/auth invitations and locale bypass',()=>{
 for(const [p,m] of [['/auth/login','GET'],['/api/auth/login','POST'],['/api/maintenance/work-orders/'+order+'/close','POST'],['/en/api/maintenance/work-orders/'+order+'/evidence','POST'],['/api/planning/maintenance','PATCH'],['/api/procurement/receipt-inbox','POST'],['/dashboard/mantenimiento/ordenes-trabajo/cierre','GET']])assert.equal(closurePreviewDecision(env,p,m).allowed,true,p);
 for(const [p,m] of [['/api/cron/weather-capture','GET'],['/en/api/integrations/greenapi/webhook','POST'],['/es/api/auth/first-access','POST'],['/api/auth/register','POST'],['/api/maintenance/runtime-readings/analyze-photo','POST'],['/api/maintenance/senior-assistant','POST'],['/api/portal/subcontratistas','GET'],['/api/admin/init','POST'],['/setup','GET'],['/auth/callback','GET'],['/api/maintenance/work-orders/'+order+'/unknown','POST'],['/api/maintenance/work-orders/not-a-uuid/close','POST'],['/api/maintenance/work-orders/'+order+'%2fclose','POST'],['/api/cron/weather-capture.jpg','GET'],['/dashboard/compras','POST']])assert.equal(qaPreviewRouteAllowed(p,m),false,p);
});
test('proxy evaluates candidate gate before Supabase client or locale rewrite and catches API file-like paths',()=>{
 const src=readFileSync('proxy.ts','utf8');
 const gate=src.indexOf('closurePreviewDecision(process.env, pathname, request.method)');
 assert.ok(gate>src.indexOf('export async function proxy('));
 assert.ok(gate<src.indexOf('if (pathname === \'/es\'',gate));
 assert.ok(src.indexOf('if (!qa.allowed)',gate)<src.indexOf('proxyRequest(inner)',gate));
 assert.match(src,/matcher: \['\/api\/:path\*', '\/es\/api\/:path\*', '\/en\/api\/:path\*'/);
 assert.match(src,/qaPreviewConfiguration\(process\.env\)/);
 assert.match(src,/Cache-Control', 'no-store'/);
});

test('MB14 preview admits only reviewed preventive generation paths',()=>{
 for(const [path,method] of [['/api/maintenance/preventive','GET'],['/api/maintenance/preventive','POST'],['/api/maintenance/preventive-hours','POST'],['/api/maintenance/preventive/'+order+'/generate','POST']])assert.equal(closurePreviewDecision(env,path,method).allowed,true,path);
 for(const [path,method] of [['/api/maintenance/preventive/import','POST'],['/api/maintenance/preventive/'+order+'/generate','GET'],['/api/maintenance/preventive/not-an-id/generate','POST']])assert.equal(closurePreviewDecision(env,path,method).allowed,false,path);
});


test('MB15 exact private baseline/commit receipt and destructive legacy route exclusion',()=>{
 for(const patch of [
 {MOTIL_QA_SCHEMA_ONLY_RESTORED:'false'},{MOTIL_QA_SCHEMA_ONLY_SHA256:''},{MOTIL_QA_SCHEMA_ONLY_SHA256:'fake'},
 {MOTIL_QA_QUALIFIED_COMMIT_SHA:'c'.repeat(40)},{VERCEL_GIT_COMMIT_SHA:undefined}
 ])assert.equal(qaPreviewConfiguration({...env,...patch}),false);
 for(const [path,method] of [['/api/maintenance/preventive/import','POST'],['/api/maintenance/feedback-change-proposals/decision','POST'],['/api/mining-os/maintenance-review-queue','POST'],['/api/maintenance/tires/create-damage-wo','POST'],['/api/maintenance/work-orders/'+order,'DELETE']])assert.equal(qaPreviewRouteAllowed(path,method),false,path);
 assert.equal(qaPreviewRouteAllowed('/api/maintenance/preventive','PATCH'),true);
});
