import { WarehouseAccessBoundary } from '@/components/bodega/warehouse-workspace';
import { LaudusInventoryReconciliationQueue } from '@/components/integrations/laudus-inventory-reconciliation-queue';
import { materialReviewFocus } from '@/lib/bodega/material-review-workspace.mjs';

export default async function WarehouseReconciliationPage({searchParams}:{searchParams:Promise<{reviewId?:string|string[];productId?:string|string[]}>}){
 const {reviewId,productId}=await searchParams;
 const focus=materialReviewFocus(reviewId,productId);
 const invalidFocus=(reviewId!==undefined||productId!==undefined)&&!focus;
 return <WarehouseAccessBoundary><section className="max-w-4xl space-y-4">
  <header className="space-y-1"><h1 className="text-2xl font-semibold">Conciliar diferencias</h1><p className="text-sm text-muted-foreground">Revisa y decide cada caso. No se modifica el saldo físico automáticamente.</p></header>
  <LaudusInventoryReconciliationQueue focus={focus} invalidFocus={invalidFocus}/>
 </section></WarehouseAccessBoundary>;
}
