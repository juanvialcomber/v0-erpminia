export const FINANCE_NATIVE_ACTION_PROMPT='¿Qué puedo resolver hoy en MOTIL?';
export const FINANCE_NATIVE_ACTIONS_HREF='/dashboard/finanzas/pagos#acciones-motil';

export function isFinanceNativeActionsQuestion(value){
  if(typeof value!=='string')return false;
  const text=value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  if(/\b(factura|oc|vale)\s+(?:n[ºo.]?\s*)?\d|\brpr\b/.test(text))return false;
  return /\bmotil\b/.test(text)&&(/\bque puedo resolver\b/.test(text)||/\bacciones (de (finanzas|tesoreria) )?en motil\b/.test(text)||/\bcomo (empezamos|empiezo) a usar motil\b/.test(text));
}

export function financeNativeActionLink(ref){
  if(ref?.source!=='motil_finance_native_actions'||ref.href!==FINANCE_NATIVE_ACTIONS_HREF)return null;
  return {source:ref.source,href:ref.href,label:'Abrir acciones en MOTIL'};
}

export function financeNativeActionsAnswer(){
  return 'Trabajo nuevo en MOTIL · Laudus queda como respaldo histórico.\n\n'
    +'1. Si la factura nueva todavía no tiene obligación aprobada, inicia o completa el flujo de Compras: OC, respaldo recibido y aprobación. No copies un saldo histórico como si fuera una factura nueva.\n\n'
    +'2. Si la obligación ya está aprobada en MOTIL, Tesorería define el vencimiento con el documento. Si el dinero ya salió, registra la fecha, monto y referencia reales.\n\n'
    +'3. Si el pago ya está registrado, concílialo contra el comprobante bancario. No lo registres otra vez.\n\n'
    +'Abre las acciones de Tesorería para ver las obligaciones nativas. Yo no apruebo, transfiero ni marco pagos desde el chat.';
}
