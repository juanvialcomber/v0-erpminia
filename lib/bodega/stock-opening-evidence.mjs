// Count database records, not physical units. Missing assignment or a
// positive recorded balance alone does not prove an operational opening.
export function stockOpeningEvidence(counts,positiveRows,pageSize){
 const names=['total','withoutWarehouse','withoutBin','withoutCountDate','unassignedZero','unassignedPositive'];
 if(names.some(name=>!Number.isSafeInteger(counts?.[name])||counts[name]<0)||
    names.slice(1).some(name=>counts[name]>counts.total)||
    counts.unassignedZero+counts.unassignedPositive>counts.withoutWarehouse||
    !Number.isSafeInteger(pageSize)||pageSize<1||!Array.isArray(positiveRows)||
    positiveRows.length!==Math.min(pageSize,counts.unassignedPositive))
   throw new Error('Incomplete stock opening evidence');
 const rows=positiveRows.map(row=>{
   const quantity=(typeof row.quantity_on_hand==='number'||typeof row.quantity_on_hand==='string'&&row.quantity_on_hand.trim())?Number(row.quantity_on_hand):NaN;
   if(!Number.isFinite(quantity)||quantity<=0||!row.id)throw new Error('Invalid unassigned balance');
   return {id:row.id,sku:row.part_code??null,name:row.part_name??null,quantity,updatedAt:row.updated_at??null};
 });
 return {...counts,positiveRows:rows,positiveRowsTruncated:rows.length<counts.unassignedPositive,readOnly:true};
}
