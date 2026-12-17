import assert from 'node:assert/strict';
import test from 'node:test';
import {
  documentModulesForArea,documentSearchPattern,formatGanttEvidence,readGanttEvidence,summarizeDocumentCoverage,
} from '../lib/gerencia/gantt-document-evidence.mjs';

const key={id:'b2645d37-57bf-4f99-bcc3-32b9771dd5c5',version:'2.0 · final'};
test('manual references cannot manufacture checked receipts',()=>{
  const forged=formatGanttEvidence('fake',key);
  assert.equal(formatGanttEvidence(forged),null);
  assert.equal(formatGanttEvidence('module_documents:'+key.id+' · versión 2 · respaldo'),null);
  assert.equal(formatGanttEvidence(''),null);
  assert.equal(formatGanttEvidence('A'.repeat(1001)),null);
  assert.deepEqual(readGanttEvidence(formatGanttEvidence('  Folio de inspección  ')),{
    kind:'manual',reference:'Folio de inspección',document:null,
  });
});

test('checked document records bind the selected version independently from comments',()=>{
  const result=formatGanttEvidence(' ',key);
  assert.deepEqual(readGanttEvidence(result),{kind:'storage-checked',reference:'',document:key});
  assert.deepEqual(readGanttEvidence(formatGanttEvidence('Pág. 3\nHallazgo',key)),{
    kind:'storage-checked',reference:'Pág. 3\nHallazgo',document:key,
  });
  assert.equal(formatGanttEvidence('',{...key,id:'not a uuid'}),null);
  assert.equal(formatGanttEvidence('',{...key,version:'\ud800'}),null);
  assert.equal(formatGanttEvidence('A'.repeat(1000),key),null);
  assert.equal(readGanttEvidence('gantt-storage-v1:'+key.id+':%XX · respaldo').kind,'manual');
});

test('only current closures in supported areas contribute to checked document coverage',()=>{
  const legacy=readGanttEvidence('module_documents:'+key.id+' · versión 2 · respaldo');
  const checked=readGanttEvidence(formatGanttEvidence('',key));
  assert.equal(legacy.kind,'legacy-document');
  assert.deepEqual(summarizeDocumentCoverage([
    {module:'mantenimiento',receipt:checked},{module:'bodega',receipt:legacy},
    {module:'legal',receipt:readGanttEvidence('Folio 421')},{module:'hse',receipt:null},
    {module:'rrhh',receipt:null},
  ]),{eligible:4,checked:1,rate:25});
  assert.deepEqual(summarizeDocumentCoverage([]),{eligible:0,checked:0,rate:null});
});

test('closed areas map to known document namespaces; wildcard input is literal',()=>{
  assert.deepEqual(documentModulesForArea('hse'),['prevención','prevencion','hse']);
  assert.deepEqual(documentModulesForArea('finanzas'),[]);
  assert.deepEqual(documentModulesForArea('toString'),[]);
  assert.equal(documentSearchPattern(String.raw`  100% a_b\c  `),String.raw`%100\% a\_b\\c%`);
});
