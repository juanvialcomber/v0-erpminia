// Only a preventive WO with a persisted schedule is a programmed maintenance
// order. A due date alone is also present on emergency and corrective orders.
export function isScheduledPreventiveOrder(order) {
  return ['preventive', 'preventivo'].includes(String(order?.work_type ?? '').toLowerCase())
    && Boolean(order?.scheduled_date);
}

export function canLeaveFluidsUnreported(order, declaration, usageCount, wasteCount) {
  return isScheduledPreventiveOrder(order) && !declaration && usageCount === 0 && wasteCount === 0;
}
