import { isCalendarDate } from './stock-reconciliation.mjs';

const numeric = value => {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value))) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
};
const round = value => {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
};
export function buildPlantFlowCoverage(shifts, flows, start, through) {
  const inPeriod = date => isCalendarDate(date) && date >= start && date <= through;
  const group = (rows, key) => {
    const byDate = new Map();
    for (const row of rows) {
      const date = key(row);
      if (!inPeriod(date)) continue;
      const entries = byDate.get(date) ?? [];
      entries.push(row);
      byDate.set(date, entries);
    }
    return byDate;
  };
  const byShiftDate = group(shifts, row => row.operation_date);
  const byFlowDate = group(flows, row => row.operation_date);
  const dates = [...new Set([...byShiftDate.keys(), ...byFlowDate.keys()])].sort();
  const daily = dates.map(date => {
    const dayShifts = byShiftDate.get(date) ?? [];
    const movement = byFlowDate.get(date) ?? [];
    const row = movement.length === 1 ? movement[0] : null;
    const ids = new Set(dayShifts.map(s => s.plant_shift_id).filter(Boolean));
    const quantities = dayShifts.map(s => s.plant_validation_status === 'valid' ? numeric(s.treated_metric_tons) : null);
    const treated = dayShifts.length > 0 && ids.size === dayShifts.length && quantities.every(v => v !== null)
      ? round(quantities.reduce((sum, n) => sum + n, 0)) : null;
    const cutoff = row?.movement_source_cutoff;
    const state = row?.movement_source_state;
    const sourceReady = (state === 'within_source_window' && isCalendarDate(cutoff) && date <= cutoff) ||
      (state === 'manual_evidence' && numeric(row.manual_movement_rows) > 0);
    const transported = sourceReady ? numeric(row.transported_t) : null;
    const status = !dayShifts.length ? 'no_plant_record' :
      movement.length > 1 || state === 'historical_and_manual_evidence' ? 'overlapping_transport' :
      treated === null ? 'plant_unverified' :
      transported === null ? 'transport_missing' : 'comparable';
    return {
      date, hasPlant: dayShifts.length > 0, treated, transported,
      status, delta: status === 'comparable' ? round(transported - treated) : null,
      movements: sourceReady ? numeric(row.movement_rows) : null,
      manual: state === 'manual_evidence' && sourceReady,
    };
  });
  const matched = daily.filter(day => day.status === 'comparable');
  const plantDays = daily.filter(day => day.hasPlant).length;
  const transportOnlyDays = daily.filter(day => !day.hasPlant && day.transported !== null).length;
  const historicCutoffs = [...new Set(flows.filter(row => inPeriod(row.operation_date))
    .map(row => row.movement_source_cutoff).filter(isCalendarDate))];
  const sum = field => matched.length ? round(matched.reduce((total, day) => total + day[field], 0)) : null;
  const supportedTransport = sum('transported'), supportedTreatment = sum('treated');
  return {
    daily, matchedDays: matched.length, plantDays, daysWithDifference: matched.filter(day => day.delta !== 0).length, transportOnlyDays,
    state: !matched.length ? 'no_overlap' : matched.length === plantDays && !transportOnlyDays ? 'complete_source_window' : 'partial_source_window',
    transported: supportedTransport, treated: supportedTreatment,
    delta: matched.length ? round(supportedTransport - supportedTreatment) : null,
    cutoff: historicCutoffs.length === 1 ? historicCutoffs[0] : null,
    movements: matched.every(day => day.movements !== null) ? sum('movements') : null,
    manualDays: matched.filter(day => day.manual).length,
  };
}

// A month-to-date numerator can be compared to its own monthly target only.
export function matchingPlantPlan(plan, periodStart, through) {
  if (!plan || !isCalendarDate(periodStart) || !isCalendarDate(through) ||
      plan.status !== 'active' || !isCalendarDate(plan.period_end)) return false;
  const end = new Date(periodStart + 'T12:00:00Z');
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return plan.period_start === periodStart && plan.period_end === end.toISOString().slice(0,10) &&
    through >= periodStart && through <= plan.period_end;
}
