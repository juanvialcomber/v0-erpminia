import test from 'node:test';
import assert from 'node:assert/strict';
import {sharedProjectId,sharedProjectHref,projectEvidenceHref,visibleProjectRows} from '../lib/project-control/project-review-links.mjs';

const id='12345678-1234-1234-1234-123456789abc';
test('engineering and finance use the same exact project ID but their own portfolio routes',()=>{
  assert.equal(sharedProjectHref('engineering',id),'/dashboard/ingenieria/proyectos?project='+id+'#cartera-compartida');
  assert.equal(sharedProjectHref('finance',id.toUpperCase()),'/dashboard/finanzas?project='+id+'#cartera-compartida');
  assert.equal(sharedProjectHref('legal',id),'/dashboard/legal?project='+id+'#cartera-compartida');
  assert.equal(sharedProjectHref('constructor',id),null);
});
test('suggested invoices and POs use finance reconciliation with exact ID and no inferred period',()=>{
  assert.equal(projectEvidenceHref('invoice',id),'/dashboard/finanzas/conciliacion-proyectos?project='+id+'&fuente=invoice');
  assert.equal(projectEvidenceHref('order',id),'/dashboard/finanzas/conciliacion-proyectos?project='+id+'&fuente=order');
  assert.equal(projectEvidenceHref('order','29503'),null);
  assert.equal(projectEvidenceHref('accounting',id),null);
  assert.equal(sharedProjectId('------------------------------------'),null);
});
test('selection does not fall back to another project with the same name',()=>{
  const first={id:'12345678-1234-1234-1234-123456789abd',name:'Mismo nombre'};
  const target={id,name:'Mismo nombre'};
  assert.deepEqual(visibleProjectRows([first,target],id.toUpperCase()),[target]);
  assert.deepEqual(visibleProjectRows([first],id),[]);
  assert.deepEqual(visibleProjectRows([first,target],null),[first,target]);
});
