import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { operationDay, shiftCases } from '../lib/production/operation-day.mjs';

const path = 'components/production/plant-shift-evidence-reconciliation.tsx';
const compiled = ts.transpileModule(readFileSync(path, 'utf8'), {
  fileName: path,
  reportDiagnostics: true,
  compilerOptions: { target: ts.ScriptTarget.ES2015, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
});
assert.deepEqual(compiled.diagnostics, []);
const make = (key, operationDate, shift, status, flags = {}) => ({
  key, operationDate, shift, status, sourceCount: 1, duplicateCount: 0,
  conflictingFields: [], ocrDisagreementFields: [],
  sourceRefs: [{ attachmentId: key + ' original', rowIndex: 1, messageId: key }],
  ...flags,
});
const fixture = [
  make('a-01', '2025-01-01', 'A', 'structure_review', {structureReview:true}),
  make('b-01', '2025-01-01', 'B', 'conflicting_sources', {conflictingFields:['treatedTms']}),
  make('a-02', '2025-01-02', 'A', 'structure_review', {structureReview:true}),
  make('b-02', '2025-01-02', 'B', 'ocr_disagreement', {ocrDisagreementFields:['treatedTms']}),
  make('unknown', null, null, 'missing_identity'),
];
const tree = (node) => Array.isArray(node) ? node.flatMap(tree) : node && typeof node === 'object' ? [node, ...tree(node.props?.children)] : [];
const words = (node) => Array.isArray(node) ? node.map(words).join('') : node && typeof node === 'object'
  ? words(node.props?.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '';
function screen({search='?date=2025-01-01',error}={}) {
  const state = [], fx = [];
  let ix = 0, mounted = false;
  const jsx = (type, props, key) => ({type,props,key});
  const data = {items:fixture, summary:{sourceRows:5,reviewCases:5,missingMeasurements:0,missingIdentity:1}};
  const stubs = {
    'react/jsx-runtime': {jsx,jsxs:jsx,Fragment:'Fragment'},
    'react': {
      useState(initial) { const i=ix++; if (!(i in state)) state[i]=initial; return [state[i], value=>{state[i]=value;}]; },
      useEffect(effect) { if (!mounted) fx.push(effect); },
    },
    'swr': () => ({data,error,isLoading:false}),
    '@/lib/production/operation-day.mjs': {operationDay,shiftCases},
    '@/components/production/operation-links': {OperationLinks:'OperationLinks'},
  };
  const exports = {};
  runInNewContext(compiled.outputText,{
    exports, require: id=>{ assert.ok(Object.hasOwn(stubs,id)); return stubs[id]; },
    window:{location:{search}},document:{getElementById:()=>null},
  });
  const render=()=>{ ix=0; let view=exports.PlantShiftEvidenceReconciliation(); if (!mounted) {mounted=true;fx.forEach(fn=>fn());ix=0;view=exports.PlantShiftEvidenceReconciliation();} return tree(view); };
  const pick=(label)=>{const button=render().find(n=>n.type==='button'&&words(n)===label); assert.ok(button,label);button.props.onClick();};
  const rows=()=>render().filter(n=>n.type==='tr'&&n.key).map(n=>n.key);
  return {render,pick,rows};
}
test('choose a cause within a day: structure and conflict preserve the original A/B date',()=>{
  const app=screen();
  assert.deepEqual(app.rows(),['a-01','b-01']);
  app.pick('Unidad o columnas por verificar');
  assert.deepEqual(app.rows(),['a-01']);
  app.pick('Evidencia contradictoria');
  assert.deepEqual(app.rows(),['b-01']);
  app.pick('Todas las causas');
  assert.deepEqual(app.rows(),['a-01','b-01']);
  assert.match(words(app.render().find(n=>n.props?.role==='status')),/2 de 2 casos del alcance · 5 casos en total/);
});
test('all dates and unresolved scopes stay independent of the reason; existing evidence links stay exact',()=>{
  const app=screen();
  app.pick('Evidencia contradictoria');
  app.pick('Todas las jornadas');
  assert.deepEqual(app.rows(),['b-01','b-02']);
  const links=app.render().filter(n=>n.type==='a').map(n=>n.props.href);
  assert.deepEqual(links,[
    '/api/produccion/whatsapp-evidence/b-01%20original?mode=overview',
    '/api/produccion/whatsapp-evidence/b-02%20original?mode=overview',
  ]);
  app.pick('Sin fecha o turno');
  assert.deepEqual(app.rows(),[]);
  app.pick('Todas las causas');
  assert.deepEqual(app.rows(),['unknown']);
});
test('a coverage error does not display a previously cached count or evidence links',()=>{
  const app=screen({error:new Error('Cobertura de fuentes no confirmada')});
  assert.match(words(app.render().find(n=>n.props?.role==='alert')),/Cobertura de fuentes no confirmada/);
  assert.deepEqual(app.rows(),[]);
  assert.ok(!app.render().some(n=>n.type==='a'||n.props?.role==='status'));
});
