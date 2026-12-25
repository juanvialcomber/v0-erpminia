import Link from 'next/link';
import { Com02PilotReview } from '@/components/bodega/com02-pilot-review';
import { WarehouseAccessBoundary } from '@/components/bodega/warehouse-workspace';
import { BodegaCentralPilot } from '@/components/integrations/bodega-central-pilot';
import { LaudusInventoryReconciliationQueue } from '@/components/integrations/laudus-inventory-reconciliation-queue';
import { materialReviewFocus } from '@/lib/bodega/material-review-workspace.mjs';

export default async function WarehouseReconciliationPage({searchParams}:{searchParams:Promise<{reviewId?:string|string[];productId?:string|string[]}>}){
 const {reviewId,productId}=await searchParams;
 const focus=materialReviewFocus(reviewId,productId);
 const invalidFocus=(reviewId!==undefined||productId!==undefined)&&!focus;
 return <WarehouseAccessBoundary><section className="max-w-6xl space-y-4">
  <header className="space-y-1"><h1 className="text-2xl font-semibold">Conciliar diferencias</h1><p className="text-sm text-muted-foreground">Revisa y decide cada caso. No se modifica el saldo físico automáticamente.</p></header>
  {!focus && !invalidFocus && <Link href="/dashboard/bodega/conciliar/ubicaciones" className="block rounded-lg border p-4 text-sm font-medium hover:bg-muted/40">Revisar bodegas, saldos negativos y ubicaciones de materiales →</Link>}
  {!focus && !invalidFocus && <Com02PilotReview/>}
  {!invalidFocus && <BodegaCentralPilot key={focus?.productId ?? 'search'} initialProductId={focus?.productId}/> }
  <LaudusInventoryReconciliationQueue focus={focus} invalidFocus={invalidFocus}/>
 </section></WarehouseAccessBoundary>;
}
