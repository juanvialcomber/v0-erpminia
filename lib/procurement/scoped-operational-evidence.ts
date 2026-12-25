import 'server-only';
import type { OrganizationSuccessContext } from '@/lib/api/organization-context';

type Db = OrganizationSuccessContext['supabase'];
type Scope = 'operational' | 'uat';
const options = { count: 'exact', head: true } as const;
const intake = 'intake:procurement_intake_requests!inner(organization_id,evidence_scope)';
const order = `order:procurement_operational_orders!inner(organization_id,${intake})`;
const invoice = `invoice:procurement_supplier_invoices!inner(organization_id,${order})`;

export function scopedIntakeCount(db: Db, org: string, scope: Scope = 'operational') {
  return db.from('procurement_intake_requests').select('id', options)
    .eq('organization_id', org).eq('evidence_scope', scope);
}
export function scopedOrderCount(db: Db, org: string, scope: Scope = 'operational') {
  return db.from('procurement_operational_orders').select(`id,${intake}`, options)
    .eq('organization_id', org).eq('intake.organization_id', org).eq('intake.evidence_scope', scope);
}
export function scopedReceiptCount(db: Db, org: string, scope: Scope = 'operational') {
  return db.from('procurement_operational_receipts').select(`id,${order}`, options)
    .eq('organization_id', org).eq('order.organization_id', org)
    .eq('order.intake.organization_id', org).eq('order.intake.evidence_scope', scope);
}
export function scopedInvoiceCount(db: Db, org: string) {
  return db.from('procurement_supplier_invoices').select(`id,${order}`, options)
    .eq('organization_id', org).eq('order.organization_id', org)
    .eq('order.intake.organization_id', org).eq('order.intake.evidence_scope', 'operational');
}
export function scopedPayableCount(db: Db, org: string) {
  return db.from('procurement_accounts_payable').select(`id,${invoice}`, options)
    .eq('organization_id', org).eq('invoice.organization_id', org)
    .eq('invoice.order.organization_id', org).eq('invoice.order.intake.organization_id', org)
    .eq('invoice.order.intake.evidence_scope', 'operational');
}
export function scopedExceptionCount(db: Db, org: string) {
  return db.from('procurement_match_exceptions').select(`id,${invoice}`, options)
    .eq('organization_id', org).eq('invoice.organization_id', org)
    .eq('invoice.order.organization_id', org).eq('invoice.order.intake.organization_id', org)
    .eq('invoice.order.intake.evidence_scope', 'operational');
}

// The three-way summary is a view. Use exact, bounded order IDs rather than
// assuming PostgREST will discover nested foreign keys for that view.
export async function scopedOrderIds(db: Db, org: string) {
  const limit = 300;
  const result = await db.from('procurement_operational_orders').select(`id,${intake}`, { count: 'exact' })
    .eq('organization_id', org).eq('intake.organization_id', org).eq('intake.evidence_scope', 'operational')
    .order('id').limit(limit + 1);
  if (result.error || !result.data || result.count !== result.data.length || result.data.length > limit) {
    throw new Error('No se pudo comprobar el universo operacional para las muestras');
  }
  const ids = result.data.map(row => (row as {id:string}).id);
  if (ids.some(id => !id) || new Set(ids).size !== ids.length) throw new Error('Órdenes sin identidad única');
  return ids;
}
