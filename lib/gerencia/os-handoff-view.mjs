export const HANDOFF_PATH='/dashboard/traspasos';

export function handoffPilotKey(values) {
  return Array.isArray(values)&&values.length===1&&['com02','servicio'].includes(values[0])?values[0]:null;
}

export function handoffBrief(caseFile) {
  if (!caseFile?.title||!Array.isArray(caseFile.stages)) return '';
  return [
    'Revisión interna · '+caseFile.title,
    'Siguiente responsable: '+caseFile.nextOwner,
    'Primera verificación: '+caseFile.nextAction,
    '',
    ...caseFile.stages.map(stage=>stage.area+': '+stage.proof),
    '',
    'Para cerrar: '+caseFile.closeProof,
    'Texto de trabajo. No acredita aceptación ni registra cambios.',
  ].join('\n');
}
