import test from 'node:test';
import assert from 'node:assert/strict';
import {buildEarlyWarningQueue} from '../lib/gerencia/gantt-early-warning.mjs';
const frozen=[
  {
    "args": [
      [
        {
          "id": "demo",
          "title": "Revisión",
          "module": "gerencia",
          "assignee": "Equipo",
          "status": "open",
          "priority": "normal",
          "dueDate": "2026-12-01"
        }
      ],
      "2026-11-30"
    ],
    "expected": [
      {
        "id": "demo",
        "title": "Revisión",
        "module": "gerencia",
        "assignee": "Equipo",
        "dueDate": "2026-12-01",
        "status": "open",
        "daysToDue": 1,
        "reasons": [
          "not_started"
        ],
        "level": "watch"
      }
    ],
    "baseline_fail": false
  },
  {
    "args": [
      [
        {
          "id": "demo",
          "title": "Revisión",
          "module": "gerencia",
          "assignee": "Equipo",
          "status": "open",
          "priority": "normal",
          "dueDate": "2026-12-01"
        }
      ],
      "2026-12-02"
    ],
    "expected": [],
    "baseline_fail": false
  },
  {
    "args": [
      [
        {
          "id": "demo",
          "title": "Revisión",
          "module": "gerencia",
          "assignee": "Equipo",
          "status": "open",
          "priority": "normal",
          "dueDate": "2026-12-08"
        }
      ],
      "2026-11-30"
    ],
    "expected": [],
    "baseline_fail": false
  },
  {
    "args": [
      [
        {
          "id": "demo",
          "title": "Revisión",
          "module": "gerencia",
          "assignee": "Equipo",
          "status": "open",
          "priority": "normal",
          "dueDate": "2026-11-31"
        }
      ],
      "2026-11-30"
    ],
    "expected": [],
    "baseline_fail": true
  },
  {
    "args": [
      [
        {
          "id": "demo",
          "title": "Revisión",
          "module": "gerencia",
          "assignee": "Equipo",
          "status": "open",
          "priority": "normal",
          "dueDate": "2026-12-01"
        }
      ],
      "2026-11-31"
    ],
    "expected": [],
    "baseline_fail": true
  }
];
for(const [i,p] of frozen.entries()){
  test('preserves frozen warning case '+(i+1),()=>assert.deepEqual(buildEarlyWarningQueue(...p.args),p.expected));
}
const row=frozen[0].args[0][0];
const notStarted=(dueDate)=>[{...frozen[0].expected[0],dueDate}];
test('retains the exact extended year case reported by Qalito',()=>{
  assert.deepEqual(buildEarlyWarningQueue([{...row,dueDate:'+002026-12-01'}],'2026-11-30'),notStarted('+002026-12-01'));
  assert.deepEqual(buildEarlyWarningQueue([row],'+002026-11-30'),frozen[0].expected);
});
test('rejects invalid extended dates but retains valid leap days and signed years',()=>{
  assert.deepEqual(buildEarlyWarningQueue([{...row,dueDate:'+002026-11-31'}],'2026-11-30'),[]);
  assert.deepEqual(buildEarlyWarningQueue([row],'+002026-11-31'),[]);
  assert.deepEqual(buildEarlyWarningQueue([{...row,dueDate:'2027-02-29'}],'2027-02-28'),[]);
  assert.deepEqual(buildEarlyWarningQueue([{...row,dueDate:'2028-02-29'}],'2028-02-28'),notStarted('2028-02-29'));
  assert.deepEqual(buildEarlyWarningQueue([{...row,dueDate:'+010000-01-01'}],'9999-12-31'),notStarted('+010000-01-01'));
  assert.deepEqual(buildEarlyWarningQueue([{...row,dueDate:'0000-01-01'}],'-000001-12-31'),notStarted('0000-01-01'));
});
test('invalid optional dates do not add warning reasons or suppress valid reasons',()=>{
  const item={...row,status:'in_progress',priority:'high',dueDate:'2026-12-02',lastStatusChangeDay:'2026-11-31',lastPostponedDay:'2026-11-31'};
  assert.deepEqual(buildEarlyWarningQueue([item],'2026-12-01')[0].reasons,['high_priority']);
});
