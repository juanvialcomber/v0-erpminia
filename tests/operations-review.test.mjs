import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewSearch, materialNeedsReview, expiryState, contractMatches, invoiceMatches } from '../lib/operations-review.mjs'
test('search matches accents and exact source identifiers without making assumptions',()=>{
 const rows=[{id:'a-01',name:'Válvula'},{id:'b-02',name:'Motor'}]
 assert.deepEqual(reviewSearch(rows,' valvula ',['name']),[rows[0]])
 assert.deepEqual(reviewSearch(rows,'b-02',['id']),[rows[1]])
 assert.equal(invoiceMatches({invoiceExternalId:'X-123'},'X-123'),true)
})
test('material review includes missing stock and unreconciled installation',()=>{
 const base={stockReconciliationState:'aligned',requirementStatus:'fulfilled',reportedInstalledQuantity:0,installationReconciliationStatus:'reconciled'}
 assert.equal(materialNeedsReview(base),false)
 assert.equal(materialNeedsReview({...base,stockReconciliationState:null}),true)
 assert.equal(materialNeedsReview({...base,installationReconciliationStatus:null}),true)
})
test('credential validity boundaries and unknown dates',()=>{
 assert.equal(expiryState('2026-12-16','2026-12-17'),'expired')
 assert.equal(expiryState('2027-01-16','2026-12-17'),'soon')
 assert.equal(expiryState('2027-01-17','2026-12-17'),'later')
 assert.equal(expiryState('2026-02-29','2026-12-17'),'unknown')
 assert.equal(expiryState(null,'2026-12-17'),'unknown')
})
test('contract review categories preserve zero and missing data',()=>{
 const contract={execution_percentage:0,delta_percentage_points:10,has_evidence:false}
 assert.equal(contractMatches(contract,'advance'),false)
 assert.equal(contractMatches(contract,'payment'),true)
 assert.equal(contractMatches(contract,'evidence'),true)
 assert.equal(contractMatches({...contract,execution_percentage:null},'advance'),true)
})
