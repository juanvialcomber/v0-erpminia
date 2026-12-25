export function countReceiptState(source,receipt){
 if(!receipt)return 'pending_count';
 if(Number(receipt.same_timestamp)!==1||!receipt.counted_at||receipt.counted_quantity==null||
    !Number.isFinite(Date.parse(receipt.counted_at))||!Number.isFinite(Date.parse(source.source_cutoff)))return 'review_count';
 if(receipt.decision==='recount_required')return 'recount_required';
 if(Date.parse(receipt.counted_at)<Date.parse(source.source_cutoff))return 'historical_count';
 if(receipt.decision==='approved_for_opening')return 'approved_recorded';
 return 'count_recorded';
}
