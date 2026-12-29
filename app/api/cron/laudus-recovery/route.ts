export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { withLaudusApiUsageTracking } from '@/lib/integrations/laudus/api-usage';
import { syncLaudusAccountingEntries, syncLaudusPurchaseWaybills } from '@/lib/integrations/laudus/journal-waybill-sync';
import { syncLaudusSuppliers, syncLaudusProcurement } from '@/lib/integrations/laudus/procurement-sync';
import { syncLaudusProducts } from '@/lib/integrations/laudus/product-sync';
import { syncLaudusBankStatements } from '@/lib/integrations/laudus/bank-statement-sync';
import {
  COOLDOWN_MINUTES,
  STALE_RUNNING_MINUTES,
  needsLaudusRecovery,
} from '@/lib/integrations/laudus/recovery-policy.mjs';

const RECOVERY_CALL_BUDGET = 45;
const MINIMUM_MONTHLY_RESERVE = 200;

type HealthRow = {
  organization_id: string;
  domain: string;
  health_status: string | null;
  last_failure_at: string | null;
  last_started_at: string | null;
  next_due_at: string | null;
  consecutive_failures: number | null;
};

async function recoverDomain(domain: string, organizationId: string, db: any): Promise<unknown> {
  switch (domain) {
    case 'products': return syncLaudusProducts(organizationId, db);
    case 'procurement': return syncLaudusProcurement(organizationId, db);
    case 'bank_statements': return syncLaudusBankStatements(organizationId, db);
    case 'accounting_entries': return syncLaudusAccountingEntries(organizationId, db);
    case 'waybills': return syncLaudusPurchaseWaybills(organizationId, db);
    case 'suppliers': return syncLaudusSuppliers(organizationId, db);
    default: throw new Error('Dominio Laudus no recuperable: ' + domain);
  }
}

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const authorized = Boolean(
    secret &&
    secret.length >= 24 &&
    request.headers.get('authorization') === `Bearer ${secret}`,
  );

  if (!authorized) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  const db = await createClient();
  const { data: rows, error } = await db
    .from('laudus_sync_health_service_v1')
    .select('organization_id, domain, health_status, last_failure_at, last_started_at, next_due_at, consecutive_failures')
    .in('domain', ['products', 'waybills', 'bank_statements', 'accounting_entries', 'procurement', 'suppliers'])
    .in('health_status', ['broken', 'degraded', 'unknown', 'running'])
    .limit(60);

  if (error) {
    return NextResponse.json({ error: 'No se pudo leer el estado de recuperación Laudus.' }, { status: 503 });
  }

  const candidates = ((rows || []) as HealthRow[]).filter((row) => needsLaudusRecovery(row));

  const byOrganization = new Map<string, HealthRow[]>();
  for (const row of candidates) {
    const organizationId = String(row.organization_id || '');
    if (!organizationId) continue;
    const list = byOrganization.get(organizationId) || [];
    list.push(row);
    byOrganization.set(organizationId, list);
  }

  const organizations: Array<Record<string, unknown>> = [];

  for (const [organizationId, unsorted] of byOrganization) {
    const domains = [...unsorted].sort((a, b) => {
      const ta = a.next_due_at ? Date.parse(a.next_due_at) : Number.MAX_SAFE_INTEGER;
      const tb = b.next_due_at ? Date.parse(b.next_due_at) : Number.MAX_SAFE_INTEGER;
      return (Number.isFinite(ta) ? ta : Number.MAX_SAFE_INTEGER) - (Number.isFinite(tb) ? tb : Number.MAX_SAFE_INTEGER);
    });
    const { data: budget, error: budgetError } = await db
      .from('laudus_api_budget_service_v1')
      .select('monthly_limit, tracked_remaining, monthly_remaining_exact')
      .eq('organization_id', organizationId)
      .maybeSingle();

    const remaining = Number(budget?.tracked_remaining || 0);
    const exact = budget?.monthly_remaining_exact === true;

    if (
      budgetError ||
      !exact ||
      remaining - RECOVERY_CALL_BUDGET < MINIMUM_MONTHLY_RESERVE
    ) {
      organizations.push({
        organizationId,
        status: 'skipped',
        reason: budgetError
          ? 'budget_unavailable'
          : !exact
            ? 'budget_not_exact'
            : 'monthly_reserve',
        remaining,
        reserve: MINIMUM_MONTHLY_RESERVE,
      });
      continue;
    }

    const results: Array<Record<string, unknown>> = [];

    for (const row of domains) {
      try {
        const result = await withLaudusApiUsageTracking(
          organizationId,
          () => recoverDomain(row.domain, organizationId, db),
        );
        results.push({ domain: row.domain, status: 'completed', result });
      } catch (syncError) {
        console.error('[laudus-recovery] domain recovery failed', {
          organizationId,
          domain: row.domain,
          message: syncError instanceof Error ? syncError.message : 'unknown',
        });
        results.push({ domain: row.domain, status: 'failed' });
      }
    }

    organizations.push({
      organizationId,
      status: results.some((item) => item.status === 'failed') ? 'partial' : 'completed',
      results,
    });
  }

  return NextResponse.json({
    generatedAt: new Date().toISOString(),
    cooldownMinutes: COOLDOWN_MINUTES,
    staleRunningMinutes: STALE_RUNNING_MINUTES,
    maxPlannedCalls: RECOVERY_CALL_BUDGET,
    reserve: MINIMUM_MONTHLY_RESERVE,
    candidates: candidates.length,
    organizations,
  });
}
