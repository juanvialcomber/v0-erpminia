import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as csv from '../lib/production/minas-stock-period-exception-export.mjs';

const fixture = {
 start:'2026-12-01', end:'2026-12-27', source:' =SUM(1,2) "plan"\narchivo',
 sourceCutoff:'2026-12-27', expectedDays:27, balancedDays:20,
 peumoTons:1, donJaimeTons:2, transportTons:3, consumptionTons:4,
 openingTons:5, closingTons:6, adjustmentsTons:7, residualTons:8,
 exceptions:[
  {date:'2026-12-03',status:'difference',adjustmentTons:-1.25},
  {date:'2026-12-06',status:'source_balanced',adjustmentTons:0},
  {date:'2026-12-07',status:'missing',adjustmentTons:null}
 ]
};
test('CSV uses source rows and dates verbatim; escapes delimiters/formulas and preserves numeric zero, negative and null',()=>{
 const result=csv.buildMinasExceptionCsv(fixture);
 assert.ok(result.includes('"\' =SUM(1,2) ""plan""\narchivo"'));
 assert.ok(result.includes('"2026-12-03","Diferencia de balance",-1.25\r\n'));
 assert.ok(result.includes('"2026-12-06","Revisar continuidad",0\r\n'));
 assert.ok(result.endsWith('"2026-12-07","Falta evidencia",\r\n'));
 assert.equal(result.match(/"2026-12-01","2026-12-27"/g).length,3);
 assert.equal(csv.buildMinasExceptionCsv({...fixture,exceptions:[]}),null);
 assert.equal(csv.buildMinasExceptionCsv({...fixture,sourceCutoff:''}),null);
 assert.equal(csv.buildMinasExceptionCsv({...fixture,exceptions:[{date:'2026-11-30'}]}),null);
 assert.equal(csv.buildMinasExceptionCsv({...fixture,exceptions:[{date:'2026-12-32'}]}),null);
 for(const source of ['=x','+x','-x','@x','\tX','  @x','\rX']) {
  assert.ok(csv.buildMinasExceptionCsv({...fixture,source}).includes('"\''+source+'"'));
 }
});

test('actual MinasStockPeriod component renders the exact current period and captures only current CSV; invalid and empty periods disable it',async()=>{
 const src=readFileSync(new URL('../components/production/minas-stock-period.tsx',import.meta.url),'utf8');
 const code=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={}, captured=[], blobs=[], revoked=[];
 const mockURL={createObjectURL(blob){blobs.push(blob);return 'blob:'+blobs.length},revokeObjectURL(url){revoked.push(url)}};
 const mockDocument={body:{appendChild(){}},createElement(){return {remove(){},click(){captured.push({href:this.href,name:this.download})}}}};
 const helperSrc=readFileSync(new URL('../lib/production/minas-stock-period-exception-export.mjs',import.meta.url),'utf8').replaceAll('export function ','function ');
 const helperExports=runInNewContext(helperSrc+'\n;({buildMinasExceptionCsv,downloadMinasExceptionCsv})',{Blob,URL:mockURL,document:mockDocument,setTimeout:fn=>fn()});
 const jsx=(type,props)=>({type,props});
 runInNewContext(code,{exports,require:id=>id==='react/jsx-runtime'?{jsx,jsxs:jsx}:helperExports});
 function button(period){
  const tree=exports.MinasStockPeriod({period,availableDates:[],onChooseDate(){}});
  const elements=[];
  function walk(x){if(Array.isArray(x))return x.forEach(walk);if(x?.props){elements.push(x);walk(x.props.children)}}
  walk(tree);
  return elements.find(x=>x.type==='button'&&x.props.children==='Descargar excepciones CSV').props;
 }
 const old=button(fixture);assert.equal(old.disabled,false);old.onClick();
 const newPeriod={...fixture,end:'2026-12-06',exceptions:[fixture.exceptions[1]]};
 const current=button(newPeriod);assert.equal(current.disabled,false);current.onClick();
 assert.equal(captured.length,2);assert.equal(captured[0].name,'minas-excepciones-2026-12-01-2026-12-27.csv');
 assert.equal(captured[1].name,'minas-excepciones-2026-12-01-2026-12-06.csv');
 assert.equal(await blobs[0].text(),csv.buildMinasExceptionCsv(fixture));
 assert.equal(await blobs[1].text(),csv.buildMinasExceptionCsv(newPeriod));
 assert.deepEqual(revoked,['blob:1','blob:2']);
 for(const p of [{...fixture,exceptions:[]},{...fixture,sourceCutoff:''}]){const b=button(p);assert.equal(b.disabled,true);b.onClick();}
 assert.equal(captured.length,2);
});
