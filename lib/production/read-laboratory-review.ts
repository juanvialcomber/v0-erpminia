import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
import { groupPermittedForMode } from '@/lib/messages/whatsapp-operational-projection.mjs';
import { attachLabPageDetails, eligiblePlantGrains, labMessageKey, labRowKey, projectLabReview, type LabFilters, type LabSource } from '@/lib/production/laboratory-review.mjs';

const LIMIT=2000, PAGE=200;
const MIME=new Set(['video/mp4','image/jpeg','image/png','image/webp']);
const ROW_KEYS='organization_id,message_id,attachment_id,table_index,row_index,source_family';
const chunks=<T,>(rows:T[],size=100)=>Array.from({length:Math.ceil(rows.length/size)},(_,i)=>rows.slice(i*size,(i+1)*size));
async function paged(make:(start:number,end:number)=>PromiseLike<{data:any[]|null;error:unknown}>){
 const rows:any[]=[];
 for(let offset=0;;offset+=PAGE){
  const result=await make(offset,offset+PAGE-1);
  if(result.error||!result.data||result.data.length>PAGE)throw Error('LAB_SOURCE_QUERY_FAILED');
  rows.push(...result.data);
  if(rows.length>LIMIT)throw Error('LAB_SOURCE_LIMIT');
  if(result.data.length<PAGE)return rows;
 }
}
function collectUnique(rows:any[],field:string){
 const map=new Map<string,any>();
 for(const row of rows){const id=String(row[field]||'');if(!id||map.has(id))throw Error('LAB_SOURCE_IDENTITY_AMBIGUOUS');map.set(id,row);}
 return map;
}

