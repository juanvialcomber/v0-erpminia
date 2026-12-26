import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,realpathSync,statSync} from 'node:fs';
import {dirname} from 'node:path';
import pg from 'pg';
// CI only: separate database in the existing disposable Unix-socket cluster.
// Never connect using an environment URL or secret.
const socket=process.env.PGHOST??'';
if(process.env.MOTIL_AVAILABILITY_TEST_MODE!=='ephemeral-local'||
  !/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/.test(socket)||
  process.env.PGPORT!=='54329'||process.env.PGDATABASE!=='postgres'||
  !process.env.PGUSER||process.env.DATABASE_URL||process.env.PGPASSWORD||process.env.PGSERVICE||!statSync(socket).isDirectory())throw Error('Refusing non-disposable PostgreSQL cluster');
const config={host:socket,port:54329,user:process.env.PGUSER,database:'postgres',ssl:false,connectionTimeoutMillis:5000};
const dbname='motil_mb12_direct_fence_fixture';
test('MB-12 isolated fixture: direct role ACL, column ACL, tenant reads and terminal gate',async()=>{
 const admin=new pg.Client(config);let db,created=false;
 await admin.connect();
 try{
   const proof=(await admin.query("SELECT current_database() AS db,current_setting('data_directory') AS dir,inet_server_addr() IS NULL AS local_socket")).rows[0];
   assert.equal(proof.db,'postgres');assert.equal(proof.local_socket,true);assert.equal(realpathSync(proof.dir),realpathSync(dirname(socket)+'/data'));
   await admin.query('CREATE DATABASE '+dbname);created=true;
   db=new pg.Client({...config,database:dbname});await db.connect();
   const files=['scripts/fixtures/maintenance-direct-client-fence-schema.sql','docs/production/sql/maintenance-close-cutover-gates.review.sql','docs/production/sql/maintenance-direct-client-fence-v1.review.sql','scripts/fixtures/maintenance-direct-client-fence-cases.sql'];
   for(const path of files)await db.query(readFileSync(path,'utf8'));
   const proofRows=(await db.query("SELECT count(*)::int n FROM public.maintenance_work_orders WHERE status='completed'")).rows[0];
   assert.equal(proofRows.n,2);
 }finally{try{if(db)await db.end();}finally{try{if(created)await admin.query('DROP DATABASE '+dbname+' WITH (FORCE)');}finally{await admin.end();}}}
});

