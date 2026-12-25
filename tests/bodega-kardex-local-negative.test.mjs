import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const oldView=readFileSync(new URL('../supabase/migrations/20261108213000_expand_kardex_recovery_candidates.sql',import.meta.url),'utf8');
const newView=readFileSync(new URL('../supabase/migrations/20261225145900_motil_kardex_local_negative_candidates.sql',import.meta.url),'utf8');

test('Kardex recovery includes current local negative lots without hiding positive totals, and retains scoped legacy candidates',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema integration;
      create table integration.laudus_products(organization_id text,external_id text,sku text,canonical_product_id text,inventory_eligibility text,reconciliation_status text,synced_at timestamptz);
      create table integration.laudus_product_stock(organization_id text,product_external_id text,warehouse_external_id text,stock numeric,source_date_to timestamptz,synced_at timestamptz);
      create table public.laudus_negative_stock_positions_service_v1(organization_id text,product_external_id text,sku text,total_laudus_stock numeric,synced_at timestamptz);
      create table public.data_reconciliation_reviews(organization_id text,issue_key text,issue_type text,status text,updated_at timestamptz);
      insert into integration.laudus_products values
        ('org','1','GLOBAL','a','eligible','matched',now()),
        ('org','2','LOCAL','b','eligible','matched',now()),
        ('org','3','HISTORIC','c','eligible','matched',now()),
        ('org','4','EXCLUDED','d','excluded','matched',now()),
        ('org','5','UNMATCHED',null,'eligible','unmatched',now()),
        ('org','6','REVIEW','e','eligible','matched',now()),
        ('other','2','OTHER','f','eligible','matched',now());
      insert into integration.laudus_product_stock values
        ('org','1','002',-5,'2026-12-25',now()),
        ('org','2','002',8,'2026-12-25',now()),
        ('org','2','003',-1,'2026-12-25',now()),
        ('org','2','003',-2,'2026-12-25',now()),
        ('org','3','002',-1,'2026-12-24',now()),
        ('org','4','002',-8,'2026-12-25',now()),
        ('org','5','003',-1,'2026-12-25',now()),
        ('other','2','002',-4,'2026-12-24',now());
      insert into public.laudus_negative_stock_positions_service_v1 values ('org','1','GLOBAL',-5,now());
      insert into public.data_reconciliation_reviews values ('org','warehouse:REVIEW','warehouse_transfer_imbalance_global_positive','open',now());
    `);
    await db.exec(oldView);
    await db.exec(newView);
    const rows=(await db.query('select organization_id,product_external_id,reason from public.laudus_kardex_recovery_candidates_service_v1 order by organization_id,product_external_id')).rows;
    assert.deepEqual(rows,[
      {organization_id:'org',product_external_id:'1',reason:'global_negative_stock'},
      {organization_id:'org',product_external_id:'2',reason:'warehouse_negative_position'},
      {organization_id:'org',product_external_id:'6',reason:'warehouse_transfer_imbalance'},
      {organization_id:'other',product_external_id:'2',reason:'warehouse_negative_position'},
    ]);
    assert.equal((await db.query("select has_table_privilege('authenticated','public.laudus_kardex_recovery_candidates_service_v1','select') allowed")).rows[0].allowed,false);
    assert.equal((await db.query("select has_table_privilege('service_role','public.laudus_kardex_recovery_candidates_service_v1','select') allowed")).rows[0].allowed,true);
    assert.equal((await db.query('select sum(stock) total from integration.laudus_product_stock where organization_id=\'org\' and product_external_id=\'2\'')).rows[0].total,'5');
  }finally{await db.close();}
});