// Read-only server path. Both LEC module guards and identity equality are
// enforced by the existing Química route before this service client is used.
export async function readLaboratoryReview(ctx:OrganizationSuccessContext,filters:LabFilters){
 const db=ctx.supabase,org=ctx.organizationId;
 const groups=await db.from('motil_whatsapp_groups').select('id,display_name,chat_id,enabled,organization_id')
   .eq('organization_id',org).eq('enabled',true).limit(51);
 if(groups.error||!groups.data||groups.data.length>50||groups.data.some(g=>g.organization_id!==org))throw Error('LAB_GROUP_SCOPE_UNAVAILABLE');
 const groupModes=new Map<string,'plant'|'mine'>();
 for(const g of groups.data){
  if(groupPermittedForMode(g,'plant'))groupModes.set(g.id,'plant');
  else if(groupPermittedForMode(g,'mine'))groupModes.set(g.id,'mine');
 }
 if(!groupModes.size)return projectLabReview({priority:[],gates:[],facts:[],organizationId:org,sources:new Map(),sourceAvailable:false,canonicalAvailable:false,filters});
 const labRows=(table:string,columns:string)=>paged((start,end)=>db.from(table).select(columns).eq('organization_id',org)
    .order('message_id').order('attachment_id').order('table_index').order('row_index').range(start,end));
 const [priority,gates,facts]=await Promise.all([
   labRows('motil_whatsapp_laboratory_review_priority_v2',ROW_KEYS+',document_sample_date,whatsapp_sent_date_cl,canonical_cutoff_date,has_structure_error,has_formula_error,has_date_gap,matching_content_rows,content_fingerprint,review_queue,approved_for_canonical_import'),
   labRows('motil_whatsapp_laboratory_import_gate_v1',ROW_KEYS+',resolved_sample_date,date_resolution,has_formula_error,has_structure_error,has_date_gap,next_action,approved_for_canonical_import'),
   labRows('motil_whatsapp_laboratory_structured_facts_v1',ROW_KEYS+',sample_date_candidate,measurement_kind,sample_context,raw_measurement,original_value,validated_for_official_use'),
 ]);
 const all=[...priority,...facts];
 if(all.some(r=>r.organization_id!==org||!labRowKey(r)))throw Error('LAB_ROW_SCOPE_INVALID');
 const attachmentIds=[...new Set(all.map(r=>String(r.attachment_id)))];
 const messageIds=[...new Set(all.map(r=>labMessageKey(r.message_id)!))];
 const [attachments,messages]=await Promise.all([
  Promise.all(chunks(attachmentIds).map(async ids=>{
   const r=await db.from('motil_whatsapp_attachments').select('id,organization_id,message_id,group_id,mime_type,download_status,storage_path,sha256')
      .eq('organization_id',org).in('id',ids).limit(101);
   if(r.error||!r.data||r.data.length>ids.length)throw Error('LAB_EVIDENCE_QUERY_FAILED');return r.data;
  })),
  Promise.all(chunks(messageIds).map(async ids=>{
   const r=await db.from('motil_whatsapp_messages').select('id,organization_id,group_id')
      .eq('organization_id',org).in('id',ids).limit(101);
   if(r.error||!r.data||r.data.length>ids.length)throw Error('LAB_MESSAGE_QUERY_FAILED');return r.data;
  })),
 ]);
 const byAttachment=collectUnique(attachments.flat(),'id'),byMessage=collectUnique(messages.flat(),'id');
 const sources=new Map<string,LabSource>();
 for(const row of all){
  const file=byAttachment.get(String(row.attachment_id)),msg=byMessage.get(String(row.message_id));
  if(!file||!msg||file.organization_id!==org||msg.organization_id!==org||
    labMessageKey(file.message_id)!==labMessageKey(row.message_id)||file.group_id!==msg.group_id)
     throw Error('LAB_SOURCE_IDENTITY_UNVERIFIED');
  const mode=groupModes.get(file.group_id);
  // Restrict lab source rows to the exact, already-authorized Planta and Mina groups.
  // No new group allowlist and no storage locator returned to the client.
  if(!mode)continue;
  sources.set(file.id,{messageId:labMessageKey(row.message_id)!,mode,sha256:file.sha256??null,mimeType:file.mime_type??null,
   available:file.download_status==='stored'&&MIME.has(file.mime_type||'')&&Boolean(file.storage_path?.startsWith(org+'/'))});
 }
 // Re-check enabled/group routing after source reads, as the existing document
 // review does. A changed allowlist is a query error, not a zero denominator.
 const recheck=await db.from('motil_whatsapp_groups').select('id,display_name,chat_id,enabled,organization_id')
   .eq('organization_id',org).in('id',[...groupModes.keys()]).limit(51);
 if(recheck.error||!recheck.data||recheck.data.length!==groupModes.size||recheck.data.some(g=>g.organization_id!==org||!groupModes.has(g.id)||!groupPermittedForMode(g,groupModes.get(g.id))))
   throw Error('LAB_SOURCE_SCOPE_CHANGED');
 const input={priority,gates,facts,organizationId:org,sources};
 const grains=eligiblePlantGrains(input);
 const dates=[...new Set(grains.map(g=>g.date))];
 let canonicalAvailable=true,canonicalRows:any[]=[];
 try{
  for(const batch of chunks(dates)){
   const rows=await paged((start,end)=>db.from('production_metallurgy_deterministic_v2')
     .select('organization_id,plant_shift_id,operation_date,shift_code,head_grade,plant_validation_status,metallurgy_state,source_file,source_row')
     .eq('organization_id',org).in('operation_date',batch).in('shift_code',['A','B'])
     .order('operation_date').order('shift_code').order('plant_shift_id').range(start,end));
   canonicalRows.push(...rows);
  }
 }catch{canonicalAvailable=false;canonicalRows=[];}
 const result=projectLabReview({...input,canonicalRows,canonicalAvailable,sourceAvailable:true,filters});
 if(!result.rows.length)return result;
 // Load raw cells only for authorized evidence on this exact displayed page;
 // compare fingerprint again to reject a source/version changing mid-read.
 const detailRows=await paged((start,end)=>db.from('motil_whatsapp_laboratory_review_priority_v2')
   .select(ROW_KEYS+',content_fingerprint,headers,source_cells').eq('organization_id',org)
   .in('attachment_id',[...new Set(result.rows.map(row=>row.attachmentId))])
   .in('message_id',[...new Set(result.rows.map(row=>row.messageId))])
   .in('table_index',[...new Set(result.rows.map(row=>row.tableIndex))])
   .in('row_index',[...new Set(result.rows.map(row=>row.rowIndex))])
   .order('message_id').order('attachment_id').order('table_index').order('row_index').range(start,end));
 const finalGroups=await db.from('motil_whatsapp_groups').select('id,display_name,chat_id,enabled,organization_id')
   .eq('organization_id',org).in('id',[...groupModes.keys()]).limit(51);
 if(finalGroups.error||!finalGroups.data||finalGroups.data.length!==groupModes.size||
   finalGroups.data.some(g=>g.organization_id!==org||!groupModes.has(g.id)||!groupPermittedForMode(g,groupModes.get(g.id))))
   throw Error('LAB_SOURCE_SCOPE_CHANGED');
 return attachLabPageDetails(result,detailRows,org);
}
