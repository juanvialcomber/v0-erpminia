import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { receiptPendingQuantityText, receiptQuantityError } from '../lib/procurement/receipt-quantities.mjs';

test('receipt quantities remain exact in millionths without floating-point tolerance', () => {
  for (const [received, accepted, rejected] of [['0.25','0.25','0'],['1.5','1.25','0.25'],['2.75','2.75','0'],['0.000001','0.000001','0'],['0.3','0.1','0.2']]) {
    assert.equal(receiptQuantityError({quantity_received:received,quantity_accepted:accepted,quantity_rejected:rejected}), null);
  }
  for (const [received, accepted, rejected] of [['1','0.999999','0'],['0.0000001','0.0000001','0'],['1','2','-1'],['NaN','NaN','0'],['Infinity','Infinity','0'],['1e2','100','0'],['0','0','0']]) {
    assert.notEqual(receiptQuantityError({quantity_received:received,quantity_accepted:accepted,quantity_rejected:rejected}), null);
  }
});

test('both receipt endpoints share exact validation and both forms allow six decimals', async () => {
  for (const path of ['../app/api/procurement/receipt-inbox/route.ts','../app/api/procurement/workflow/route.ts']) {
    const s = await readFile(new URL(path, import.meta.url), 'utf8');
    assert.match(s, /receiptQuantityError\(line\)/);
    assert.doesNotMatch(s, /Math\.abs\(accepted \+ rejected - received\)/);
  }
  for (const path of ['../components/procurement/procurement-receipt-inbox.tsx','../components/procurement/progressive-procurement-workflow.tsx']) {
    const s = await readFile(new URL(path, import.meta.url), 'utf8');
    assert.match(s, /step="0\.000001"/);
    assert.match(s, /inputMode="decimal"/);
  }
});

test('migration preserves RPC ACL and fails closed on schema or function drift', async () => {
  const s = await readFile(new URL('../supabase/migrations/20261128154000_fix_decimal_purchase_receipts.sql', import.meta.url), 'utf8');
  assert.match(s, /public\.receive_purchase_order\(uuid,jsonb,text,uuid,text,text\)/);
  assert.match(s, /public\.receive_operational_order\(uuid,jsonb,text\)/);
  assert.match(s, /cast_count <> 3/);
  assert.match(s, /numeric_scale=6/);
  assert.match(s, /proacl IS DISTINCT FROM old_acl/);
  assert.match(s, /has_function_privilege\('authenticated'/);
  assert.match(s, /round\(accepted,6\)<>accepted/);
  assert.match(s, /round\(v_accepted,6\)<>v_accepted/);
});

test('the six fixed Compras regressions preserve exact receipt behavior', () => {
  const split = 'Aceptado y rechazado deben ser cantidades no negativas, con hasta seis decimales.';
  const received = 'Cada cantidad recibida debe ser positiva, con hasta seis decimales.';
  const line = (quantity_received, quantity_accepted, quantity_rejected) => ({
    quantity_received, quantity_accepted, quantity_rejected,
  });
  const cases = [
    [{ quantity_received: '1', quantity_rejected: '1' }, split],
    [line('1', null, '1'), split],
    [line('1', '0', '1'), null],
    [line(99999999999999, 99999999999999, 0), received],
    [line('99999999999999.000001', '99999999999999.000001', '0'), null],
    [line(1.000001, 1, 0.000001), null],
  ];
  for (const [input, expected] of cases) assert.equal(receiptQuantityError(input), expected, JSON.stringify(input));
});

test('the numeric boundary preserves safe decimals while exact strings support large quantities', () => {
  assert.equal(receiptQuantityError({ quantity_received: 8589934591.999999, quantity_accepted: 8589934591.999999 }), null);
  assert.notEqual(receiptQuantityError({ quantity_received: 8589934592, quantity_accepted: 8589934592 }), null);
  assert.equal(receiptQuantityError({ quantity_received: '8589934592.000001', quantity_accepted: '8589934592.000001' }), null);
  assert.notEqual(receiptQuantityError({ quantity_received: '8589934592', quantity_accepted: 8589934592 }), null);
});

test('receipt forms only prefill amounts computed from exact balances', async () => {
  assert.equal(receiptPendingQuantityText(0.3, 0.1), '0.2');
  assert.equal(receiptPendingQuantityText('99999999999999.000001', '99999999999999'), '0.000001');
  assert.equal(receiptPendingQuantityText(99999999999999, 0), null);
  assert.equal(receiptPendingQuantityText(1, 1), '0');
  for (const path of ['../components/procurement/procurement-receipt-inbox.tsx','../components/procurement/progressive-procurement-workflow.tsx']) {
    const s = await readFile(new URL(path, import.meta.url), 'utf8');
    assert.match(s, /receiptPendingQuantityText\(line\.quantity, line\.quantity_received\)/);
  }
  const progressive = await readFile(new URL('../components/procurement/progressive-procurement-workflow.tsx', import.meta.url), 'utf8');
  assert.match(progressive, /quantities\[line\.id\] = receiptPendingQuantityText\(line\.quantity, line\.quantity_received\) \?\? ''/);
});
