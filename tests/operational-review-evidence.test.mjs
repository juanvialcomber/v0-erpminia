import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { exactEvidenceCount,readEvidenceMetrics } from '../lib/gerencia/operational-review-evidence.mjs'
import { contractComparison } from '../lib/legal/contract-control.mjs'
test('exact evidence preserves zero and isolates failed sources',async()=>{
  assert.equal(exactEvidenceCount({count:0,error:null}),0)
  for(const result of [{count:null},{count:0,error:true},{count:-1},{count:1.5}])assert.equal(exactEvidenceCount(result),null)
  const result=await readEvidenceMetrics({good:Promise.resolve({count:4}),bad:Promise.reject(new Error('read failed')),unknown:Promise.resolve({count:null})})
  assert.deepEqual(result,{good:4,bad:null,unknown:null})
})
test('contract source comparison never substitutes zero for absent payment or value',()=>{
  const row={contract_value:100,paid_amount:0,execution_percentage:0,file_url:'source'}
  assert.equal(contractComparison(row).delta,0)
  for(const value of [null,undefined,'',' ',NaN,'unknown']){
    const r=contractComparison({...row,paid_amount:value})
    assert.equal(r.paidAmount,null);assert.equal(r.delta,null);assert.ok(r.attentionReason)
  }
  assert.equal(contractComparison({...row,paid_amount:50,execution_percentage:20}).delta,30)
  assert.equal(contractComparison({...row,contract_value:0}).paidPercentage,null)
})
test('review evidence uses tenant-scoped count reads and source-module permissions',()=>{
  const code=readFileSync(new URL('../lib/gerencia/operational-review-evidence.ts',import.meta.url),'utf8')
  assert.match(code,/eq\('organization_id',context\.organizationId\)/)
  for(const key of ['MANT_GERENCIAL','BODEGA_INVENTARIO','HSE_CAPACITACIONES','LEGAL_MODULO'])assert.match(code,new RegExp('can\\(MODULE_KEYS\\.'+key+'\\)'))
  assert.match(code,/\['superadmin','admin','manager'\]/)
  assert.doesNotMatch(code,/\.(insert|update|delete)\(/)
})

test('area metric reader does not query restricted sources and isolates a failed metric',async()=>{
  const {default:ts}=await import('typescript')
  const {runInNewContext}=await import('node:vm')
  const {canReadGanttEvidence}=await import('../lib/gerencia/gantt-live-evidence.mjs')
  const code=readFileSync(new URL('../lib/gerencia/operational-review-evidence.ts',import.meta.url),'utf8')
  const compiled=ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  const module={exports:{}},calls=[]
  const shared={exports:{}}
  const sharedCode=ts.transpileModule(readFileSync(new URL('../lib/gerencia/exception-source-query.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  runInNewContext(sharedCode,{module:shared,exports:shared.exports,require(name){if(name==='server-only')return {};throw Error(name)}})
  const keys=Object.fromEntries(['MANT_GERENCIAL','BODEGA_INVENTARIO','HSE_CAPACITACIONES','LEGAL_MODULO'].map(k=>[k,k]))
  runInNewContext(compiled,{module,exports:module.exports,require(name){
    if(name==='server-only')return {}
    if(name==='@/lib/api/module-access')return {MODULE_KEYS:keys,isAdminRole:role=>role==='admin'}
    if(name==='./gantt-live-evidence.mjs')return {canReadGanttEvidence}
    if(name==='./exception-source-query')return shared.exports
    if(name==='./operational-review-evidence.mjs')return {readEvidenceMetrics}
    throw Error(name)
  }})
  const ctx={role:'reviewer',organizationId:'tenant-a',supabase:{from(table){
    calls.push(table)
    let result={count:0,error:null}
    const query={select(){return this},eq(key,value){if(key==='organization_id')assert.equal(value,'tenant-a');if(value==='procurement_needed')result={count:null,error:'failure'};return this},neq(){return this},then(ok){return Promise.resolve(result).then(ok)}}
    return query
  }}}
  const areas=await module.exports.readOperationalReviewEvidence(ctx,{BODEGA_INVENTARIO:'LEC'},'2026-12-17')
  assert.equal(calls.length,2)
  assert.ok(calls.every(table=>table==='work_order_material_requirements'))
  assert.equal(areas.find(a=>a.key==='bodega').state,'partial')
  assert.equal(areas.find(a=>a.key==='bodega').metrics[0].value,0)
  assert.equal(areas.find(a=>a.key==='bodega').metrics[1].value,null)
  assert.ok(areas.filter(a=>a.key!=='bodega').every(a=>a.state==='restricted'))
})

test('export distinguishes unavailable, restricted and measured zero',async()=>{
  const {reviewEvidenceRows}=await import('../lib/gerencia/operational-review-evidence.mjs')
  const rows=reviewEvidenceRows([
    {name:'Bodega',state:'partial',note:'Registros',metrics:[{label:'Total',value:0},{label:'Compra',value:null}]},
    {name:'RRHH',state:'restricted',note:'Sin permiso',metrics:[{label:'Private',value:8}]}
  ],'2026-12-17T15:00:00Z')
  assert.equal(rows[2][3],0)
  assert.equal(rows[3][3],'N/D')
  assert.equal(rows[4][3],'N/D')
  assert.ok(!JSON.stringify(rows).includes('Private'))
})
