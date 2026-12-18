export type PurchaseEvidenceKind='unspecified'|'materials'|'service';
export function purchaseEvidenceRequest(input:{
  kind:PurchaseEvidenceKind;orderId:string;orderNumber:string|null;invoiceId:string;invoiceNumber:string|null;supplier:string|null;
}):string;
