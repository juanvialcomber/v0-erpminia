const text = v => typeof v==='string' && v.trim() && !/^(?:[-—–]+|s\/?i|s\/?d|n\/?a|null|sin (?:datos|informaci[oó]n|registro))$/i.test(v.trim()) ? v.trim():null;

const dateFormat = new Intl.DateTimeFormat('es-CL',{dateStyle:'medium',timeZone:'America/Santiago'});
const validDay = value => {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const t=Date.parse(value);
  return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===value;
};
export function actionableHseDate(value){
  const s=text(value);
  if(!s)return null;
  if(validDay(s))return s.split('-').reverse().join('-');
  if(!validDay(s.slice(0,10)) || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(s))return null;
  const timestamp=Date.parse(s);
  return Number.isFinite(timestamp)?dateFormat.format(timestamp):null;
}

export function hseReviewChecklist(kind,record){
  const entry=(label,present,missing)=>({label,present:Boolean(present),missing});
  const status=entry('Estado del registro',text(record.status),'No figura un estado en el registro.');
  if(kind==='incident')return [
    entry('Fecha del incidente',actionableHseDate(record.date_occurred),'No consta una fecha válida del incidente.'),
    entry('Ubicación reportada',text(record.location),'No consta la ubicación del incidente.'),
    entry('Descripción reportada',text(record.description),'No hay una descripción asociada en esta ficha.'),
    entry('Responsable asignado',text(record.assigned_to),'No consta una asignación en esta ficha.'),
    status,
  ];
  if(kind==='inspection')return [
    entry('Fecha realizada',actionableHseDate(record.actual_date),'La fecha programada no confirma que se realizó.'),
    entry('Alcance o área registrada',text(record.scope),'Esta ficha no identifica el alcance de la inspección.'),
    entry('Notas de la inspección',text(record.notes),'No hay notas disponibles; esto no significa cero hallazgos.'),
    status,
  ];
  if(kind==='risk')return [
    entry('Fecha de última revisión',actionableHseDate(record.last_review_date),'Una próxima revisión no confirma una revisión pasada.'),
    entry('Área o proceso registrado',text(record.process_or_area),'Esta ficha no identifica el área o proceso.'),
    entry('Control descrito',text(record.current_controls),'No hay una descripción del control en esta ficha.'),
    entry('Responsable del riesgo',text(record.risk_owner),'No consta un responsable del riesgo.'),
    status,
  ];
  return [];
}
