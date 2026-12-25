export const HANDOFF_PATH='/dashboard/traspasos';

export function handoffPilotKey(values) {
  return Array.isArray(values)&&values.length===1&&['com02','servicio'].includes(values[0])?values[0]:null;
}

const reviewSteps={
  com02:{
    owner:'Compras y Bodega',
    action:'Contrastar la línea de la OC y la recepción con la línea del vale y su salida registrada. Luego Mantenimiento verifica la asignación a la misma OT.',
  },
  servicio:{
    owner:'Legal',
    action:'Contrastar la referencia de Ingeniería con la conformidad del servicio y el contrato o anexo aplicable. Finanzas revisa la factura y el pago por separado.',
  },
};

export function handoffNextStep(caseFile,{data,error,isValidating}={}) {
  const initial={owner:caseFile.nextOwner,action:caseFile.nextAction};
  const unverified=(status)=>({...initial,status,label:'Paso inicial previsto'});
  if (isValidating&&!data) return unverified('Consultando constancia…');
  if (error||data?.available!==true) return unverified('Constancia no verificable en esta consulta');
  if (data.record===null) return {...initial,status:caseFile.state,label:'Siguiente responsable'};
  const timestamp=data.record?.recordedAt;
  if (typeof timestamp!=='string'||!Number.isFinite(Date.parse(timestamp))||!reviewSteps[caseFile.key]) {
    return unverified('Constancia no verificable en esta consulta');
  }
  return {...reviewSteps[caseFile.key],status:'Referencia registrada · respaldo por revisar',label:'Siguiente responsable'};
}

export function handoffBrief(caseFile,step) {
  if (!caseFile?.title||!Array.isArray(caseFile.stages)) return '';
  const current=step??{owner:caseFile.nextOwner,action:caseFile.nextAction,status:caseFile.state,label:'Siguiente responsable'};
  return [
    'Revisión interna · '+caseFile.title,
    'Estado: '+current.status,
    current.label+': '+current.owner,
    'Qué verificar: '+current.action,
    '',
    ...caseFile.stages.map(stage=>stage.area+': '+stage.proof),
    '',
    'Para cerrar: '+caseFile.closeProof,
    'Texto de trabajo. No acredita aceptación ni registra cambios.',
  ].join('\n');
}
