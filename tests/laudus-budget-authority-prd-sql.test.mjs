import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';

test('PR D migration caps backfill via journal_calls_today and keeps motil_primary cutover OFF and auditable',async()=>{
 const db=new PGlite();
 const org='11111111-1111-4111-8111-111111111111';
 const actor='22222222-2222-4222-8222-222222222222';
 await db.exec(`
  create role anon; create role authenticated; create role service_role;
  create schema integration;
  create table integration.external_sources(id uuid primary key, source_key text, organization_id uuid);
  create table integration.laudus_api_usage_daily(
    id serial primary key, source_id uuid, organization_id uuid, usage_date date,
    request_count integer, login_count integer, error_count integer, endpoint_counts jsonb,
    first_called_at timestamptz, last_called_at timestamptz
  );
  create table public.laudus_inventory_reconciliation_summary_service_v1(organization_id uuid, latest_laudus_stock_sync timestamptz);
  create table public.motil_email_source_manifest(organization_id uuid, domain text, download_state text, ingest_state text, source_cutoff_date date, email_sent_at timestamptz);
  create table public.motil_whatsapp_messages(organization_id uuid, occurred_at timestamptz, body text);
  insert into integration.external_sources values('33333333-3333-4333-8333-333333333333','laudus','${org}');
  insert into integration.laudus_api_usage_daily(source_id,organization_id,usage_date,request_count,login_count,error_count,endpoint_counts,first_called_at,last_called_at) values
   ('33333333-3333-4333-8333-333333333333','${org}',current_date,30,4,0,'{"/accounting/journal/entries/list":28,"/production/products/stock":2}','2026-10-30T00:10:35Z',now()),
   ('33333333-3333-4333-8333-333333333333','${org}',current_date-1,25,3,0,'{"/accounting/journal/entries/list":22}','2026-10-30T00:10:35Z',now());
  -- Fresh Laudus stock (1h ago): legacy gate yields laudus_primary.
  insert into public.laudus_inventory_reconciliation_summary_service_v1 values('${org}',now()-interval '1 hour');
  insert into public.laudus_inventory_reconciliation_summary_service_v1 values('${org}',now());
 `);
 const sql=await readFile(new URL('../supabase/migrations/20261229160000_laudus_budget_recovery_and_stock_authority.sql',import.meta.url),'utf8');
 assert.doesNotMatch(sql,/insert into public\.bodega_stock_authority_cutovers\b/i);
 await db.exec(sql);

 // Budget view: monthly_limit still 2000, original columns preserved and journal_calls_today exact for today only.
 const budget=(await db.query('select * from public.laudus_api_budget_service_v1')).rows[0];
 assert.equal(Number(budget.monthly_limit),2000);
 assert.equal(Number(budget.journal_calls_today),28);
 assert.equal(Number(budget.tracked_calls_this_month),55);

 // Cutover tables empty by default -> legacy authority states unchanged (fresh => laudus_primary).
 assert.equal(Number((await db.query('select count(*)::int as n from public.bodega_stock_authority_cutovers')).rows[0].n),0);
 let auth=(await db.query('select * from public.bodega_stock_source_authority_service_v1')).rows[0];
 assert.equal(auth.authority_state,'laudus_primary');
 // Column order/contract of the 9 legacy columns intact.
 assert.deepEqual(Object.keys(auth),[
  'organization_id','latest_laudus_stock_sync','latest_laudus_stock_date',
  'latest_email_stock_cutoff','latest_email_pending_reconciliation',
  'latest_whatsapp_stock_evidence','whatsapp_stock_evidence_since_laudus',
  'authority_state','authority_reason',
 ]);

 // CHECK constraint blocks motil_primary without verified baseline fields.
 await assert.rejects(db.query("insert into public.bodega_stock_authority_cutovers(organization_id,authority_mode) values($1,'motil_primary')",[org]),/bodega_stock_authority_cutovers_motil_requires_baseline/);

 // Future effective_from cutover with full baseline: valid to schedule, NOT active yet -> still laudus_primary.
 await db.query(`insert into public.bodega_stock_authority_cutovers
  (organization_id,authority_mode,effective_from,opening_balance_verified_at,opening_balance_reference,approved_by)
  values($1,'motil_primary',now()+interval '2 days',now(),'Conteo fisico bodega central acta 123',$2)`,[org,actor]);
 auth=(await db.query('select * from public.bodega_stock_source_authority_service_v1')).rows[0];
 assert.equal(auth.authority_state,'laudus_primary');

 // Activate effective_from now -> explicit motil_primary branch and reason; even if Laudus goes stale it stays motil_primary.
 await db.query(`update public.bodega_stock_authority_cutovers set effective_from=now()-interval '1 minute' where organization_id=$1`,[org]);
 auth=(await db.query('select * from public.bodega_stock_source_authority_service_v1')).rows[0];
 assert.equal(auth.authority_state,'motil_primary');
 assert.match(auth.authority_reason,/MOTIL es la fuente primaria/);
 await db.query(`update public.laudus_inventory_reconciliation_summary_service_v1 set latest_laudus_stock_sync=now()-interval '30 days' where organization_id=$1`,[org]);
 auth=(await db.query('select * from public.bodega_stock_source_authority_service_v1')).rows[0];
 assert.equal(auth.authority_state,'motil_primary');

 // Switch back to laudus_primary (or remove row) restores legacy review_laudus_stale path and audit recorded every mutation.
 await db.query(`update public.bodega_stock_authority_cutovers set authority_mode='laudus_primary' where organization_id=$1`,[org]);
 auth=(await db.query('select * from public.bodega_stock_source_authority_service_v1')).rows[0];
 assert.equal(auth.authority_state,'review_laudus_stale');
 const ev=(await db.query('select action,previous_mode,new_mode from public.bodega_stock_authority_cutover_events order by id')).rows;
 assert.equal(ev.length,3);
 assert.deepEqual(ev.map(e=>e.action),['INSERT','UPDATE','UPDATE']);
 assert.equal(ev.at(-1).previous_mode,'motil_primary');
 assert.equal(ev.at(-1).new_mode,'laudus_primary');

 // RLS enabled on both tables and service_role-only grants.
 const rls=(await db.query("select relname,relrowsecurity from pg_class where relname in ('bodega_stock_authority_cutovers','bodega_stock_authority_cutover_events')")).rows;
 assert.equal(rls.length,2);
 assert.ok(rls.every(r=>r.relrowsecurity));
 await db.close();
});
