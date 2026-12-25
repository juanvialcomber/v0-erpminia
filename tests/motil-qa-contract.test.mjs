import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFleetDashboard } from '../lib/maintenance/fleet-dashboard.mjs';
import qa from '../qa/playwright/fleet-contract.cjs';
const { checkFleetPayload }=qa;

const now=Date.parse('2026-12-24T12:00:00Z');
const assets=[{id:'safe',asset_type:'vehicle',asset_code:'SYN-A',name:'Vehículo sintético A'},
  {id:'due',asset_type:'vehicle',asset_code:'SYN-B',name:'Vehículo sintético B'}];
const sources={
  availability:[{canonical_asset_id:'safe',availability_evidence_status:'observed_30d',availability_pct:0,last_availability_date:'2026-12-23',availability_days_30d:3,scheduled_minutes_30d:240}],
  preventive:[{canonical_asset_id:'due',hour_status:'overdue',remaining_hours:-20}],
  calendar:[],orders:[],documents:[],runtime:[],
  planningMeter:[{canonical_asset_id:'safe',recorded_at:'2026-12-23T10:00:00Z',meter_value:0,meter_unit:'km'}],
  reportedEmail:[],whatsapp:[],unlinkedEmail:[],
};
const dashboard=overrides=>buildFleetDashboard(assets,{...sources,...overrides},now);
test('QA reconciles the production projection without counting unknown as zero',()=>{
  assert.deepEqual(checkFleetPayload(dashboard()),{total:2,availabilityObserved:1,preventiveAlerts:1,documentAlerts:0,vehiclesWithOrders:0,meterRecorded:1});
  assert.equal(checkFleetPayload(dashboard({availability:null})).availabilityObserved,null);
});
test('QA flags wrong KPI counts even when the API shape is valid',()=>{
  const data=dashboard();data.summary.total=1;
  assert.throws(()=>checkFleetPayload(data),/FLEET_SUMMARY_MISMATCH_total/);
  const partial=dashboard({availability:null});partial.summary.availabilityObserved=0;
  assert.throws(()=>checkFleetPayload(partial),/FLEET_SUMMARY_MISMATCH_availabilityObserved/);
});
test('QA rejects duplicate asset identity across the vehicle and equipment sections',()=>{
  const data=dashboard();data.reportedEquipment.push(data.vehicles[0]);
  assert.throws(()=>checkFleetPayload(data),/FLEET_DUPLICATE_IDENTITY/);
});
test('QA rejects an official reading with no known unit, and overdue future guesses',()=>{
  const data=dashboard();data.vehicles[0].meter.unit='m';
  assert.throws(()=>checkFleetPayload(data),/FLEET_METER_UNIT/);
  const overdue=dashboard();overdue.vehicles[1].reportedEmail.remaining=-4;
  overdue.vehicles[1].maintenanceEstimate={date:'2026-12-25',state:'estimate_upcoming',daysUntil:1};
  assert.throws(()=>checkFleetPayload(overdue),/FLEET_ESTIMATE_UNBACKED/);
});
test('QA detects unaccounted unlinked review rows',()=>{
  const data=dashboard();data.reviewQueue.unlinkedRowCount=1;
  assert.throws(()=>checkFleetPayload(data),/FLEET_REVIEW_UNLINKED_MISMATCH/);
});
test('QA permits a valid estimated maintenance date and distinguishes it from an overdue report',()=>{
  const data=dashboard();data.vehicles[0].reportedEmail.remaining=100;
  data.vehicles[0].maintenanceEstimate={date:'2027-01-04',state:'estimated',daysUntil:11};
  assert.equal(checkFleetPayload(data).total,2);
});
