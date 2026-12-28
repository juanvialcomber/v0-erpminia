import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
import * as model from '../lib/dashboard/general-management.mjs';

process.env.NODE_ENV='test';
const require=createRequire(import.meta.url);
const {JSDOM}=require('jsdom');
const dom=new JSDOM('<!doctype html><html><body></body></html>');
globalThis.window=dom.window;globalThis.document=dom.window.document;
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});
globalThis.HTMLElement=dom.window.HTMLElement;
const React=require('react');
const {render,screen,within,cleanup,fireEvent,waitFor}=require('@testing-library/react');
const ts=require('typescript');
const bundle=ts.transpileModule(readFileSync('components/dashboard/general-management-home.tsx','utf8'),{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const access={ready:true,hasCargo:true,cargoId:'ceo',cargoName:'Gerencia General',userId:'me',organizationId:'org',isAdmin:false,role:'viewer',canView:()=>false};
const pendingId='00000000-0000-4000-8000-000000000013';
const closedId='00000000-0000-4000-8000-000000000014';
const task={task_key:'source:1',cargo_id:'ceo',cargo_name:'Gerencia General',title:'Aviso vigente',domain:'inventory',responsibility:'escalation',severity:'critical',status:'pending',module_route:'/dashboard/bodega?notice=1'};
const item={id:pendingId,assignee_profile_id:'me',assignee_name:'Persona asignada',title:'Compromiso individual',domain:'inventory',priority:'high',status:'in_progress',due_date:'2026-12-31',source_reference:'source:1',resolution_note:'Inspección pendiente'};
let items=[item,{...item,id:closedId,title:'Revisión anterior',source_reference:'source:0',status:'done',resolution_note:'Acta 123',updated_at:'2026-12-26T18:00:00Z'}];
const stub=()=>null;
const moduleMocks={
 'next/link':{default:({href,children,...other})=>{delete other.prefetch;return React.createElement('a',{href,...other},children)}},
 'swr':{default:key=>({data:key?.[0]==='/api/actions/inbox'?{profile:{cargoId:'ceo'},coverageAvailable:true,tasks:[task]}:{scope:'mine',items},isLoading:false,isValidating:false,mutate:()=>Promise.resolve()})},
 'lucide-react':{ArrowRight:stub,RefreshCw:stub,UserRound:stub},
 '@/hooks/use-module-access':{useModuleAccess:()=>access},'@/components/ui/button':{Button:({children,...props})=>React.createElement('button',props,children)},
 '@/components/ui/state-panel':{StatePanel:stub},
 './minas-planta-board':{MinasPlantaBoard:stub},'./management-module-summary':{ManagementModuleSummary:stub},
 './gerencia-project-evidence-coverage':{GerenciaProjectEvidenceCoverage:stub},
 './executive-focus':{ExecutiveFocus:({agenda})=>agenda},
 '@/lib/dashboard/management-profile.mjs':{MANAGEMENT_PROFILE_HREF:'/dashboard/gerencia/perfil'},
 '@/lib/dashboard/general-management.mjs':model,
};
const exports={};
runInNewContext(bundle,{exports,require:name=>Object.hasOwn(moduleMocks,name)?moduleMocks[name]:require(name)});
const View=exports.GeneralManagementHome;

test('Gerencia shows one linked priority, both existing routes, actual owner and commitment deadline',()=>{
 render(React.createElement(View,{access}));
 const agenda=screen.getByRole('region',{name:'Mi agenda de decisiones'});
 const row=within(agenda).getByRole('listitem');
 assert.match(row.textContent,/Persona asignada/);
 assert.match(row.textContent,/Plazo del compromiso|Compromiso vencido/);
 assert.match(row.textContent,/Inspección pendiente/);
 assert.equal(within(row).getByRole('link',{name:'Abrir compromiso vinculado'}).getAttribute('href'),'/dashboard/acciones?compromiso='+pendingId);
 assert.equal(within(row).getByRole('link',{name:'Abrir: Aviso vigente'}).getAttribute('href'),task.module_route);
 assert.match(agenda.textContent,/A mi cargo \/ asignados · 1/);
 cleanup();
});
test('closed evidence is disclosed separately, never counted as an urgent open action',async()=>{
 render(React.createElement(View,{access}));
 const agenda=screen.getByRole('region',{name:'Mi agenda de decisiones'});
 const summary=within(agenda).getByText('Compromisos cerrados · 1');
 assert.equal(within(agenda).queryByText('Revisión anterior'),null);
 fireEvent.click(summary);
 await waitFor(()=>assert.ok(within(agenda).getByText('Revisión anterior')));
 const closed=within(agenda).getByText('Revisión anterior').closest('li');
 assert.match(closed.textContent,/Cerrado/);assert.doesNotMatch(closed.textContent,/Crítica/);
 assert.match(closed.textContent,/Acta 123/);assert.match(closed.textContent,/no certifica por sí solo/);
 assert.equal(within(closed).getByRole('link',{name:'Abrir: Revisión anterior'}).getAttribute('href'),'/dashboard/acciones?compromiso='+closedId);
 cleanup();
});
test('foreign commitment payload fails closed and cannot expose history or notes',()=>{
 items=[{...item,assignee_profile_id:'foreign',resolution_note:'INFORMACIÓN AJENA'}];
 render(React.createElement(View,{access}));
 const agenda=screen.getByRole('region',{name:'Mi agenda de decisiones'});
 assert.doesNotMatch(agenda.textContent,/INFORMACIÓN AJENA|Compromisos cerrados/);
 assert.match(agenda.textContent,/Lectura incompleta/);
 cleanup();
});
