import test from 'node:test';
import assert from 'node:assert/strict';
import { findReconciliationFolio } from '../lib/project-control/reconciliation-folio-lookup.mjs';

const rows=(n)=>Array.from({length:n},(_,i)=>({folio:'X-'+i,record_key:'r'+i,line_key:''}));
const search=(samples,folio,signal=new AbortController().signal)=>findReconciliationFolio(folio,async offset=>({total:samples.length,rows:samples.slice(offset,offset+50)}),signal);
test('finds the exact folio across pages, preserving ambiguous matches and leading zeros',async()=>{
  const data=rows(130);
  data[8].folio='055';data[52].folio='55';data[123].folio='55 ';
  const out=await search(data,' 55');
  assert.equal(out.complete,true);
  assert.deepEqual(out.matches.map(x=>x.record_key),['r52','r123']);
  assert.equal(out.examined,130);
});
test('distinguishes partial and empty complete searches',async()=>{
  const result=await search(rows(311),'does not exist');
  assert.deepEqual(result,{matches:[],examined:300,total:311,complete:false});
  assert.deepEqual(await search([],'none'),{matches:[],examined:0,total:0,complete:true});
});
test('duplicate pages from changing data do not count as a complete search',async()=>{
  const data=rows(50);data[3].folio='55';
  const result=await findReconciliationFolio('55',async()=>({total:100,rows:data}),new AbortController().signal);
  assert.equal(result.complete,false);
  assert.equal(result.examined,50);
  assert.equal(result.matches.length,1);
});
test('cancellation and a failed page never masquerade as an empty result',async()=>{
  const control=new AbortController();
  control.abort();
  await assert.rejects(findReconciliationFolio('55',()=>{throw Error('should not run');},control.signal),{name:'AbortError'});
  await assert.rejects(findReconciliationFolio('55',async()=>{throw Error('fetch failed');},new AbortController().signal),/fetch failed/);
});
