export class InspectionFindingsError extends Error {}
export function parseInspectionReportFindings(value){
  let input=value;
  if(input===null || input===undefined)return null;
  if(typeof input==='string'){
    input=input.trim().replace(/^"(.*)"$/,'$1').trim();
    if(!input)return null;
    if(!/^\d+$/.test(input))throw new InspectionFindingsError('Hallazgos debe ser un entero no negativo, o quedar sin dato.');
    input=Number(input);
  }
  if(typeof input!=='number' || !Number.isSafeInteger(input) || input<0 || input>2147483647)
    throw new InspectionFindingsError('Hallazgos debe ser un entero no negativo, o quedar sin dato.');
  return input;
}
