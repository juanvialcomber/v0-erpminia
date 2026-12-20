/** Exact presentation-only subtraction; classification remains on the server.
 * @param {unknown} detail
 * @param {unknown} header
 * @returns {string|null}
 */
export function sourceLineDifference(detail, header) {
  const decimal = /^(-?)(\d{1,24})(?:\.(\d{1,12}))?$/;
  const left = typeof detail==='string'?decimal.exec(detail):null;
  const right = typeof header==='string'?decimal.exec(header):null;
  if(!left||!right)return null;
  const places=Math.max(left[3]?.length??0,right[3]?.length??0);
  const asInteger=(/** @type {RegExpExecArray} */ number)=>BigInt(number[1]+number[2]+(number[3]??'').padEnd(places,'0'));
  const difference=asInteger(left)-asInteger(right);
  const sign=difference<BigInt(0)?'-':'';
  const digits=(difference<BigInt(0)?-difference:difference).toString().padStart(places+1,'0');
  if(!places)return sign+digits;
  const fractions=digits.slice(-places).replace(/0+$/,'');
  return sign+digits.slice(0,-places)+(fractions?'.'+fractions:'');
}
