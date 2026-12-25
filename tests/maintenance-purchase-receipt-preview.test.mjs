import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('preview receipts require explicit warehouse and stable request id with no legacy fallback',()=>{
 for(const file of ['app/api/procurement/receipt-inbox/route.ts','app/api/procurement/workflow/route.ts']){
  const s=read(file);
  assert.match(s,/receiptQuantityError\(line\)/);
  assert.match(s,/process\.env\.VERCEL_ENV === 'preview'/);
  assert.match(s,/receiptPreview[\s\S]+warehouses/);
  assert.ok(s.indexOf("rpc('motil_purchase_receipt_preview_ready_v2'")<s.indexOf("rpc('motil_receive_purchase_order_preview_v2'"));
  assert.ok(s.indexOf("rpc('motil_receive_purchase_order_preview_v2'")<s.indexOf("rpc('receive_purchase_order'"));
  assert.match(s,/p_request_id: requestId/);assert.match(s,/p_warehouse_code: warehouseCode/);
  assert.match(s,/RECEIPT_RESULT_UNKNOWN/);
 }
 const sql=read('docs/production/sql/maintenance-purchase-receipt-v2.review.sql');
 assert.match(sql,/RECEIPT_LEGACY_BATCH_CONFLICT/);
 assert.match(sql,/WHEN 'purchase_receipt'/i);
 assert.doesNotMatch(sql,/DROP CONSTRAINT|UPDATE public\.maintenance_work_orders/i);
});
