// V2 is a read-only evidence reader; V1 receipts and their interpretation remain unchanged.
import {parseTransferSheets,classifyTransferRows,MAX_CANDIDATES,MAX_SHEETS} from './historical-transfer-review.mjs';

export const TRANSFER_REVIEW_V2='transfer-review-v2';
const norm=value=>typeof value==='string'?value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim():'';
const cellValue=cell=>cell&&typeof cell==='object'&&'v'in cell?cell.v:cell;
const literal=cell=>cell&&typeof cell==='object'&&cell.f?'':norm(cellValue(cell));
const identifierLabels=new Set(['producto','codigo','sku']);
const quantities=new Set(['cantidad','qty','cant','cantidad solicitada','cantidad despachada','cantidad recibida','cantidad enviada','cantidad entregada','cantidad traslado','cantidad a trasladar','cantidad a enviar','cantidad a entregar','unidades','cant solicitada','solicitado','pedido','cantidad pedido','cantidad pedida','cant despachada','despachado','cant entregada','entregado','cant enviada','enviado','cant recibida','recibido','recepcionado','stock','saldo','diferencia','existencia','existencias','stock disponible','saldo actual']);
const recognizedRoles=new Set(['entregar','check','gd traslado','sbs','compras','label','pegar']);
const knownLayouts={
 entregar:[['producto','cantidad','descripcion']],
 check:[['producto',null,'descripcion','cantidad'],['producto',null,'descripcion','qty'],['producto','descripcion','cantidad'],['codigo',null,'descripcion','qty'],['codigo',null,'producto','qty',null,'destino']],
 'gd traslado':[['producto','descripcion','cantidad']],
 other:[['sku','descripcion','qty'],['sku',null,'descripcion','qty'],['producto','descripcion','qty'],['producto','descripcion','cantidad'],['producto','cantidad','descripcion'],['codigo','cantidad'],['numero','fecha',null,'producto','descripcion','cantidad']],
};
const explicitFields={
 origin:['origen','bodega origen','bodega de origen','desde'],
 destination:['destino','bodega destino','bodega de destino','hacia'],
 unit:['unidad','u m','um','unidad de medida','unidad medida'],
 date:['fecha','fecha traslado','fecha despacho','fecha de traslado','fecha de despacho'],
 reference:['folio','referencia','guia despacho','guia de despacho','n guia','nro guia'],
};
function matchesLayout(labels,layout){return layout.every((label,index)=>label===null||labels[index]===label);}
function sourceRole(sheet){const role=norm(sheet.name);return recognizedRoles.has(role)?role:'other';}
function decideSheet(sheet){
 const role=sourceRole(sheet),head=sheet.matrix[0]??[],labels=head.map(literal);
 const isPurchaseRegister=labels[0]==='producto'&&labels[1]==='descripcion'&&labels[2]==='cantidad'&&labels[4]==='numero'&&labels[5]==='fecha'&&labels[11]==='bodega';
 const auxiliary = role==='sbs'?'catalog_reference':role==='compras'||(role==='gd traslado'&&isPurchaseRegister)?'purchase_or_guide_history_reference':role==='label'?'label_reference':role==='pegar'?'paste_reference':null;
 if(auxiliary)return {role,kind:auxiliary,review:role==='gd traslado'||(role==='sbs'&&!(labels[0]==='codigo'&&labels[1]==='producto'&&!labels.some(v=>quantities.has(v))))};
 if(sheet.hidden||sheet.hiddenRows?.includes(0))return {role,kind:'review_only',review:true,reason:'hidden_header'};
 if(isPurchaseRegister)return {role,kind:'purchase_or_guide_history_reference',review:true};
 const layout=knownLayouts[role]?.find(pattern=>matchesLayout(labels,pattern));
 if(!layout)return {role,kind:'review_only',review:true,reason:'layout_not_verified'};
 const identity=layout.findIndex(v=>identifierLabels.has(v));
 const qty=layout.findIndex(v=>v==='cantidad'||v==='qty');
 const desc=layout.indexOf('descripcion')>=0?layout.indexOf('descripcion'):layout[identity]==='codigo'?layout.indexOf('producto'):-1;
 const identityLabels=labels.filter((v,i)=>identifierLabels.has(v)&&i!==desc);
 if(identity<0||qty<0||identityLabels.length!==1||labels.filter(v=>quantities.has(v)).length!==1)
  return {role,kind:'review_only',review:true,reason:'ambiguous_identity_or_quantity'};
 const columns={sku:identity,description:desc,quantity:qty};
 for(const [field,aliases] of Object.entries(explicitFields)){
  const matches=labels.flatMap((label,i)=>aliases.includes(label)?[i]:[]);
  if(matches.length>1)return {role,kind:'review_only',review:true,reason:'ambiguous_explicit_field'};
  columns[field]=matches[0]??-1;
 }
 if(Object.values(columns).some(i=>i>=0&&sheet.hiddenColumns?.includes(i)))
  return {role,kind:'review_only',review:true,reason:'hidden_header_column'};
 const kind=role==='entregar'?'dispatch_list':role==='check'?'verification_list':role==='gd traslado'?'guide_list':'unverified_list';
 return {role,kind,columns,headerLabel:labels[identity],review:true};
}

