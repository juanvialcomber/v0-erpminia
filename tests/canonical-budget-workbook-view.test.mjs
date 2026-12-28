import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import * as budgetCostModel from '../lib/finance/budget-cost-control.mjs';
process.env.NODE_ENV = 'test';
const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://example.com' });
globalThis.window = dom.window; globalThis.document = dom.window.document;
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
globalThis.HTMLElement = dom.window.HTMLElement;
const React = require('react');
const { render, screen, fireEvent, waitFor, cleanup } = require('@testing-library/react');
const ts = require('typescript');
const source = readFileSync('components/finance/canonical-budget-workbook.tsx', 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const childExports = {};
const childSource = readFileSync('components/finance/budget-cost-control.tsx', 'utf8');
const childCompiled = ts.transpileModule(childSource,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const childMocks={react:React,'react/jsx-runtime':require('react/jsx-runtime'),'@/lib/finance/budget-cost-control.mjs':budgetCostModel,'@/lib/production/engineering-plan-period.mjs':{currentChileDate:()=> '2026-12-28'}};
runInNewContext(childCompiled,{exports:childExports,require:name=>{if(!Object.hasOwn(childMocks,name))throw new Error('Unexpected child import '+name);return childMocks[name];}});
const exports = {};
const mocks = { './budget-cost-control':childExports,react: React, 'react/jsx-runtime': require('react/jsx-runtime'), '@/components/ui/button': { Button: ({children, ...props}) => React.createElement('button', props, children) } };
const sandbox = { exports, require: name => { if (!Object.hasOwn(mocks, name)) throw new Error(`Unexpected import ${name}`); return mocks[name]; }, fetch: (...args) => globalThis.fetch(...args), URLSearchParams, console };
runInNewContext(compiled, sandbox);
const Component = exports.CanonicalBudgetWorkbook;
const response = (data, ok = true) => ({ ok, json: async () => data });
const docs = [{ id:'new', original_name:'copia.xlsx', sha256:'abc', created_at:'2026-12-21T12:00:00Z' }, { id:'old', original_name:'original.xlsx', sha256:'def', created_at:'2026-12-20T12:00:00Z' }];

test('abre la copia más reciente y permite consultar el original y otra hoja', async () => {
 globalThis.fetch = async url => {
  if (!url.includes('?id=')) return response({ documents:docs, can_edit:false });
  const id = new URLSearchParams(url.split('?')[1]).get('id');
  return response({ document:{id,sha256:id}, sheets:[{name:'Ppto Original 2027',range:'A1:B1',cells:[{address:'B1',value:id === 'new' ? 'Contenido nuevo' : 'Contenido original',formula:null}]},{name:'Real 2027',range:'A1:B1',cells:[{address:'B1',value:'Contenido real',formula:null}]}] });
 };
 render(React.createElement(Component));
 assert.ok(await screen.findByRole('heading',{name:'Control de costos por departamento'}));
 assert.equal(screen.getByLabelText('Documento fuente').value,'new');
 assert.ok(screen.getByRole('link',{name:'Descargar Excel original'}));
 assert.equal(screen.queryByText('Contenido nuevo'),null,'Excel grid deferred until requested');
 fireEvent.click(screen.getByText('Excel original · hojas y fórmulas'));
 assert.ok(await screen.findByText('Contenido nuevo'));
 fireEvent.change(screen.getByLabelText('Documento fuente'),{target:{value:'old'}});
 await waitFor(()=>assert.equal(screen.getByLabelText('Documento fuente').disabled,false));
 assert.equal(screen.queryByText('Contenido original'),null);
 fireEvent.click(screen.getByText('Excel original · hojas y fórmulas'));
 assert.ok(await screen.findByText('Contenido original'));
 fireEvent.change(screen.getByLabelText('Hoja'), {target:{value:'Real 2027'}});
 assert.ok(screen.getByText('Contenido real'));
 cleanup();
});

test('distingue la carga pendiente y el error de una lista realmente vacía', async () => {
 let finish; globalThis.fetch = () => new Promise(resolve => { finish = resolve; });
 render(React.createElement(Component));
 assert.ok(screen.getByText(/Cargando presupuesto/));
 assert.equal(screen.queryByText(/No hay documentos/), null);
 finish(response({error:'No se pudieron consultar los documentos.'}, false));
 await waitFor(() => assert.match(screen.getByRole('alert').textContent,/No se pudieron consultar/));
 assert.equal(screen.queryByText(/No hay documentos/), null);
 cleanup();
});

test('el control mensual permite cambiar el período sin abrir el Excel ni inventar valores reales futuros',async()=>{
 const departments=['Costo minas','Costo geología','Costo planta','Costo flete y manejo venta directa','Costo mantención (equipos móviles y estacionarios)','Costo bodega / abastecimiento','Costo PRYMA','Otros costos operacionales','Total gastos de administración'];
 const cell=(address,value,rawNumber=null)=>({address,value,rawNumber,formula:null,error:false});
 const sheet=(name,plan)=>({name,range:'B12:O215',cells:[
   cell('B12','Concepto'),cell('C12','Unidad'),
   ...budgetCostModel.budgetCostMonths.map((m,i)=>cell('DEFGHIJKLMNO'[i]+'12',m.label)),
   ...departments.flatMap((label,i)=>[cell('B'+(207+i),label),cell('C'+(207+i),'US$')]),
   ...(plan?[cell('D207','100.000',100000)]:[]),
 ]});
 globalThis.fetch=async url=>url.includes('?id=')?response({document:{id:'new',sha256:'abc'},sheets:[sheet('Ppto Original 2027',true),sheet('Real 2027',false)]}):response({documents:docs,can_edit:false});
 render(React.createElement(Component));
 const list=await screen.findByRole('list',{name:'Comparación por departamento'});
 assert.equal(list.querySelectorAll('li').length,9);
 assert.ok(screen.getByText('100.000'));
 assert.ok(screen.getByText('No iniciado',{exact:true}));
 assert.equal(screen.queryByRole('table'),null);
 assert.ok(screen.getByRole('link',{name:'Descargar Excel original'}));
 fireEvent.change(screen.getByLabelText('Período'),{target:{value:'2'}});
 assert.equal(screen.queryByText('100.000'),null);
 assert.equal(screen.queryByRole('table'),null);
 cleanup();
});
