// Preserve the position in the supplied list, including gaps after filtering.
export function filterExceptions(top, priority) {
  return top.map((row, index) => ({ row, index }))
    .filter(({ row }) => priority === 'all' || row.recovery_priority === priority);
}
