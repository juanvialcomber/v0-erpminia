import test from 'node:test'
import assert from 'node:assert/strict'
import { operationDay, operationLink, shiftCases, movementPages, addReportedTons } from '../lib/production/operation-day.mjs'

test('operation dates round trip across modules and reject invalid or duplicate dates', () => {
  for (const area of ['minas', 'planta-metalurgia', 'transporte-mineral']) {
    const path = operationLink('2024-02-29', area)
    assert.equal(path, '/dashboard/produccion/' + area + '?date=2024-02-29')
    assert.equal(operationDay(new URL(path, 'https://example.org').search), '2024-02-29')
  }
  assert.equal(operationDay('?date=2026-02-29'), '')
  assert.equal(operationDay('?date=2026-01-01&date=2026-01-02'), '')
})

test('plant evidence never substitutes a different day and unresolved cases stay reachable', () => {
  const rows = [{operationDate:'2026-12-01'}, {operationDate:null}, {operationDate:'2026-12-02',status:'missing_identity'}]
  assert.deepEqual(shiftCases(rows, '2026-12-01', 'day'), [rows[0]])
  assert.deepEqual(shiftCases(rows, '2026-12-03', 'day'), [])
  assert.deepEqual(shiftCases(rows, '', 'unresolved'), rows.slice(1))
  assert.deepEqual(shiftCases(rows, '', 'all'), rows)
})

test('a missing weight invalidates the group total while a reported zero stays zero', () => {
  assert.equal([1,0,2].reduce(addReportedTons,0), 3)
  assert.equal([0].reduce(addReportedTons,0), 0)
  for (const missing of [null,undefined,NaN,Infinity,'']) assert.equal([5,missing,7].reduce(addReportedTons,0), null)
})

test('transport reads complete pages once and rejects duplicated, partial or changing results', async () => {
  const rows = Array.from({length:501}, (_,i)=>({id:String(i)}))
  const page = async (start,end) => ({data:rows.slice(start,end+1),count:rows.length,error:null})
  assert.deepEqual(await movementPages(page), rows)
  for (const change of [{data:[]},{data:[rows[0]]},{count:502},{error:true},{count:null}]) {
    assert.equal(await movementPages(async (start,end)=>({...await page(start,end),...start ? change : {}})),null)
  }
  assert.deepEqual(await movementPages(async ()=>({data:[],count:0,error:null})),[])
})
