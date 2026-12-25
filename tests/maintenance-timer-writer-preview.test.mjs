import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('preview timer writer capability is checked before all mutations',()=>{
 const timer=src('app/api/maintenance/work-orders/[id]/timer/route.ts'),change=src('app/api/maintenance/work-orders/[id]/switch/route.ts');
 for(const text of [timer,change]){
  assert.match(text,/motil_timer_writer_preview_ready_v1/);
  assert.match(text,/capability\.error \|\| capability\.data !== true/);
  assert.match(text,/TIMER_RECOVERY_REQUIRED/);
  assert.match(text,/42501/);
 }
 assert.ok(timer.indexOf("rpc('motil_timer_writer_preview_ready_v1'")<timer.indexOf("rpc('reconcile_stale_work_order_timer'"));
 assert.ok(timer.indexOf("rpc('motil_timer_writer_preview_ready_v1'")<timer.indexOf("rpc('update_work_order_timer'"));
 assert.ok(change.indexOf("rpc('motil_timer_writer_preview_ready_v1'")<change.indexOf("rpc('switch_work_order_timer'"));
});
