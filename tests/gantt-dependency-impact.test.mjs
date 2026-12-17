import test from 'node:test';
import assert from 'node:assert/strict';
import {ganttDevelopmentPlan} from '../lib/gerencia/gantt-development-plan.mjs';
import {buildDependencyIndex,dependencyImpact,strongestCrossAreaDependencies} from '../lib/gerencia/gantt-dependency-impact.mjs';

const task=(key,unit,dependsOn=[],priority='P1')=>({key,unit,dependsOn,priority});

test('a converging dependency is counted once and keeps a shortest reproducible route',()=>{
  const tasks=[
    task('A','minas'),task('B','minas',['A'],'P0'),task('C','planta',['A']),
    task('D','despacho',['C','B']),task('E','despacho',['D','A']),
    task('F','planta',['D']),task('G','legal'),
  ];
  const index=buildDependencyIndex(tasks);
  const impact=dependencyImpact(index,'A');
  assert.deepEqual(impact.upstream,[]);
  assert.equal(impact.directCount,3);
  assert.equal(impact.indirectCount,2);
  assert.equal(impact.crossAreaCount,4);
  assert.deepEqual(impact.otherAreas,['despacho','planta']);
  assert.deepEqual(impact.downstream.map(row=>[row.task.key,row.path,row.depth]),[
    ['B',['A','B'],1],['C',['A','C'],1],['E',['A','E'],1],['D',['A','B','D'],2],['F',['A','B','D','F'],3],
  ]);
  assert.deepEqual(dependencyImpact(buildDependencyIndex(tasks.toReversed()),'A').downstream,impact.downstream);
  assert.deepEqual(dependencyImpact(index,'G').downstream,[]);
  assert.equal(dependencyImpact(index,'unlisted'),null);
});

test('ambiguous graph data fails closed rather than treating missing work as unlinked',()=>{
  assert.throws(()=>buildDependencyIndex([task('A','minas'),task('A','minas')]),/Duplicate task key/);
  assert.throws(()=>buildDependencyIndex([task('A','minas',['missing'])]),/Unknown dependency/);
  assert.throws(()=>buildDependencyIndex([task('A','minas'),task('B','minas',['A','A'])]),/Duplicate dependency/);
  assert.throws(()=>buildDependencyIndex([task('A','minas',['A'])]),/Cyclic/);
  assert.throws(()=>buildDependencyIndex([task('A','minas'),task('B','bodega',['C']),task('C','compras',['B'])]),/Cyclic/);
});

test('the canonical Gantt traces Minas through Planta into Despacho, not unrelated purchasing',()=>{
  const index=buildDependencyIndex(ganttDevelopmentPlan);
  const impact=dependencyImpact(index,'MIN-02');
  assert.deepEqual(impact.upstream.map(row=>row.key),['MIN-01','INT-02']);
  assert.deepEqual(impact.downstream.filter(row=>row.depth===1).map(row=>row.task.key).sort(),['GEO-02','MIN-03','PLA-01']);
  const shipment=impact.downstream.find(row=>row.task.key==='DES-01');
  assert.equal(shipment.crossArea,true);
  assert.deepEqual(shipment.path,['MIN-02','PLA-01','PLA-02','DES-01']);
  assert.ok(!impact.downstream.some(row=>row.task.unit==='compras'));
  assert.equal(strongestCrossAreaDependencies(index)[0].root.key,'INT-01');
});
