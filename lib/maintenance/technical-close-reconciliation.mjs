const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENT = /^[1-9]\d{0,17}$/;
export const RECONCILIATION_EVENTS = ['technical_close_meter_attached','technical_close_meter_validated','technical_close_time_resolved','technical_close_cost_finalized','technical_close_cost_center_assigned','technical_close_meter_unavailable'];
const textNote = value => typeof value === 'string' && value.trim().length >= 8 && value.trim().length <= 1500 ? value.trim() : null;
export function parseTechnicalCloseAction(body) {
  if (!body || !UUID.test(body.requestId || '') || !EVENT.test(body.closeEventId || '') || !body.payload || typeof body.payload !== 'object' || Array.isArray(body.payload)) return null;
  const p = body.payload;
  let payload;
  switch(body.action) {
    case 'attach_meter':
      if (!UUID.test(p.reading_id || '') || !textNote(p.evidence_note)) return null;
      payload={reading_id:p.reading_id,evidence_note:textNote(p.evidence_note)}; break;
    case 'validate_meter':
      if(!EVENT.test(p.attachment_event_id || ''))return null;
      payload={attachment_event_id:String(p.attachment_event_id)}; break;
    case 'resolve_time': {
      const note=textNote(p.evidence_note), verified=p.resolution==='verified';
      if(!EVENT.test(p.timer_event_id || '')||!note||!['verified','exclude'].includes(p.resolution)||
        (verified&&(!Number.isSafeInteger(p.verified_seconds)||p.verified_seconds<=0)))return null;
      payload={timer_event_id:String(p.timer_event_id),resolution:p.resolution,evidence_note:note,...(verified?{verified_seconds:p.verified_seconds}:{})}; break;
    }
    case 'finalize_cost':
    case 'mark_meter_unavailable':
      if(!textNote(p.evidence_note))return null;
      payload={evidence_note:textNote(p.evidence_note)};break;
    case 'assign_cost_center':
      if(!UUID.test(p.cost_center_id || '') || !textNote(p.evidence_note))return null;
      payload={cost_center_id:p.cost_center_id,evidence_note:textNote(p.evidence_note)};break;
    default:return null;
  }
  return {action:body.action,requestId:body.requestId,closeEventId:String(body.closeEventId),payload};
}
function id(value) {
  if(typeof value==='number'&&!Number.isSafeInteger(value))return null;
  const s=String(value??'');
  return EVENT.test(s)?s:null;
}
function object(value) { return value && typeof value==='object' && !Array.isArray(value)?value:{}; }
function note(value) {return typeof value==='string'?value:null;}
export function technicalCloseState(close, previous, events, { hasMeter=false, pendingSchedule=false }={}) {
  const closeId=id(close?.id), previousId=previous?id(previous.id):null;
  if(!closeId || (previous&&!previousId) || object(close?.payload).technical_close!==true)return null;
  const before=events.filter(e=>id(e.id)&&BigInt(id(e.id))<BigInt(closeId)&&(!previousId||BigInt(id(e.id))>BigInt(previousId)));
  const related=events.filter(e=>id(e.id)&&BigInt(id(e.id))>BigInt(closeId)&&id(object(e.payload).close_event_id)===closeId)
    .sort((a,b)=>BigInt(id(a.id))<BigInt(id(b.id))?-1:1);
  const last=kind=>related.filter(e=>e.event_type===kind).at(-1);
  const attached=last('technical_close_meter_attached'),validated=last('technical_close_meter_validated'),unavailable=last('technical_close_meter_unavailable'),cost=last('technical_close_cost_finalized');
  const time=before.filter(e=>['timer_pause','timer_terminate'].includes(e.event_type)&&object(e.payload).requires_time_review===true).map(e=>{
    const p=object(e.payload),eventId=id(e.id),decision=related.find(x=>x.event_type==='technical_close_time_resolved'&&id(object(object(x.payload).input).timer_event_id)===eventId);
    const start=note(p.unverified_start),end=note(p.unverified_end);
    const elapsed=Math.floor((Date.parse(end||'')-Date.parse(start||''))/1000);
    return {eventId,start,end,observedSeconds:Number.isSafeInteger(elapsed)&&elapsed>=0?elapsed:null,
      decision:decision?object(object(decision.payload).result):null};
  });
  const a=attached?object(object(attached.payload).result):null;
  const rawValidation=validated?object(object(validated.payload).result):null;
  const v=rawValidation?{reading_id:rawValidation.reading_id,meter_hours:rawValidation.meter_hours,recorded_at:rawValidation.recorded_at,schedule_id:rawValidation.schedule_id,next_due_meter:rawValidation.next_due_meter}:null;
  const unresolvedSchedule=Boolean(pendingSchedule)||(!validated&&before.some(e=>e.event_type==='preventive_meter_review_required'));
  return {closeEventId:closeId,closedAt:close.event_at,closedBy:close.actor_id,
    meterValidated:Boolean(validated)||(hasMeter&&!unresolvedSchedule), meterUnavailable:Boolean(unavailable), pendingSchedule:unresolvedSchedule,
    attachment:attached?{eventId:id(attached.id),actorId:attached.actor_id,readingId:a.reading_id,meterHours:a.meter_hours,recordedAt:a.recorded_at}:null,
    validatedMeter:v,timeSegments:time,
    costFinalized:cost?object(object(cost.payload).result):null};
}
export function verifiedDurationSeconds(value) {
  if(typeof value!=='string'||!/^\d{1,5}:\d{2}:\d{2}$/.test(value))return null;
  const [hours,minutes,seconds]=value.split(':').map(Number);
  if(minutes>=60||seconds>=60)return null;
  const total=hours*3600+minutes*60+seconds;
  return Number.isSafeInteger(total)&&total>0?total:null;
}
