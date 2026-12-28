import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import typescript from 'typescript';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
function compile(path,modules={}){
 const output=typescript.transpileModule(read(path),{compilerOptions:{target:typescript.ScriptTarget.ES2022,module:typescript.ModuleKind.CommonJS,jsx:typescript.JsxEmit.ReactJSX,esModuleInterop:true},fileName:path,reportDiagnostics:true});
 assert.equal(output.diagnostics?.filter(d=>d.category===typescript.DiagnosticCategory.Error).length??0,0);
 const module={exports:{}};
 runInNewContext(output.outputText,{module,exports:module.exports,console,require(name){if(!(name in modules))throw Error('Unexpected import '+name);return modules[name]}});
 return module.exports;
}
const contract=compile('lib/maintenance/material-catalog-contract.ts');
const dictionary=compile('lib/i18n/dictionaries.ts').dictionaries.es;
const exact={productId:'11111111-1111-4111-8111-111111111111',productCode:'FILTRO0169',productName:'Filtro sintético',family:'Filtros',unit:'unid.',observedLaudusQuantity:1,stockReconciliationState:'quantity_mismatch',stockSourceDate:'2026-12-01',stockSyncedAt:'2026-12-01T12:00:00Z'};
const response={rows:[exact],stockEvidenceAvailable:true};
const jsx=(type,props)=>({type,props});
function treeNodes(tree){const out=[];function walk(n){if(Array.isArray(n))return n.forEach(walk);if(n?.props){out.push(n);walk(n.props.children)}}walk(tree);return out}
function label(n){return Array.isArray(n)?n.map(label).join(''):n?.props?label(n.props.children):typeof n==='string'||typeof n==='number'?String(n):''}
function makeForm({authorized=true}={}){
 let values=[],cursor=0,refs=[],refCursor=0,mode='ok',requested=[],retries=0;
 const react={useEffect(){},useMemo:fn=>fn(),useState(v){const i=cursor++;if(i>=values.length)values[i]=v;return [values[i],next=>{values[i]=typeof next==='function'?next(values[i]):next}];},useRef(v){const i=refCursor++;if(!refs[i])refs[i]={current:v};return refs[i]}};
 const primitive=new Proxy({}, {get:(_,key)=>String(key)});
 const modules={
 'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},react,
 'next/navigation':{useRouter:()=>({push(){throw Error('No navigation in isolated fixture')}}),useSearchParams:()=>new URLSearchParams()},
 'next/link':{__esModule:true,default:'Link'},'swr':{__esModule:true,default:key=>{
  if(key?.startsWith('/api/maintenance/material-catalog?')){requested.push(key);return {data:mode==='ok'?response:mode==='empty'?{rows:[]}:mode==='unknown'?{rows:[{...exact,observedLaudusQuantity:null,stockReconciliationState:'source_unavailable'}],stockEvidenceAvailable:false}:mode==='invalid'?{rows:[null]}:undefined,error:mode==='error'?Error('synthetic 503'):null,isLoading:mode==='loading',mutate(){retries++}}}
  if(key==='/api/maintenance/viewer-context')return {data:{canCreateWorkOrder:authorized,canCreateEmergencyWorkOrder:false}};
  if(key==='/api/maintenance/equipment')return {data:{equipment:[]}};
  if(key==='/api/maintenance/assignees')return {data:{assignees:[]}};
  return {};
 }},
 'lucide-react':primitive,'sonner':{toast:{error(){},success(){throw Error('No real creation in this fixture')}}},
 '@/lib/maintenance/work-order-calendar-date.mjs':{chileTodayDateKey:()=> '2026-12-28'},
 '@/lib/maintenance/work-order-scope.mjs':{workOrderScopeViolation:()=>null},
 '@/lib/maintenance/material-catalog-contract':contract,
 '@/lib/maintenance/workshop-site-scope':{workshopSiteFromKnownLocation:()=>null,workshopSiteFromRoleTitle:()=>null},
 };
 for(const name of ['button','card','input','label','page-header','select','state-panel','textarea'])modules['@/components/ui/'+name]=primitive;
 const {CreateWorkOrder}=compile('components/maintenance/create-work-order.tsx',modules);
 return {draw(){cursor=0;refCursor=0;return CreateWorkOrder({locale:'es',dictionary})},setMode(v){mode=v},requested,get retries(){return retries}};
}
const input=(tree,id)=>treeNodes(tree).find(node=>node.props.id===id);
const click=(tree,matcher)=>treeNodes(tree).find(node=>(node.type==='button'||node.type==='Button')&&matcher(label(node),node.props))?.props.onClick();
test('actual OT form consumes the current API contract without warehouses and keeps the exact filter planned',()=>{
 const form=makeForm();let tree=form.draw();
 assert.equal(form.requested.length,0);
 input(tree,'material-search').props.onChange({target:{value:'filtro0169'}});
 tree=form.draw();
 assert.ok(form.requested.at(-1).endsWith('q=filtro0169'));
 assert.match(label(tree),/FILTRO0169/);
 assert.match(label(tree),/Referencia Laudus Central \(002\): 1 unid\./);
 assert.match(label(tree),/Disponibilidad física por confirmar/);
 assert.doesNotMatch(label(tree),/Stock libre:|1 disponibles|Sin stock/);
 input(tree,'material-qty').props.onChange({target:{value:'2'}});
 tree=form.draw();
 const result=treeNodes(tree).find(node=>node.type==='button'&&label(node).includes('FILTRO0169'));
 assert.ok(result);result.props.onClick();tree=form.draw();
 assert.match(label(tree),/Requerido: 2 unid\./);
 assert.equal(input(tree,'material-search').props.value,'');
 input(tree,'material-search').props.onChange({target:{value:'filtro0169'}});
 tree=form.draw();form.setMode('error');tree=form.draw();
 assert.match(label(tree),/No se pudo buscar el catálogo/);
 assert.match(label(tree),/Requerido: 2 unid\./);
 assert.doesNotMatch(label(tree),/Sin coincidencias/);
 click(tree,text=>text==='Reintentar búsqueda');assert.equal(form.retries,1);
 form.setMode('empty');tree=form.draw();assert.match(label(tree),/Sin coincidencias/);
 form.setMode('loading');tree=form.draw();assert.match(label(tree),/Buscando insumos/);
 form.setMode('invalid');tree=form.draw();assert.match(label(tree),/No se pudo buscar el catálogo/);
 form.setMode('unknown');tree=form.draw();assert.match(label(tree),/Referencia Laudus no disponible/);
 assert.match(label(tree),/Requerido: 2 unid\./);
});
test('catalog contract accepts zero and unknown as different reference values, never physical availability',()=>{
 const zero=contract.parseMaterialCatalog({rows:[{...exact,observedLaudusQuantity:0}]});
 assert.equal(zero.rows[0].observedLaudusQuantity,0);
 assert.match(contract.materialReferenceLabel(zero.rows[0]),/: 0 /);
 for(const stock of [null,undefined,'1',NaN]){
  const parsed=contract.parseMaterialCatalog({rows:[{...exact,observedLaudusQuantity:stock}]});
  assert.equal(parsed.rows[0].observedLaudusQuantity,null);
  assert.match(contract.materialReferenceLabel(parsed.rows[0]),/Sin referencia Laudus verificada/);
 }
 assert.equal(contract.parseMaterialCatalog({rows:[exact,exact]}).invalid,true);
 assert.equal(contract.parseMaterialCatalog({rows:[null]}).invalid,true);
 assert.equal(contract.parseMaterialCatalog({rows:[{...exact,stockReconciliationState:'review_identity_conflict'}]}).rows[0].observedLaudusQuantity,null);
});
test('a profile without planned-OT permission does not get a material search form',()=>{
 const form=makeForm({authorized:false});const tree=form.draw();
 assert.equal(input(tree,'material-search'),undefined);
 assert.equal(form.requested.length,0);
});
