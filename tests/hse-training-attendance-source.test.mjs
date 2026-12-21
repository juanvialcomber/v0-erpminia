import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseTrainingAttendance as parse,trainingAttendanceLabel as label, parseTrainingStatus as status, trainingImportPatch as patch} from '../lib/hse/training-attendance.mjs';
test('no reported attendees is distinct from an explicit zero; invalid counts fail',()=>{
 assert.equal(parse(''),null);
 assert.equal(parse(undefined),null);
 assert.equal(parse('0'),0);
 assert.equal(parse(9),9);
 for(const value of [-1,1.5,{},'texto',2147483648])assert.throws(()=>parse(value),/entero/);
});
test('planned, reported, canceled, and missing attendance remain separate',()=>{
 assert.equal(label('planificada',8),'8 previstos');
 assert.equal(label('realizada',8),'8 informados');
 assert.equal(label('realizada',null),'Sin dato');
 assert.equal(label('cancelada',8),'No aplica');
 assert.equal(label('otro',8),'Por verificar');
});
test('list exposes source failure and forms/imports prevent blank-to-zero writes',()=>{
 const ui=readFileSync(new URL('../app/dashboard/sostenibilidad/prevencion-riesgos/capacitaciones/page.tsx',import.meta.url),'utf8');
 const api=readFileSync(new URL('../app/api/sostenibilidad/capacitaciones/route.ts',import.meta.url),'utf8');
 assert.match(ui,/trainingAttendanceLabel\(cap.estado, cap.cantidad_asistentes\)/);
 assert.match(ui,/Duración informada de sesiones realizadas/);
 assert.match(ui,/cantidad_asistentes: ''/);
 assert.match(api,/parseTrainingAttendance\(body.cantidad_asistentes\)/);
 assert.match(api,/parseTrainingAttendance\(values\[columns.cantidad_asistentes\]\)/);
 assert.match(api,/status: 503/);
 assert.match(api,/trainingImportPatch\(row.estado,row.cantidad_asistentes,existing.estado\)/);
 assert.doesNotMatch(api,/cantidad_asistentes: Number\([^\n]*\|\| 0\)/);
});

test('incomplete imports preserve state and recorded attendance; real transitions do not carry forecasts',()=>{
 for(const v of [undefined,null,'','""'])assert.equal(status(v),null);
 assert.throws(()=>status('realizda'),/Estado/);
 assert.deepEqual(patch(null,null,'realizada'),{});
 assert.deepEqual(patch(status('realizada'),null,'realizada'),{estado:'realizada'});
 assert.deepEqual(patch(status('realizada'),null,'planeada'),{estado:'realizada',cantidad_asistentes:null});
 assert.deepEqual(patch(null,0,'realizada'),{cantidad_asistentes:0});
});
