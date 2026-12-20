import test from 'node:test';
import assert from 'node:assert/strict';
import {buildExecutiveRisk,executiveRiskTargets} from '../lib/gerencia/gantt-executive-risk.mjs';

const day='2026-12-17';
const row=(id,module)=>({id,module});
const period=(entries=[],trackedDays=0)=>[{days:28,from:'2026-11-20',to:day,trackedDays,entries}];
const performance={day,summary:{total:5,completed:1},correctivePriority:[],queue:[],riskQueue:[]};

test('deduplicates the same commitment across signals, keeping historical indicators a separate unit',()=>{
  const a=row('a','mantenimiento'),b=row('b','legal'),c=row('c','bodega'),d=row('d','rrhh');
  const overview=buildExecutiveRisk({...performance,correctivePriority:[{...a,tier:'today'},{...b,tier:'review'},{...d,tier:'followup'}],
    queue:[a,c,a],riskQueue:[b]},[a],period([
    {code:'ot-overdue',module:'mantenimiento',evidenceDays:['2026-12-17','2026-12-16']},
    {code:'training-overdue',module:'hse',evidenceDays:['2026-12-15','2026-12-13']},
    {code:'contract-file',module:'legal',evidenceDays:['2026-12-16','2026-12-16']},
  ],4));
  assert.equal(overview.activeCount,4);
  assert.deepEqual(overview.total,{commitments:3,today:1,overdue:2,upcoming:1,persistent:1,recurring:2});
  assert.deepEqual(overview.areas.map(x=>[x.key,x.commitments,x.recurring]),[
    ['mantenimiento',1,1],['bodega',1,0],['legal',1,0],['hse',0,1],
  ]);
  assert.deepEqual(overview.recurrence,{days:28,from:'2026-11-20',trackedDays:4});
});

test('keeps exact cutoff, rejects inconsistent area or missing source coverage, and supports an empty complete snapshot',()=>{
  assert.throws(()=>buildExecutiveRisk(performance,[],[]),/Missing recurrence/);
  assert.throws(()=>buildExecutiveRisk({...performance,queue:[row('a','legal')],riskQueue:[row('a','bodega')]},[],period()),/Inconsistent risk area/);
  assert.throws(()=>buildExecutiveRisk({...performance,summary:{total:1,completed:1},queue:[row('a','legal')]},[],period()),/exceed active/);
  const empty=buildExecutiveRisk({...performance,summary:{total:1,completed:1}},[],period());
  assert.equal(empty.activeCount,0);
  assert.equal(empty.total.commitments,0);
  assert.deepEqual(empty.areas,[]);
  assert.equal(new Set(Object.values(executiveRiskTargets)).size,5);
});
