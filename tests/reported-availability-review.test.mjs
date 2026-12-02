import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { REVIEW_MINES, selectReviewCutoff, summarizeAvailabilityReview, unavailableReview } from '../lib/maintenance/reported-availability-review.mjs';

const today = '2026-01-12';
const source = (mine, n, extra={}) => ({id:'s'+n,mine,reported_date:today,status:'review_required',is_current:false,source_manifest_id:'m'+n,...extra});
const row = (id, source_id, extra={}) => ({id,source_id,evidence_role:'reported',canonical_asset_id:'asset-'+id,raw_asset_name:'Equipo '+id,normalized_state:'available',reconciliation_status:'matched',availability_classification:'review_required',validation_status:'review',source_payload:{},...extra});
const sources = REVIEW_MINES.map((mine,i)=>source(mine,i));
const complete = sources.map((s,i)=>row('r'+i,s.id));

test('staged sources are visible even when not current; review never becomes availability',()=>{
 const result=summarizeAvailabilityReview(sources,[...complete,row('unknown','s0',{canonical_asset_id:null,reconciliation_status:'review_required'}),row('missing','s1',{evidence_role:'expected_missing',canonical_asset_id:null,normalized_state:'unknown'})],today);
 assert.equal(result.status,'review_required'); assert.equal(result.publicationAllowed,false);
 assert.equal(result.totals.reported,5); assert.equal(result.totals.matched,4);
 assert.equal(result.totals.identityPending,1); assert.equal(result.totals.missingBase,1);
 assert.equal(result.mines[0].reportedAvailable,2);
 assert.equal('availabilityPct' in result,false);
});
test('location conflicts preserve identity but hold publication',()=>{
 const result=summarizeAvailabilityReview(sources,[{...complete[0],source_payload:{location_review_required:true}},...complete.slice(1)],today);
 assert.equal(result.totals.matched,4); assert.equal(result.totals.locationPending,1); assert.equal(result.publicationAllowed,false);
 assert.ok(result.exceptions.some(x=>x.reason==='location'));
});
test('shows the last eligible date per mine without combining report dates',()=>{
 const data=[
  source(REVIEW_MINES[0],0),
  source(REVIEW_MINES[1],1,{reported_date:'2026-01-10'}),
  source(REVIEW_MINES[1],4,{reported_date:'2026-01-11'}),
  source(REVIEW_MINES[2],2,{reported_date:'2026-01-13'}),
  source(REVIEW_MINES[3],3,{status:'archived'}),
  source(REVIEW_MINES[3],5,{status:'official_source',is_current:false}),
 ];
 const cut=selectReviewCutoff(data,today);
 assert.equal(cut.cutoff,today); assert.equal(cut.sources.length,1);
 const result=summarizeAvailabilityReview(data,[...complete,row('historical','s4')],today);
 assert.equal(result.mines[1].state,'no_source');
 assert.equal(result.mines[1].sourceDate,null);
 assert.equal(result.mines[1].reported,null);
 assert.deepEqual(result.mines.map(mine=>mine.latestReportDate),[today,'2026-01-11',null,null]);
 assert.equal(result.totals,null);
 assert.equal(result.publicationAllowed,false);
});
test('multiple active versions on the same day are not silently selected',()=>{
 const result=summarizeAvailabilityReview([...sources,source(REVIEW_MINES[0],9)],complete,today);
 assert.equal(result.mines[0].state,'source_conflict'); assert.equal(result.mines[0].reported,null); assert.equal(result.totals,null);
});
test('duplicate asset across two mines is not counted as reconciled twice',()=>{
 const result=summarizeAvailabilityReview(sources,[...complete.slice(0,1),{...complete[1],canonical_asset_id:complete[0].canonical_asset_id},...complete.slice(2)],today);
 assert.equal(result.totals.matched,2); assert.equal(result.totals.identityPending,2); assert.equal(result.publicationAllowed,false);
});
test('missing source manifest or rejected evidence cannot authorize publication',()=>{
 const approved=sources.map(s=>({...s,status:'official_source',is_current:true}));
 const valid=complete.map(r=>({...r,validation_status:'valid',availability_classification:'available'}));
 assert.equal(summarizeAvailabilityReview(approved,valid,today).publicationAllowed,true);
 assert.equal(summarizeAvailabilityReview([{...approved[0],source_manifest_id:null},...approved.slice(1)],valid,today).publicationAllowed,false);
 const rejected=summarizeAvailabilityReview(approved,[{...valid[0],validation_status:'rejected'},...valid.slice(1)],today);
 assert.equal(rejected.publicationAllowed,false);
 assert.equal(rejected.totals.rejected,1);
 assert.equal(rejected.totals.reviewPending,0);
});
test('stale source or duplicate rows fail closed, not zero coverage',()=>{
 const past=sources.map(s=>({...s,reported_date:'2026-01-11'}));
 assert.equal(summarizeAvailabilityReview(past,complete,today).status,'stale');
 assert.equal(summarizeAvailabilityReview(sources,[...complete,complete[0]],today).status,'unavailable');
 assert.equal(unavailableReview().totals,null);
});
test('API reads both review tables only after module authorization, always tenant-scoped; errors do not publish',async()=>{
 const api=await readFile(new URL('../app/api/maintenance/control-tower/route.ts',import.meta.url),'utf8');
 const guard=api.indexOf('const context = await getOrganizationContext(request)');
 for(const table of ['maintenance_reported_availability_sources','maintenance_reported_availability_rows']){
  const index=api.indexOf(".from('"+table+"')"); assert.ok(index>guard);
  assert.match(api.slice(index,index+850),/eq\('organization_id', context\.organizationId\)/);
 }
 assert.match(api,/availabilityReview\.publicationAllowed && availabilityReview\.cutoff/);
 assert.match(api,/reviewRowsResult\.count === reviewRowsResult\.data\?\.length/);
 assert.match(api,/\.in\('source_id', cutoffSources\.map/);
 assert.match(api,/summarizeAvailabilityReview\(reviewSources, \(reviewRowsResult\.data/);
 assert.match(api,/availabilityReview,/);
});

test('all faena rows and exceptions are reachable without a TV height cap', async () => {
 const unresolved=Array.from({length:14},(_,index)=>row(`unresolved-${index}`,'s0',{canonical_asset_id:null}));
 const result=summarizeAvailabilityReview(sources,[...complete,...unresolved],today);
 assert.equal(result.exceptions.length,14);
 assert.equal(result.exceptionCount,14);
 const ui=await readFile(new URL('../components/maintenance/control-tower-screen.tsx',import.meta.url),'utf8');
 assert.match(ui, /<DataTable essential headers=/);
 assert.match(ui, /review\.exceptions\.map/);
 assert.match(ui, /overflow-y-auto/);
 assert.doesNotMatch(ui, /tower-detail-row:nth-child/);
 assert.match(ui, /sites\.slice\(0, 8\)/);
});
