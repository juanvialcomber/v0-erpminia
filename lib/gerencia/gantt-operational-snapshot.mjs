import {buildExecutiveRisk} from './gantt-executive-risk.mjs';
import {buildManagementPerformance} from './gantt-management-performance.mjs';
import {buildPersistentEscalations} from './gantt-persistent-escalation.mjs';
import {buildRecurringExceptions} from './gantt-recurring-exceptions.mjs';

// The API passes one validated tenant's complete inputs and one Chile cutoff.
export function buildGanttOperationalSnapshot({tasks,events,receipts,day,reviewer,verificationAvailable,schedule}){
  const performance=buildManagementPerformance(tasks,events,receipts,day,reviewer,verificationAvailable,schedule);
  const persistentEscalations=buildPersistentEscalations(tasks,events,performance.queue,day);
  const recurringExceptions=buildRecurringExceptions(tasks,day);
  return {...performance,persistentEscalations,recurringExceptions,
    executiveRisk:buildExecutiveRisk(performance,persistentEscalations,recurringExceptions)};
}
