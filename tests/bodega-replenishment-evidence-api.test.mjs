import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import * as review from '../lib/bodega/replenishment-review.mjs';
const require = createRequire(import.meta.url);
const ts = require('typescript');

test('read-only lookup follows exact links through all three tenant-scoped sources; truncation is not a missing request', async ()=>{
  const source = readFileSync('lib/bodega/replenishment-evidence.ts','utf8');
  const js = ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const module = {exports:{}};
  runInNewContext(js,{module,exports:module.exports,require(name){
    if(name==='server-only')return {};
    if(name==='./replenishment-review.mjs')return review;
    throw new Error(name);
  }});
  const rows = {
    procurement_intake_request_lines:[{id:'line',requirementId:'need',requestId:'req',productId:'p',unit:'un',request:{scope:'operational',workOrderId:'ot',status:'ordered',number:'SCI-01'}}],
    procurement_operational_order_lines:[{id:'ol',orderId:'o',intakeLineId:'line',productId:'p',unit:'un',ordered:'1.000001',order:{requestId:'req',status:'received',number:'OC-01'}}],
    procurement_operational_receipt_lines:[{id:'receipt',orderLineId:'ol',productId:'p',received:'1.000001',accepted:'1.000001',receipt:{orderId:'o'}}],
  };
  const calls=[];
  let truncated=false;
  const context={organizationId:'org',supabase:{from(table){
    const trace={table,filters:{},ids:null}; calls.push(trace);
    const q={ select(_fields,opts){assert.equal(opts.count,'exact');return q;}, eq(k,v){trace.filters[k]=v;return q;},
      in(k,v){trace.ids=[k,[...v]];return q;}, order(){return q;},limit(){return q;},
      then(resolve){return Promise.resolve({data:rows[table],count:rows[table].length+(truncated?1:0),error:null}).then(resolve);}};
    return q;
  }}};
  const need={id:'need',workOrderId:'ot',productId:'p',orderStatus:'in_progress',status:'procurement_needed',shortage:1};
  const seen=await module.exports.readReplenishmentEvidence(context,[need]);
  assert.deepEqual({...seen.get('need')},{state:'receipt_complete',requestNumber:'SCI-01',orderNumber:'OC-01',ordered:'1.000001',accepted:'1.000001',unit:'un'});
  assert.deepEqual(calls.map(c=>c.ids),[['material_requirement_id',['need']],['intake_line_id',['line']],['order_line_id',['ol']]]);
  assert.ok(calls.every(item=>Object.values(item.filters).length===2&&Object.values(item.filters).every(value=>value==='org')));
  truncated=true;
  assert.equal((await module.exports.readReplenishmentEvidence(context,[need])).get('need').state,'unavailable');
});
