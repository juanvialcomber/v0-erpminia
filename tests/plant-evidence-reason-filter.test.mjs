import test from 'node:test'
import assert from 'node:assert/strict'
import { shiftCases } from '../lib/production/operation-day.mjs'
import { filterByReason } from '../lib/production/plant-evidence-reason-filter.mjs'

const day = '2026-12-27'
const a = Object.freeze({operationDate:day, status:'missing_measurements',
  conflictingFields:['tms'], ocrDisagreementFields:['grade'], hasFormulaError:true,
  structureReview:true, sourceRefs:[{attachmentId:'original'}]})
const b = {operationDate:day, status:'ocr_disagreement', conflictingFields:[],
  ocrDisagreementFields:[], sourceRefs:[]}
const rows = [{...a, operationDate:'2026-12-26'}, a, b, {operationDate:null}]
test('day first, then independent signals in source order', () => {
  const scoped = shiftCases(rows, day, 'day')
  assert.equal(filterByReason(scoped,'all'), scoped)
  for (const reason of ['missing_measurements','conflicting_sources','source_formula_error','structure_review'])
    assert.deepEqual(filterByReason(scoped,reason), [a])
  const result = filterByReason(scoped,'ocr_disagreement')
  assert.deepEqual(result,[a,b])
  assert.equal(result[0],a)
  assert.equal(result[1],b)
})
test('absent evidence does not create a measurement status or a conflict', () => {
  assert.deepEqual(filterByReason(shiftCases(rows,day,'unresolved'),'missing_measurements'),[])
  assert.deepEqual(filterByReason([b],'conflicting_sources'),[])
  assert.deepEqual(filterByReason([],'all'),[])
})
