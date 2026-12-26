const assert = require('node:assert/strict');
const CARGO='27500a27-2557-4952-8bdb-332732b18103';
const NAME='QA MOTIL - SOLO LECTURA';
const MODULES=['mant_operaciones','fin_compras'];
function assertDedicatedQaAccess(payload,expectedEmail){
  assert(payload && typeof payload==='object' && payload.isAdmin===false
    && payload.role==='viewer' && payload.hasCargo===true
    && payload.cargoId===CARGO && payload.cargoName===NAME
    && typeof payload.organizationId==='string' && payload.organizationId.length>0,
  'QA_DEDICATED_IDENTITY_REQUIRED');
  assert(typeof expectedEmail==='string' && expectedEmail.trim().length>0
    && typeof payload.user?.email==='string'
    && payload.user.email.trim().toLowerCase()===expectedEmail.trim().toLowerCase(),
    'QA_IDENTITY_EMAIL_MISMATCH');
  const access=payload.access;
  assert(access && typeof access==='object' && !Array.isArray(access)
    && MODULES.every(module=>access[module]==='LEC')
    && Object.entries(access).every(([module,level])=>MODULES.includes(module)?level==='LEC':level==='SR'),
    'QA_DEDICATED_SCOPE_MISMATCH');
}
module.exports={assertDedicatedQaAccess,CARGO,NAME};
