import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {legalProjectContractPreview,LEGAL_PROJECT_LINK_LIMIT} from '../lib/project-control/legal-project-contracts.mjs';
const id='12345678-1234-1234-1234-123456789abc',orphan='12345678-1234-1234-1234-123456789abd';
const link={contract_id:id,source_reference:' Acta 4 '};
const contract={id,contract_number:'LC-2026-44',title:'Contrato de prueba',status:'active',end_date:'2027-06-01',file_url:'https://example.test/private-contract',paid_amount:'100',contract_value:'1000'};
test('Legal projection exposes the contractual reference but no file URL, value or payment',()=>{
  assert.deepEqual(legalProjectContractPreview([link],1,[contract]),{
    total:1,truncated:false,unverified:0,rows:[{id,number:'LC-2026-44',title:'Contrato de prueba',status:'active',endDate:'2027-06-01',reference:'Acta 4',hasFile:true}],
  });
});
test('missing, ambiguous and truncated contract coverage do not invent a match',()=>{
  assert.deepEqual(legalProjectContractPreview([{...link,contract_id:orphan}],1,[contract]),{total:1,truncated:false,unverified:1,rows:[]});
  assert.equal(legalProjectContractPreview([link],1,[contract,contract]).unverified,1);
  assert.equal(legalProjectContractPreview(Array(LEGAL_PROJECT_LINK_LIMIT).fill(link),35,[contract]).truncated,true);
  assert.throws(()=>legalProjectContractPreview([link],35,[contract]),/Cobertura/);
});
test('the only new read is gated by existing Legal portfolio role and exact project plus organization',()=>{
  const s=readFileSync('app/api/project-control/portfolio/route.ts','utf8');
  assert.match(s,/if\(data.area!=='legal'\).*status:403/);
  assert.match(s,/sharedProjectId\(legalIds\[0\]\)/);
  assert.match(s,/\.eq\('organization_id',org\)\.eq\('project_id',project\)/);
  assert.match(s,/\.eq\('organization_id',org\)\.in\('id',ids\)/);
  assert.doesNotMatch(s,/paid_amount|contract_value|\.(insert|update|upsert|delete)\(/);
});
