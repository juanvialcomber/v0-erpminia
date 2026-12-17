import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {parseVoucherFolio,voucherIsExpired} from '../lib/bodega/voucher-queue.mjs';

test('folio search accepts exact printed folios and preserves large positive identifiers without rounding',()=>{
 for(const value of ['42','VC-000042','vc-000042','  VC-42  '])assert.equal(parseVoucherFolio(value),'42');
 assert.equal(parseVoucherFolio('9223372036854775807'),'9223372036854775807');
 for(const value of ['','000','VC-0','-42','42.0','4e2','VC 42','9223372036854775808','92233720368547758070','42,43','42&qr=spoof',[42],42,null])
  assert.equal(parseVoucherFolio(value),null);
});

test('expiry moves only unfinished vouchers out of the active queue, at the server cutoff',()=>{
 const now='2026-12-17T16:00:00.000Z';
 for(const status of ['pending','approved']){
  assert.equal(voucherIsExpired(status,now,now),true);
  assert.equal(voucherIsExpired(status,'2026-12-17T15:59:59.999Z',now),true);
  assert.equal(voucherIsExpired(status,'2026-12-17T16:00:00.001Z',now),false);
 }
 for(const terminal of ['delivered','rejected','cancelled'])assert.equal(voucherIsExpired(terminal,'2026-12-01T16:00:00Z',now),false);
 assert.equal(voucherIsExpired('approved','invalid',now),false);
});

test('folio lookup uses the existing organization and requester scope and cannot also carry a QR',()=>{
 const route=readFileSync(new URL('../app/api/bodega/vales/route.ts',import.meta.url),'utf8');
 const ui=readFileSync(new URL('../app/dashboard/bodega/vales/page.tsx',import.meta.url),'utf8');
 assert.match(route,/warehouse_consumption_vouchers'\)\.select\('\*,warehouse_consumption_voucher_lines\(\*\)'\)\.eq\('organization_id', org\)/);
 assert.match(route,/if \(!access.can_approve && !access.can_deliver\) query = query.eq\('requested_by', context.userId\)/);
 assert.match(route,/folioValues.length!==1\|\|!folio\|\|params.has\('qr'\)/);
 assert.match(route,/if\(folio\)query=query\.eq\('folio',folio\);/);
 assert.match(ui,/v.status==='approved'&&!expired&&data.access.can_deliver/);
 assert.match(ui,/v.status==='pending'&&!expired&&data.access.can_approve/);
 assert.match(ui,/qr===v.qr_reference/);
});
