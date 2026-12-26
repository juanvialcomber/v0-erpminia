import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {managementNavigation,managementProfile,MANAGEMENT_PROFILE_HREF} from '../lib/dashboard/management-profile.mjs';

const manager={ready:true,hasCargo:true,cargoId:'cargo',cargoName:'Gerenta General',userId:'me',organizationId:'org',
  isAdmin:false,role:'viewer',fullName:'Cuenta QA',getLevel:key=>({fin_finanzas:'LEC',fin_compras:'ED',mant_operaciones:'ED',mant_gerencial:'LEC',legal_eecc:'LEC'})[key]??'SR'};

test('the active manager returns from a module and the exact page is marked current',()=>{
  assert.deepEqual(managementNavigation(manager,'/dashboard/bodega'),{mode:'general_manager',overviewActive:false,profileActive:false});
  assert.equal(managementNavigation(manager,'/dashboard').overviewActive,true);
  assert.equal(managementNavigation(manager,'/dashboard/gerencia').overviewActive,true);
  const profile=managementNavigation(manager,MANAGEMENT_PROFILE_HREF);
  assert.equal(profile.overviewActive,false);
  assert.equal(profile.profileActive,true);
  assert.equal(managementNavigation(manager,'/dashboard/gerencia/avance-gantt').overviewActive,false);
});

test('view modes and levels reflect only the current profile and existing module grants',()=>{
  const p=managementProfile(manager);
  assert.equal(p.available,4);
  assert.equal(p.rows.length,8);
  assert.deepEqual(p.rows.map(row=>row.permission),['read','edit','unavailable','mixed','unavailable','unavailable','unavailable','read']);
  assert.equal(p.rows.find(row=>row.key==='warehouse').href,null);
  assert.equal(p.rows.find(row=>row.key==='legal').href,'/dashboard/legal/contratistas-documentos');
  assert.equal(managementProfile({...manager,getLevel:key=>key==='legal_contratos'?'ED':'SR'}).rows.find(row=>row.key==='legal').href,null);
  const admin={...manager,cargoName:'Todos los cargos',role:'admin',isAdmin:true,getLevel:()=>'ED'};
  assert.equal(managementProfile(admin).mode,'admin_review');
  assert.equal(managementProfile(admin).rows.every(row=>row.permission==='admin'),true);
  assert.equal(managementNavigation(admin,'/dashboard').overviewActive,false);
});

test('stale, unverified, unrelated or forged identities do not get the navigation or profile',()=>{
  for(const patch of [{ready:false},{hasCargo:false},{organizationId:null},{userId:null},{cargoId:null},
    {cargoName:'Gerente de Finanzas'},{cargoName:'Gerente de Operaciones',role:'manager'},
    {cargoName:'Gerente de Operaciones',isAdmin:true,role:'viewer'}]){
    const account={...manager,...patch};
    assert.equal(managementNavigation(account,'/dashboard/gerencia'),null);
    assert.equal(managementProfile(account),null);
  }
});

test('the new profile reads the existing access hook without writes or new business permissions',()=>{
  const profile=readFileSync('components/dashboard/management-profile-page.tsx','utf8');
  assert.match(profile,/const access = useModuleAccess\(\)/);
  assert.match(profile,/No estás viendo el perfil de otra persona/);
  assert.match(profile,/no da permiso automático para aprobar o pagar/);
  assert.doesNotMatch(profile,/fetch\(|method:|role_matrix|gantt/i);
  const nav=readFileSync('components/layout/sidebar.tsx','utf8');
  assert.match(nav,/executiveHome&&item.itemKey==='home'/);
  assert.match(nav,/<ManagementNavLinks access=\{moduleAccess\}/);
  const home=readFileSync('components/dashboard/general-management-home.tsx','utf8');
  assert.match(home,/href="#gerencia-intervencion"/);
  assert.match(home,/href=\{MANAGEMENT_PROFILE_HREF\}/);
});

test('the management bell points to the personal agenda while retaining ordinary messages',()=>{
  const header=readFileSync('components/layout/header.tsx','utf8');
  const bell=readFileSync('components/messages/message-notifications.tsx','utf8');
  assert.match(header,/showGanttCommitments=\{moduleAccess.ready&&!executiveNotifications\}/);
  assert.match(header,/showManagementAgenda=\{executiveNotifications\}/);
  assert.match(bell,/showGanttCommitments\?'\/api\/actions\/gantt-notifications':null/);
  assert.match(bell,/href=\{MANAGEMENT_AGENDA_HREF\}/);
  assert.match(bell,/href="\/dashboard\/mensajes"/);
});
