const scale=BigInt(1000000);
const zero=BigInt(0);
const grouped=new Intl.NumberFormat('es-CL');

/** Numeric(18,6) quantities stay in exact micro-units. */
function micros(value){
 if(typeof value!=='string')return null;
 const match=/^(0|[1-9][0-9]{0,11})(?:\.([0-9]{1,6}))?$/.exec(value.trim().replace(',','.'));
 return match?BigInt(match[1])*scale+BigInt((match[2]??'').padEnd(6,'0')):null;
}

function display(value){
 const integer=grouped.format(value/scale);
 const decimal=(value%scale).toString().padStart(6,'0').replace(/0+$/,'');
 return decimal?integer+','+decimal:integer;
}

export function voucherLineProgress(exactRequested,exactDelivered){
 const requested=micros(exactRequested),delivered=micros(exactDelivered);
 if(requested===null||requested<=zero||delivered===null||delivered>requested)return null;
 const remaining=requested-delivered;
 return {requested:display(requested),delivered:display(delivered),remaining:display(remaining),
   state:remaining===zero?'complete':delivered===zero?'pending':'partial'};
}

export function checkVoucherDeliveryQuantity(input,exactRequested,exactDelivered){
 const quantity=micros(input);
 if(quantity===null||quantity<=zero)return 'invalid';
 const requested=micros(exactRequested),delivered=micros(exactDelivered);
 // If exact values are missing, the transactional stock command remains authoritative.
 if(requested===null||delivered===null||delivered>requested)return 'unchecked';
 return quantity>requested-delivered?'too_much':'ok';
}