const OPERATIONAL_PRIORITY={check:0,entregar:1,'gd traslado':2};
// Profiles store only recognized structural labels. Require complete literal row-1 labels
// and apply exactly the same parser layout/ambiguity rules as a real sheet.
export function selectOperationalProfileSignatures(profile){
 if(profile?.version!=='transfer-format-v1'||!Array.isArray(profile.sheets)||profile.sheets.length>MAX_SHEETS)return [];
 const signatures=[],seen=new Set();
 for(const sheet of profile.sheets){
  if(!sheet||!Number.isInteger(sheet.sheet)||sheet.sheet<1||sheet.sheet>MAX_SHEETS||seen.has(sheet.sheet))return [];
  seen.add(sheet.sheet);
  if(!Object.hasOwn(OPERATIONAL_PRIORITY,sheet.role)||sheet.hidden!==false||!Array.isArray(sheet.candidates))continue;
  const headers=sheet.candidates.filter(row=>row?.row===1);
  if(headers.length!==1)continue;
  const row=headers[0];
  if(!Array.isArray(row.labels)||row.labelCount!==row.labels.length||row.labels.length<3||row.labels.length>12)continue;
  const positions=new Set();const head=Array.from({length:50},()=>null);let valid=true;
  for(const label of row.labels){
   if(!label||!Number.isInteger(label.column)||label.column<1||label.column>50||positions.has(label.column)||
    typeof label.label!=='string'||label.label!==norm(label.label)||!label.label||label.formula!==false||label.hidden!==false){valid=false;break;}
   positions.add(label.column);head[label.column-1]={v:label.label};
  }
  if(!valid)continue;
  const decision=decideSheet({name:sheet.role,matrix:[head],hidden:false});
  if(!decision.columns||!['verification_list','dispatch_list','guide_list'].includes(decision.kind))continue;
  signatures.push({sheetOrdinal:sheet.sheet,role:decision.role,kind:decision.kind,headerLabel:decision.headerLabel,columns:decision.columns,priority:OPERATIONAL_PRIORITY[sheet.role]});
 }
 return signatures.sort((a,b)=>a.priority-b.priority||a.sheetOrdinal-b.sheetOrdinal);
}

