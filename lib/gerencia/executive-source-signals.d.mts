type Message={body?:string|null;occurred_at:string};
export type TripPlan={mine:string|null;trips:number;reportedAt:string};
export type DispatchSignals={trucks:{count:number;date:string;reportedAt:string}|null;qualityRequest:{reportedAt:string;reference:string|null}|null};
export type EquipmentReport={mine:string;status:'missing'}|{mine:string;status:'ambiguous';date:string}|{mine:string;status:'reported';date:string;receivedAt:string;total:number;versions:number;risks:string[];attentionRows:Array<{row:number;sheet:string|null;state:string;risks:string[]}>;operational:number;observation:number;out:number;standby:number;unknown:number};
export type EquipmentManifest={id:string;source_cutoff_date:string|null;source_sha256:string|null;email_sent_at:string|null;download_state:string;ingest_state:string;source_profile:{meter_rows?:number}|null};
export type EquipmentRow={source_manifest_id:string;source_file_sha256:string;mine_name:string;report_date:string;asset_name_raw:string;source_sheet?:string|null;source_row?:number|null;reported_equipment_status:string|null;reported_issue?:string|null;evidence_status:string};
export function mineTripPlans(messages:Message[],now?:number):TripPlan[];
export function dispatchSignals(messages:Message[],now?:number):DispatchSignals;
export function equipmentReports(manifests:EquipmentManifest[],rows:EquipmentRow[],today:string):EquipmentReport[];
