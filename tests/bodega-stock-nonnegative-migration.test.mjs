import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const migration=readFileSync(new URL('../supabase/migrations/20261225145051_motil_warehouse_stock_nonnegative.sql',import.meta.url),'utf8');
async function setup(){
 const db=new PGlite();
 await db.exec(`create table public.warehouse_stock(id integer primary key,quantity_on_hand numeric default 0,quantity_reserved numeric default 0,quantity_available numeric generated always as(quantity_on_hand-quantity_reserved) stored);
 create schema integration;
 create table integration.laudus_product_stock(stock numeric);
 insert into warehouse_stock values(1,10,3),(2,0,0);`);
 return db;
}
test('stock constraints protect every write path without changing valid positions or suppressing external negatives',async()=>{
 const db=await setup();
 try{
   await db.exec(migration);
   const amounts=await db.query('select id,quantity_on_hand,quantity_reserved,quantity_available from warehouse_stock order by id');
   assert.deepEqual(amounts.rows,[{id:1,quantity_on_hand:'10',quantity_reserved:'3',quantity_available:'7'},{id:2,quantity_on_hand:'0',quantity_reserved:'0',quantity_available:'0'}]);
   for(const sql of [
     'insert into warehouse_stock values(3,-1,0)',
     'insert into warehouse_stock values(3,1,-1)',
     'insert into warehouse_stock values(3,1,2)',
     'insert into warehouse_stock values(3,null,0)',
     "insert into warehouse_stock values(3,'NaN',0)",
     "insert into warehouse_stock values(3,'Infinity',0)",
     'update warehouse_stock set quantity_on_hand=2 where id=1',
     'update warehouse_stock set quantity_reserved=11 where id=1',
     'update warehouse_stock set quantity_reserved=null where id=1',
   ])await assert.rejects(db.exec(sql),/warehouse_stock_nonnegative_balances/);
   await db.exec('update warehouse_stock set quantity_on_hand=3 where id=1; insert into integration.laudus_product_stock values(-7);');
   assert.equal((await db.query('select quantity_available from warehouse_stock where id=1')).rows[0].quantity_available,'0');
   assert.equal((await db.query('select stock from integration.laudus_product_stock')).rows[0].stock,'-7');
 }finally{await db.close();}
});
test('existing anomalies stop the migration rather than being zeroed or overwritten',async()=>{
 const db=await setup();
 try{
   await db.exec('insert into warehouse_stock values(3,-2,0);');
   await assert.rejects(db.exec('begin;'+migration+'commit;'),/warehouse_stock_nonnegative_balances/);
   await db.exec('rollback');
   assert.equal((await db.query('select quantity_on_hand from warehouse_stock where id=3')).rows[0].quantity_on_hand,'-2');
 }finally{await db.close();}
});
