import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileStockDay, buildDailyClosureHistory, summarizeMinasMonthToDate, summarizeStockPeriod } from '../lib/production/stock-reconciliation.mjs';
const date = '2025-01-02', previous = '2025-01-01';
const doc = { period_start: previous, period_end: date, source_file: 'fixture.xlsx', source_file_sha256: 'fixture' };
const row = (record_type, daily, extra={}) => ({record_type,source_row:1,source_sheet:'fixture',normalized_values:{unit:'t',cutoff:date,daily_actual_through_cutoff:daily,...extra}});
const fixture = () => [
 row('stock_week_extraction_peumo',{[date]:5}),row('stock_week_extraction_don_jaime',{[date]:3}),
 row('stock_week_transport_total',{[date]:8}),row('stock_week_consumption_plant',{[date]:-2}),
 row('stock_week_net_change',{[date]:6}),row('stock_plant_balance_snapshot',{[previous]:10,[date]:16}),
 row('stock_week_initial_balance_source',{}, {week_start:previous,value:7}),
];
test('both mines reconcile one shared source balance without certifying receipt',()=>{
 const x=reconcileStockDay(fixture(),doc,date);
 assert.equal(x.mines.length,2);assert.equal(x.balance.status,'source_balanced');
 assert.equal(x.balance.closingCalculated,16);assert.equal(x.balance.independentReceiptVerified,false);
});
test('duplicate or missing evidence is not treated as zero',()=>{
 const r=fixture();r.push(r[0]);
 const x=reconcileStockDay(r,doc,date);
 assert.equal(x.mines[0].dailyTons,null);assert.equal(x.balance.status,'pending_evidence');
});
test('mismatched stock is an exception',()=>{
 const r=fixture();r[5]=row('stock_plant_balance_snapshot',{[previous]:10,[date]:17});
 assert.equal(reconcileStockDay(r,doc,date).balance.status,'difference');
});
test('future dates and wrong unit never become historical evidence',()=>{
 const r=fixture();r[0]=row('stock_week_extraction_peumo',{[date]:5},{unit:'kg'});
 assert.equal(reconcileStockDay(r,doc,date).mines[0].dailyTons,null);
 assert.equal(reconcileStockDay(r,doc,'2025-01-03').balance.transport,null);
});
test('opening requires prior day or explicit opening of the same week',()=>{
 const r=fixture();r[5]=row('stock_plant_balance_snapshot',{[date]:16});
 assert.equal(reconcileStockDay(r,doc,date).balance.opening,null);
 assert.equal(reconcileStockDay(r,doc,previous).balance.opening,7);
});

test('multiple sheets share the engine and an opening adjustment is not consumption', () => {
  const cutoff = '2025-01-08';
  const week = (sheet, start, end, opening, closing) => {
    const types = [
      ['stock_week_extraction_peumo', 5], ['stock_week_extraction_don_jaime', 3],
      ['stock_week_transport_total', 8], ['stock_week_consumption_plant', -2],
      ['stock_week_net_change', 6], ['stock_plant_balance_snapshot', closing],
    ];
    return [
      ...types.map(([record_type,value])=>({record_type, source_sheet:sheet, source_row:1,
        normalized_values:{unit:'t',cutoff,week_start:start,daily_actual_through_cutoff:{[end]:value}}})),
      {record_type:'stock_week_initial_balance_source',source_sheet:sheet,source_row:2,
        normalized_values:{unit:'t',cutoff,week_start:start,value:opening,daily_actual_through_cutoff:{}}},
    ];
  };
  const previous = week('week-one','2025-01-01','2025-01-07',10,16);
  const next = week('week-two','2025-01-08','2025-01-08',14,20);
  const document = { period_start:'2025-01-01',period_end:cutoff,source_file:'fixture.xlsx',source_file_sha256:'fixture' };
  const result = reconcileStockDay([...previous,...next],document,cutoff);
  assert.deepEqual(result.dates,['2025-01-07','2025-01-08']);
  assert.equal(result.balance.status,'source_balanced');
  assert.equal(result.balance.consumption,2);
  assert.equal(result.balance.continuity.adjustment,-2);
  assert.equal(result.balance.continuity.requiresReview,true);
});
test('overlapping weekly evidence is not silently selected', () => {
  const rows = fixture();
  const overlapping = rows.map(row => ({...row,source_sheet:'other sheet'}));
  const result = reconcileStockDay([...rows,...overlapping],doc,date);
  assert.equal(result.balance.status,'pending_evidence');
  assert.equal(result.balance.transport,null);
});

test('history indexes the actual daily result without mistaking missing evidence for a match', () => {
  const rows = fixture();
  const history = buildDailyClosureHistory(rows,doc,[previous,date]);
  assert.equal(history.length,2);
  assert.equal(history[0].needsReview,true);
  assert.equal(history[1].status,'source_balanced');
  assert.equal(history[1].closingTons,16);
  assert.equal(history[1].needsReview,false);
});

test('period sums daily source rows and keeps unknown days and opening adjustments explicit',()=>{
  const r=fixture();const summary=summarizeStockPeriod(r,doc);
  assert.equal(summary.expectedDays,2);
  assert.equal(summary.balancedDays,1);
  assert.equal(summary.transportTons,null);
  assert.equal(summary.daily[1].transportedTons,8);
  assert.equal(summary.closingTons,16);
  assert.equal(summary.residualTons,null);
  assert.equal(summary.independentReceiptVerified,false);
});
test('complete period balances opening, consumption and adjustment separately',()=>{
  const r=fixture().map(row=>{
    if(row.record_type==='stock_week_initial_balance_source')return row;
    const current=row.normalized_values.daily_actual_through_cutoff;
    const previousValue={stock_week_extraction_peumo:2,stock_week_extraction_don_jaime:2,stock_week_transport_total:4,stock_week_consumption_plant:-1,stock_week_net_change:3,stock_plant_balance_snapshot:10}[row.record_type];
    return {...row,normalized_values:{...row.normalized_values,daily_actual_through_cutoff:{...current,[previous]:previousValue}}};
  });
  const s=summarizeStockPeriod(r,doc);
  assert.equal(s.expectedDays,2);assert.equal(s.balancedDays,2);assert.equal(s.transportTons,12);assert.equal(s.consumptionTons,3);assert.equal(s.residualTons,0);
});

