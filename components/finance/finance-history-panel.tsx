'use client';

import {useState} from 'react';
import {LaudusFinanceReconciliationQueue} from '@/components/integrations/laudus-finance-reconciliation-queue';
import {LaudusFinanceStatusStrip} from '@/components/integrations/laudus-finance-status-strip';

export function FinanceHistoryPanel() {
  const [open,setOpen]=useState(false);
  return <details className="rounded-lg bg-muted/40" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Información de respaldo · Laudus y otras fuentes</summary>
    {open&&<div className="space-y-4 px-4 pb-4">
      <LaudusFinanceStatusStrip />
      <LaudusFinanceReconciliationQueue />
    </div>}
  </details>;
}
