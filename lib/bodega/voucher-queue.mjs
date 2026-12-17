const MAX_FOLIO='9223372036854775807';

export function parseVoucherFolio(value){
 if(typeof value!=='string')return null;
 const match=/^(?:VC-)?([0-9]{1,19})$/i.exec(value.trim());
 if(!match)return null;
 const digits=match[1].replace(/^0+/,'');
 return digits&&(digits.length<MAX_FOLIO.length||digits<=MAX_FOLIO)?digits:null;
}

export function voucherIsExpired(status,expiresAt,asOf){
 if(status!=='pending'&&status!=='approved')return false;
 const expiry=typeof expiresAt==='string'?Date.parse(expiresAt):NaN;
 const now=typeof asOf==='string'?Date.parse(asOf):NaN;
 return Number.isFinite(expiry)&&Number.isFinite(now)&&expiry<=now;
}