test('tiny negative floating-point residual is canonical positive zero',()=>{
  const r=fixture().map(row=>row.record_type==='stock_plant_balance_snapshot'
    ? {...row,normalized_values:{...row.normalized_values,daily_actual_through_cutoff:{[previous]:10,[date]:16.000000000000004}}}:row);
  assert.equal(reconcileStockDay(r,doc,date).balance.deltas.stock,0);
});

test('evidence diagnostics identify each missing, duplicate, incompatible or invalid source without changing numeric truth',()=>{
 const rows=fixture()
  .filter(r=>r.record_type!=='stock_week_extraction_don_jaime')
  .map(r=>r.record_type==='stock_week_transport_total'?row(r.record_type,{[date]:-8}):
    r.record_type==='stock_week_consumption_plant'?row(r.record_type,{[date]:-2},{unit:'kg'}):
    r.record_type==='stock_plant_balance_snapshot'?row(r.record_type,{[date]:16}):r);
 rows.push({...rows.find(r=>r.record_type==='stock_week_extraction_peumo'),source_row:9});
 const result=reconcileStockDay(rows,doc,date);
 assert.deepEqual(result.balance.evidenceIssues.map(({field,code})=>[field,code]),[
  ['peumo','duplicate_row'],['don_jaime','missing_row'],['transport','invalid_value'],
  ['consumption','incompatible_row'],['opening','missing_value'],
 ]);
 assert.deepEqual(result.balance.evidenceIssues.find(r=>r.field==='transport'),{field:'transport',code:'invalid_value',sheet:'fixture',row:1});
 assert.equal(result.balance.deltas.transport,null);
 assert.equal(result.balance.closingCalculated,null);
 assert.equal(result.balance.independentReceiptVerified,false);
});

test('overlapping sheets explain why nothing is selected; a real zero is not flagged as missing',()=>{
 const rows=fixture();
 const overlapping=rows.map(r=>({...r,source_sheet:'other sheet'}));
 assert.deepEqual(reconcileStockDay([...rows,...overlapping],doc,date).balance.evidenceIssues,[
  {field:'closure',code:'overlapping_sheets',sheet:null,row:null,sheets:['fixture','other sheet']},
 ]);
 assert.equal(reconcileStockDay(rows,doc,'2025-01-03').balance.evidenceIssues[0].code,'outside_period');
 assert.equal(reconcileStockDay([],null,date).balance.evidenceIssues[0].code,'no_workbook');
 const zeros=rows.map(r=>r.record_type==='stock_week_transport_total'?row(r.record_type,{[date]:0}):r);
 const result=reconcileStockDay(zeros,doc,date);
 assert.equal(result.balance.transport,0);
 assert.equal(result.balance.evidenceIssues.some(issue=>issue.field==='transport'),false);
 assert.equal(result.balance.status,'difference');
 assert.equal(result.balance.independentReceiptVerified,false);
 assert.deepEqual(reconcileStockDay(rows,doc,date).balance.evidenceIssues,[]);
});


test('Minas month-to-date retains the workbook cutoff but does not include a later closing',()=>{
 const cutoff='2025-01-04';
 const document={...doc,period_end:cutoff};
 const rows=fixture().map(r=>({...r,normalized_values:{...r.normalized_values,cutoff,
   daily_actual_through_cutoff:{...r.normalized_values.daily_actual_through_cutoff,[cutoff]:999}}}));
 const summary=summarizeMinasMonthToDate(rows,document,date);
 assert.equal(summary.start,previous);
 assert.equal(summary.end,date);
 assert.equal(summary.sourceCutoff,cutoff);
 assert.equal(summary.expectedDays,2);
 assert.equal(summary.closingTons,16);
 assert.equal(summary.transportTons,null);
 assert.equal(summary.independentReceiptVerified,false);
 assert.ok(summary.exceptions.every(issue=>issue.date<=date));
 assert.equal(summarizeMinasMonthToDate(rows,document,'2025-02-01'),null);
 assert.equal(summarizeStockPeriod(rows,document,{start:'2024-12-31',end:date}).expectedDays,0);
});

test('Minas period excludes January in a February view and identifies days with no source input',()=>{
 const start='2025-01-30', cutoff='2025-02-04', feb='2025-02-02';
 const document={...doc,period_start:start,period_end:cutoff};
 const rows=fixture().map(r=>({...r,source_sheet:'febrero',normalized_values:{...r.normalized_values,week_start:feb,cutoff,
   daily_actual_through_cutoff:{[feb]:r.record_type==='stock_week_consumption_plant'?-2:6}}}));
 const summary=summarizeMinasMonthToDate(rows,document,feb);
 assert.equal(summary.start,'2025-02-01');
 assert.equal(summary.expectedDays,2);
 assert.equal(summary.peumoTons,null);
 assert.equal(summary.openingTons,null);
 assert.equal(summary.exceptions[0].date,'2025-02-01');
 assert.equal(summary.exceptions[0].status,'pending_evidence');
});
