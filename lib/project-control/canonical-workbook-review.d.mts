export type WorkbookCase={code:string;label:string;sheet:string;reference:string;finding:string;href:string|null};
export const CONTRACT_WORKBOOK_SHA:string;
export function projectWorkbookCases(profile:unknown,area:string):WorkbookCase[]|null;
