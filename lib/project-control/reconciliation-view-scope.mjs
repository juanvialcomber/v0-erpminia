const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const PROJECT = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const SOURCES = ['accounting', 'invoice', 'order', 'asset_cost'];
const FILTERS = ['all', 'pending', 'eligible', 'stale', 'reviewed'];

export function readReconciliationScope(search, fallbackPeriod) {
  const query = new URLSearchParams(search);
  const period = query.get('period') ?? '';
  const source = query.get('fuente') ?? '';
  const project = query.get('project') ?? '';
  const filter = query.get('estado') ?? '';
  return {
    period: PERIOD.test(period) ? period : fallbackPeriod,
    source: SOURCES.includes(source) ? source : 'accounting',
    project: PROJECT.test(project) ? project : '',
    filter: FILTERS.includes(filter) ? filter : 'all',
  };
}

export function reconciliationScopeSearch(search, scope) {
  const query = new URLSearchParams(search);
  query.set('period', scope.period);
  query.set('fuente', scope.source);
  if (scope.project) query.set('project', scope.project);
  else query.delete('project');
  if (scope.filter === 'all') query.delete('estado');
  else query.set('estado', scope.filter);
  return query.toString();
}
