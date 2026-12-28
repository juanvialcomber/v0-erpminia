import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { budgetCostControl,budgetCostMonths,historicalDepartmentCosts } from '../lib/finance/budget-cost-control.mjs';

const names=['Costo minas','Costo geología','Costo planta','Costo flete y manejo venta directa','Costo mantención (equipos móviles y estacionarios)','Costo bodega / abastecimiento','Costo PRYMA','Otros costos operacionales','Total gastos de administración'];
const c=(address,value,rawNumber=null,formula=null,error=false)=>({address,value,rawNumber,formula,error});
const sheet=(name,amount=null)=>({name,cells:[
 c('B12','Concepto'),c('C12','Unidad'),...budgetCostMonths.map((month,i)=>c('DEFGHIJKLMNO'[i]+'12',month.label)),
 ...names.flatMap((name,i)=>[c('B'+(207+i),name),c('C'+(207+i),'US$')]),
 ...(amount===null?[]:[c('D207',String(amount),amount)])
]});
const book=(plan,real)=>({sheets:[plan,real]});
const p='Ppto Original 2027',a='Real 2027';
test('template formulas with blank inputs and future real are not zero or a signed variance',()=>{
 const plan=sheet(p),real=sheet(a);
 plan.cells.push(c('D207','-',0,'D115'));real.cells.push(c('D207','-',0,'D115'));
 const result=budgetCostControl(book(plan,real),1,'2026-12-28');
 assert.equal(result.monthState,'future');assert.equal(result.rows.length,9);
 assert.equal(result.completeBudget,0);assert.equal(result.completeActual,0);assert.equal(result.comparable,0);
 assert.equal(result.rows[0].budget,null);assert.equal(result.rows[0].gap,null);
});
test('same month direct numeric inputs compare, including explicit zero',()=>{
 const result=budgetCostControl(book(sheet(p,100),sheet(a,130)),1,'2027-02-01');
 assert.equal(result.rows[0].gap,30);assert.equal(result.rows[0].percent,130);
 const zero=budgetCostControl(book(sheet(p,0),sheet(a,30)),1,'2027-02-01');
 assert.equal(zero.rows[0].gap,30);assert.equal(zero.rows[0].percent,null);
 assert.equal(budgetCostControl(book(sheet(p,0),sheet(a,0)),1,'2027-02-01').rows[0].gap,0);
 assert.equal(budgetCostControl(book(sheet(p,100),sheet(a,130)),1,'2027-01-10').rows[0].gap,null);
 assert.equal(budgetCostControl(book(sheet(p,100),sheet(a,130)),1,'2026-12-28').rows[0].actual,null);
});
test('formula caches must match complete numeric same-month inputs, never an empty or stale cache',()=>{
 const p1=sheet(p),a1=sheet(a,40);
 p1.cells.push(c('D207','30',30,'D115+D116'),c('D115','10',10),c('D116','20',20));
 assert.equal(budgetCostControl(book(p1,a1),1,'2027-02-01').rows[0].gap,10);
 p1.cells.find(x=>x.address==='D115').rawNumber=15;
 assert.equal(budgetCostControl(book(p1,a1),1,'2027-02-01').rows[0].budget,null);
 p1.cells.find(x=>x.address==='D207').formula='D207';
 assert.equal(budgetCostControl(book(p1,a1),1,'2027-02-01').rows[0].gap,null);
});
test('layout, duplicated rows or mixed currency fail closed',()=>{
 const plan=sheet(p,100),real=sheet(a,130);
 real.cells.find(x=>x.address==='C207').value='CLP';
 assert.equal(budgetCostControl(book(plan,real),1,'2027-02-01').rows[0].gap,null);
 plan.cells.push(c('B300','Costo minas'),c('C300','US$'),c('D300','7',7));
 assert.equal(budgetCostControl(book(plan,real),1,'2027-02-01').rows[0].budget,null);
 real.cells.find(x=>x.address==='D12').value='Ene 2026';
 assert.equal(budgetCostControl(book(plan,real),1,'2027-02-01').layout,'unverified');
});
test('historical monthly CLP costs use the five distinct groups with no sales or mine subtotal double count',()=>{
 const codes=['cost_administration_including_sales','cost_plant','cost_peumo','cost_don_jaime','cost_exploration','cost_total_management','cost_sales','cost_mines'];
 const actual=[193934229,538415379,315231545,282247430,131008194,1460836777,1415930,597478975];
 const metrics=codes.map((code,i)=>({id:String(i),code,domain:'finance',unit:'CLP',sheet:'COMPARATIVO',period:'2026-07-01',provisional:false,value:actual[i]}));
 const source={document:{source_file:'fixture.xlsx'},metrics};
 const report=historicalDepartmentCosts(source);
 assert.equal(report.total,1460836777);assert.equal(report.rows.length,5);assert.equal(report.reconciled,true);
 assert.equal(report.period,'2026-07-01');assert.equal(report.rows.reduce((sum,r)=>sum+r.value,0),report.total);
 const mismatch=historicalDepartmentCosts({...source,metrics:metrics.map(m=>m.code==='cost_plant'?{...m,unit:'US$'}:m)});
 assert.equal(mismatch.rows[1].value,null);assert.equal(mismatch.reconciled,false);
});
test('Gerencia uses existing finance guard and workbook read access, never annual 2027 as budget for July 2026',()=>{
 const ui=readFileSync('components/dashboard/gerencia-cost-control.tsx','utf8');
 const parent=readFileSync('components/dashboard/general-management-home.tsx','utf8');
 const route=readFileSync('app/api/project-control/canonical-workbooks/route.ts','utf8');
 assert.match(parent,/financeAllowed=\{access\.canView\('fin_finanzas'\)\}/);
 assert.match(ui,/useSWR\(financeAllowed\?/);
 assert.match(ui,/no ejecución actual ni comparativo con 2027/);
 assert.match(route,/budget_workbook_read_access_v1/);assert.match(route,/rawNumber: cell\.t === 'n'/);
});
