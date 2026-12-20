import assert from 'node:assert/strict';
import test from 'node:test';
import {managementSnapshotCsv} from '../lib/gerencia/gantt-management-export.mjs';
import {buildGanttOperationalSnapshot} from '../lib/gerencia/gantt-operational-snapshot.mjs';

const day='2026-12-17';
const input={day,reviewer:'manager',tasks:[{
 id:'private-task-id',title:'private task title',assignee:'private full name',assignee_profile_id:'private-assignee',
 source_reference:'gantt-review:ot-overdue:2026-12-15',due_date:'2026-12-16',created_at:'2026-12-15T13:00:00Z',priority:'high',status:'blocked',
}],events:[
 {id:1,commitment_id:'private-task-id',status:'open',previous_status:null,created_at:'2026-12-15T13:00:00Z',actor_profile_id:'actor',resolution_note:null},
 {id:2,commitment_id:'private-task-id',status:'blocked',previous_status:'open',created_at:'2026-12-15T14:00:00Z',actor_profile_id:'actor',resolution_note:'private note'},
],receipts:[],verificationAvailable:false,schedule:[]};

test('consolidated export uses the current Chile week and keeps overlapping risks and recurrence separate',()=>{
 const data=buildGanttOperationalSnapshot(input);
 const csv=managementSnapshotCsv(data);
 assert.ok(csv.startsWith('\uFEFF'));
 assert.ok(csv.includes('"2026-12-17";"2026-12-14";"2026-12-17";"Desempeño semanal";"Total";"Compromisos exigibles";"1"'));
 assert.ok(csv.includes('"Riesgo actual";"Total";"Compromisos con señales (sin duplicar)";"1"'));
 assert.ok(csv.includes('"Riesgo actual";"Total";"Atender hoy";"1"'));
 assert.ok(csv.includes('"Recurrencia histórica";"Total";"Jornadas registradas"'));
 assert.ok(csv.includes('"N/D";"2026-12-17";"Cobertura documental";"Total";"Cobertura documental (%)";"N/D"'));
 assert.ok(csv.includes('"Desempeño semanal";"Total";"Cierres verificados";"N/D"'));
 assert.doesNotMatch(csv,/private|gantt-review|2026-12-20/);
});

test('a missing or mismatched cutoff cannot produce a current snapshot export',()=>{
 const data=buildGanttOperationalSnapshot({...input,tasks:[],events:[]});
 assert.equal(managementSnapshotCsv({...data,executiveRisk:undefined}),null);
 assert.equal(managementSnapshotCsv({...data,executiveRisk:{...data.executiveRisk,day:'2026-12-16'}}),null);
 assert.equal(managementSnapshotCsv({...data,weeks:data.weeks.slice(1)}),null);
 assert.equal(managementSnapshotCsv({...data,day:'2026-02-30'}),null);
});

test('CSV sanitizes formulas and quotes while keeping checked-document zero distinct from N/D',()=>{
 const data=buildGanttOperationalSnapshot({...input,tasks:[],events:[],verificationAvailable:true});
 data.weeks[0].modules[0].name='\t=SUM("A")';
 const csv=managementSnapshotCsv(data);
 assert.ok(csv.includes('"\'\t=SUM(""A"")"'));
 assert.ok(csv.includes('"Archivos comprobados al verificar";"0"'));
 assert.ok(csv.includes('"Cobertura documental (%)";"N/D"'));
 for(const row of csv.split('\r\n')) assert.equal(row.split(';').length>=8,true);
});
