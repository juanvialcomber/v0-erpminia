export function openingWorkGroup(state) {
  if (state === 'pending_count') return 'pending';
  if (state === 'approved_recorded') return 'approved';
  return 'review';
}

export function summarizeOpeningWork(rows) {
  const groups = { pending: 0, review: 0, approved: 0 };
  for (const row of rows) groups[openingWorkGroup(row.count_state)]++;
  return groups;
}

export function filterOpeningWork(rows, { family = 'all', group = 'all', query = '' } = {}) {
  const term = query.trim().toLocaleLowerCase('es-CL');
  return rows.filter(row =>
    (family === 'all' || row.family === family) &&
    (group === 'all' || openingWorkGroup(row.count_state) === group) &&
    (!term || (row.sku + ' ' + (row.description || '')).toLocaleLowerCase('es-CL').includes(term))
  );
}
