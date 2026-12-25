import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {canExportPendingAssays,pendingAssaysExport} from '../lib/production/pending-assays-export.mjs';

const header='"Período desde";"Corte de datos";"Fecha de operación";"Turno";"Estado";"Archivo fuente";"Fila fuente";"ID turno"';
const period={periodStart:'2026-12-01',dataThrough:'2026-12-19'};
const a={plantShiftId:'turno-a',operationDate:'2026-12-02',shiftCode:'A',state:'pending',sourceFile:'Química; "Planta".xlsx',sourceRow:12};
const b={plantShiftId:'turno-b',operationDate:'2026-12-01',shiftCode:null,state:'incomplete',sourceFile:null,sourceRow:null};
const input=(pending=[a,b])=>({data:{period,pending},view:'process',isLoading:false,error:undefined});
const prefix='"2026-12-01";"2026-12-19";';

test('one CSV line per displayed row, original order, exact date range and source identity',()=>{
  const file=pendingAssaysExport(input());
  assert.equal(file.filename,'ensayos-pendientes-2026-12-01-al-2026-12-19.csv');
  assert.equal(file.csv,['\uFEFF'+header,prefix+'"2026-12-02";"A";"pending";"Química; ""Planta"".xlsx";12;"turno-a"',prefix+'"2026-12-01";"";"incomplete";"";"";"turno-b"',''].join('\r\n'));
  assert.equal(canExportPendingAssays(input()),true);
});

test('unknowns are blank, zero is explicit; embedded CR LF and delimiters remain quoted',()=>{
  const {csv}=pendingAssaysExport(input([{...a,sourceFile:'hoja;\r\n"dos"',sourceRow:0},b]));
  assert.ok(csv.includes('"hoja;\r\n""dos""";0;"turno-a"'));
  assert.ok(csv.includes(';"incomplete";"";"";"turno-b"'));
});

test('all spreadsheet formula prefixes and leading whitespace are neutralized',()=>{
  for(const payload of ['=SUM(A1)','+1','-1','@x',' \t=1','\r=1','\n=1','\ttext','\uFEFF=1','＝1','＋1','－1','＠x']){
    const {csv}=pendingAssaysExport(input([{...a,sourceFile:payload,shiftCode:payload,state:payload,plantShiftId:payload}]));
    const escaped='"'+"'"+payload.replaceAll('"','""')+'"';
    assert.ok(csv.includes(escaped+';'+escaped+';'+escaped+';12;'+escaped),payload);
  }
});

test('loading, stale error, historical, missing period, empty and invalid range never export',()=>{
  for(const candidate of [
    {...input(),view:'historical'}, {...input(),isLoading:true}, {...input(),error:new Error('offline')},
    {...input(),data:undefined}, {...input(),data:{period:null,pending:[a]}}, input([]),
    {...input(),data:{period:{...period,dataThrough:'2026-02-30'},pending:[a]}},
    {...input(),data:{period:{...period,dataThrough:'2026-11-30'},pending:[a]}},
  ]){
    assert.equal(canExportPendingAssays(candidate),false);
    assert.equal(pendingAssaysExport(candidate),null);
  }
});

test('browser action reads the same data and introduces no API or SWR request',async()=>{
  const ui=await readFile(new URL('../components/production/chemistry-dashboard.tsx',import.meta.url),'utf8');
  assert.match(ui,/const exportInput=\{data,view,isLoading,error\}/);
  assert.match(ui,/const file=pendingAssaysExport\(exportInput\)/);
  assert.match(ui,/if\(!file\)return/);
  assert.match(ui,/\{canExport\?<Button type="button"[^>]+onClick=\{downloadPending\}/);
  assert.match(ui,/data\.pending\.map\(r=>/);
  assert.match(ui,/link\.download=file\.filename/);
  assert.match(ui,/URL\.revokeObjectURL\(url\)/);
  assert.equal([...ui.matchAll(/\bfetch\(/g)].length,1);
  assert.equal([...ui.matchAll(/\buseSWR<Data>\(/g)].length,1);
  assert.equal([...ui.matchAll(/Descargar CSV/g)].length,1);
});