const canonicalHeader={sku:'Código',description:'Descripción',quantity:'Cantidad',origin:'Origen',destination:'Destino',unit:'Unidad',date:'Fecha',reference:'Folio'};
function projectedSheet(sheet,columns){
 const fields=Object.keys(canonicalHeader);
 return {...sheet,matrix:[fields.map(field=>canonicalHeader[field]),...sheet.matrix.slice(1).map(row=>fields.map(field=>columns[field]>=0?row[columns[field]]:null))],
  hiddenColumns:fields.flatMap((field,i)=>sheet.hiddenColumns?.includes(columns[field])?[i]:[])};
}
function groupObservations(observations){
 const keyed=new Map();
 for(const observation of observations){
  // A product group is only a review grouping within this workbook, NEVER a transfer line.
  const key=observation.canonicalProductId?'product:'+observation.canonicalProductId:'unresolved:'+observation.sheetOrdinal+':'+observation.row;
  const group=keyed.get(key)??{key,canonicalProductId:observation.canonicalProductId,observations:[]};
  group.observations.push(observation);
  keyed.set(key,group);
 }
 return [...keyed.values()].map(group=>{
  const quantities=[...new Set(group.observations.map(row=>row.quantity).filter(value=>value!==null))];
  const ordinals=new Set(group.observations.map(row=>row.sheetOrdinal));
  const reasons=new Set(group.observations.flatMap(row=>row.reasons));
  if(group.observations.length>1)reasons.add('multiple_observations_same_sku');
  if(ordinals.size>1)reasons.add('possible_cross_sheet_duplicate');
  if(group.observations.length>ordinals.size)reasons.add('possible_repeated_lines');
  if(quantities.length>1)reasons.add('quantity_conflict');
  return {...group,observationCount:group.observations.length,sheetCount:ordinals.size,observedQuantities:quantities,
   // Do not sum, choose, or mark any quantity as an accepted transfer.
   approvedQuantity:null,status:'review_required',reasons:[...reasons]};
 });
}
export function parseTransferEvidenceV2(sheets,filename,catalog,warehouses,{allowedSheetOrdinals=null}={}){
 const observations=[],sheetDecisions=[],warnings=[];
 if(sheets.length>MAX_SHEETS)warnings.push('sheet_limit_exceeded');
 for(const [index,sheet] of sheets.slice(0,MAX_SHEETS).entries()){
  const sheetOrdinal=index+1;
  const decision=allowedSheetOrdinals&&!allowedSheetOrdinals.has(sheetOrdinal)?{role:sourceRole(sheet),kind:'not_selected_reference',review:true,reason:'not_in_verified_selective_signature'}:decideSheet(sheet);
  sheetDecisions.push({sheetOrdinal,sheet:sheet.name,role:decision.role,kind:decision.kind,review:decision.review,reason:decision.reason??null,
   hidden:Boolean(sheet.hidden),truncated:Boolean(sheet.truncated),observationCount:0});
  if(!decision.columns)continue;
  const projected=projectedSheet(sheet,decision.columns);
  const result=classifyTransferRows(parseTransferSheets([projected],filename),catalog,warehouses);
  for(const row of result.rows){
   if(observations.length>=MAX_CANDIDATES){warnings.push('observation_limit_exceeded');break;}
   const identityTrusted=!row.reasons.includes('sku_formula')&&!row.reasons.includes('hidden_source');
   const canonicalMatched=Boolean(row.canonicalProductId)&&identityTrusted;
   const reasons=[...row.reasons,'document_requires_review'];
   if(!identityTrusted)reasons.push('sku_source_not_verified');
   if(decision.kind==='unverified_list')reasons.push('unverified_sheet_role');
   if(decision.headerLabel==='producto'&&!canonicalMatched)reasons.push('product_label_not_verified_as_sku');
   if(sheet.truncated)reasons.push('sheet_truncated');
   // The literal header, source column and row are retained separately from the canonical link.
   observations.push({...row,canonicalProductId:canonicalMatched?row.canonicalProductId:null,sku:canonicalMatched?row.sku:null,observedProduct:row.sku,sheetOrdinal,role:decision.role,
    kind:decision.kind,sourceIdentityLabel:decision.headerLabel,sourceIdentityColumn:decision.columns.sku+1,
    sourceQuantityColumn:decision.columns.quantity+1,state:'review_required',reasons:[...new Set(reasons)]});
   sheetDecisions.at(-1).observationCount++;
  }
  warnings.push(...result.warnings);
 }
 const groups=groupObservations(observations);
 return {parserVersion:TRANSFER_REVIEW_V2,status:'review_required',sheetCount:sheets.length,sheetDecisions,groups,
  observationCount:observations.length,reviewGroupCount:groups.length,canonicalProductGroupCount:groups.filter(group=>group.canonicalProductId).length,
  possibleDuplicateGroupCount:groups.filter(group=>group.observationCount>1).length,warnings:[...new Set(warnings)],
  movementCount:0,stockChanged:false};
}

// Cross-document comparison uses only complete explicit guide identities, never filename hints.
// Different occurrences are flagged for human review, not deduplicated into movements.
export function crossDocumentGuideReview(receipts){
 if(!Array.isArray(receipts)||receipts.length>263)throw new Error('receipt_cohort_limit');
 const seen=new Set(),identities=new Map();
 for(const receipt of receipts){
  if(receipt.parserVersion!==TRANSFER_REVIEW_V2||!/^[0-9a-f]{64}$/.test(receipt.sourceSha256)||seen.has(receipt.sourceSha256))throw new Error('receipt_identity_invalid');
  seen.add(receipt.sourceSha256);
  for(const group of receipt.groups){
   for(const row of group.observations){
    if(row.kind!=='guide_list'||row.reasons.some(reason=>reason!=='document_requires_review')||!row.canonicalProductId||row.quantity===null||!row.reference||!row.dateReference||!row.originWarehouseCode||!row.destinationWarehouseCode||!row.unit)continue;
    const key=JSON.stringify([row.canonicalProductId,row.quantity,row.reference,row.dateReference,row.originWarehouseCode,row.destinationWarehouseCode,row.unit]);
    const matches=identities.get(key)??[];
    matches.push({sourceSha256:receipt.sourceSha256,sheetOrdinal:row.sheetOrdinal,row:row.row});
    identities.set(key,matches);
   }
  }
 }
 const possibleDuplicates=[...identities.values()].filter(matches=>new Set(matches.map(match=>match.sourceSha256)).size>1);
 return {documentCount:seen.size,possibleCrossDocumentDuplicateGroups:possibleDuplicates,approvedTransferCount:0,stockChanged:false};
}
