export type VoucherDeliveryFolio={folio:string;handed:string;posted:string;pending:string;untracked:string};
export type VoucherShortageValues={unit:string;requested:string;handed:string;posted:string;pendingReconciliation:string;remaining:string|null;available:string|null;reserved:string|null;activeFolios:Array<{folio:string;status:string;remaining:string}>;deliveryFolios?:VoucherDeliveryFolio[]};
export type VoucherShortageDecision={key:string;label:string;detail:string;values:VoucherShortageValues|null};
export function workOrderVoucherDecision(input:{
  requirement:{status:string|null;work_order_id:string;canonical_product_id:string;requested:string};
  order:{id:string;created_by:string|null;status:string|null}|null;
  product:{id:string;unit:string|null;is_active:boolean;validation_status:string}|null;
  selection:{canonical_product_id:string;count_id:string;verified:boolean}|null;
  stock:{count_id:string;unit:string;onHand:string;reserved:string;available:string}|null;
  vouchers:Array<{id:string;folio:string;work_order_id:string;expires_at:string;status:string;lines:Array<{id:string;canonical_product_id:string;unit:string;requested:string;delivered:string}>}>;
  movements:Array<{stock_movement_id:string;reference_id:string;unit:string;quantity:string}>;
  pending:Array<{id:string;voucher_id:string;voucher_line_id:string;quantity:string;unit:string}>;
  deliveryEnabled:boolean;now:number;
}):VoucherShortageDecision;
