export type ReportedBoxRow={id:string|null;date:string;shift:string|null;count:number;file:string;sheet:string;line:number};
export type ReportedBoxSummary={state:'partial'|'available'|'empty';lastDate:string|null;evidenceRows:number;invalidRows:number;latestRows:ReportedBoxRow[];moreLatestRows:boolean};
export type CatalogBoxEvidence={physicalBoxes:number|null;linkedReportRows:number|null;lastReportedDate:string|null};
export function reportedBoxCounts(rows:Array<{id?:unknown;box_count?:unknown;operation_date?:unknown;source_file?:unknown;source_sheet?:unknown;source_row?:unknown;shift_code_raw?:unknown;source_file_sha256?:unknown}>,complete?:boolean):ReportedBoxSummary;
export function catalogBoxEvidence(physical:{error?:unknown;count?:unknown}|null,report:{error?:unknown;count?:unknown;data?:Array<{operation_date?:unknown}>|null}|null):CatalogBoxEvidence;
