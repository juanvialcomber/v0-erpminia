import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {managementProfile} from '../lib/dashboard/management-profile.mjs';
import {generalManagementAreaLinks} from '../lib/dashboard/general-management.mjs';

const manager={ready:true,userId:'test',organizationId:'test-org',hasCargo:true,cargoId:'test-cargo',cargoName:'Gerente General',role:'viewer',isAdmin:false,fullName:'QA',getLevel:key=>['prod_operaciones','prod_quimica','sos_medio_ambiente'].includes(key)?'LEC':'SR'};
test('the exact three LEC produce three read-only links, no unrelated access',()=>{
  const model=managementProfile(manager);
  assert.equal(model.available,3); assert.equal(model.rows.length,8);
  assert.deepEqual(model.rows.filter(x=>x.href).map(x=>[x.key,x.permission]),[['mining','read'],['chemistry','read'],['environment','read']]);
  assert.deepEqual(generalManagementAreaLinks(()=>false),[]);
});
test('environment route denies before data access, read permits LEC while mutations require ED',()=>{
  const code=readFileSync('app/api/sostenibilidad/medio-ambiente/route.ts','utf8');
  for(const [method,requireWrite] of [['GET',false],['POST',true],['DELETE',true]]) {
    const body=code.slice(code.indexOf('export async function '+method+'('));
    const guard=body.indexOf('requireModuleAccess(request, MODULE_KEYS.SOS_MEDIO_AMBIENTE, '+requireWrite+')');
    const stop=body.indexOf('if (!access.authorized) return access.response;');
    const context=body.indexOf('getSustainabilityContext(request)');
    assert.ok(guard>=0&&stop>guard&&context>stop);
  }
  assert.match(code,/No se pudieron cargar los registros ambientales.*status: 500/);
});
test('viewer UI hides all environmental record mutations and fails closed on missing permissions',()=>{
  const page=readFileSync('app/dashboard/sostenibilidad/medio-ambiente/page.tsx','utf8');
  const importPage=readFileSync('app/dashboard/sostenibilidad/medio-ambiente/importar/page.tsx','utf8');
  assert.match(page,/access\.canEdit\('sos_medio_ambiente'\)/);
  assert.match(page,/canWrite && activeTab === 'registros'/);
  assert.match(page,/if \(!canWrite \|\| !selected\?\.id\) return/);
  assert.match(page,/if \(!canWrite\) return;/);
  assert.match(importPage,/if \(!canWrite\) return <p role="alert">/);
});
test('search exposes only the precise modules of the active matrix',()=>{
  const source=readFileSync('components/layout/global-search.tsx','utf8');
  assert.match(source,/label: 'Química'.*moduleKey: 'prod_quimica'/);
  assert.match(source,/label: 'Medio Ambiente'.*moduleKey: 'sos_medio_ambiente'/);
  assert.match(source,/item\.moduleKey === 'sos_medio_ambiente'\) return ready && canView\(item\.moduleKey\)/);
});
