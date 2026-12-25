const str=x=>typeof x==='string'&&x.trim()?x:null;
const qty=x=>(typeof x==='number'||str(x))&&Number.isFinite(Number(x))?Number(x):null;
export function projectKardexRows(rows,warehouseFilter){
 return rows.map(row=>{
  const code=str(row.warehouse_code);
  if(warehouseFilter!=='all'&&code!==warehouseFilter)throw new Error('Kardex warehouse mismatch');
  return {movementId:str(row.movement_external_id),code,date:str(row.movement_date),type:str(row.movement_type),
   description:str(row.description),quantity:qty(row.quantity),reportedProductBalance:qty(row.resulting_stock),syncedAt:str(row.synced_at)};
 });
}
// The two workflows are not the same evidence: physical verification and
// count queue are reported separately, never turned into inventory.
export function latestCount(rows,dateKey){
 if(!rows.length)return null;
 const first=rows[0],date=str(first[dateKey]);
 if(!date||qty(first.counted_quantity)===null||qty(first.counted_quantity)<0||
    rows.some((r,i)=>i>0&&r[dateKey]===date))return null;
 return {quantity:qty(first.counted_quantity),date,decision:str(first.decision)};
}
