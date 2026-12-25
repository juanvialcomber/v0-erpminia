type Page<T> = {data:T[]|null;error:unknown;count:number|null};
type Order = {id:string;number:string|null};
type Line = {id:string;orderId:string;productId:string|null;sku:string|null;description:string|null;unit:string|null;ordered:string|null};
type Header = {id:string;orderId:string;number:string|null;receivedAt:string|null};
type ReceiptLine = {id:string;receiptId:string;orderLineId:string|null;productId:string|null;received:string|null;accepted:string|null;rejected:string|null;receipt:Header|Header[]|null};
export type Com02ReceiptReview = {state:'review';orderNumber:string|null;lines:Array<{
  id:string;sku:string|null;description:string|null;unit:string|null;ordered:string;
  receipts:Array<{id:string;number:string|null;date:string|null;received:string;accepted:string;rejected:string}>;
}>};
export function parsePilotOrderNumber(value:unknown):string|null;
export function exactCom02Order(page:Page<Order>,number:string):{state:'not_found'|'ambiguous'}|{state:'found';order:Order};
export function projectCom02ReceiptReview(order:Order,lines:Page<Line>,receipts:Page<ReceiptLine>):Com02ReceiptReview;
