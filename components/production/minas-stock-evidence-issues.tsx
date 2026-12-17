export type StockEvidenceIssue={
  field:'closure'|'peumo'|'don_jaime'|'transport'|'consumption'|'change'|'opening'|'closing';
  code:'no_workbook'|'outside_period'|'no_day'|'overlapping_sheets'|'duplicate_row'|'missing_row'|'incompatible_row'|'invalid_value'|'missing_value';
  sheet:string|null;
  row:number|null;
  sheets?:string[];
};

const fields:Record<StockEvidenceIssue['field'],string>={
  closure:'Cierre diario',peumo:'Extracción Peumo',don_jaime:'Extracción Don Jaime',transport:'Transporte informado',
  consumption:'Consumo de Planta',change:'Variación informada',opening:'Saldo inicial',closing:'Saldo final informado',
};
const reasons:Record<StockEvidenceIssue['code'],string>={
  no_workbook:'No hay una planilla de stock disponible.',
  outside_period:'La fecha queda fuera del período de la planilla.',
  no_day:'No se encontró un cierre válido para la fecha.',
  overlapping_sheets:'Más de una hoja cubre la fecha; no se eligió ninguna.',
  duplicate_row:'Hay más de una fila para la misma cifra.',
  missing_row:'No se encontró la fila correspondiente.',
  incompatible_row:'La unidad o el período de la fila no coincide con el cierre.',
  invalid_value:'La celda tiene un valor incompatible con este movimiento.',
  missing_value:'La celda del día necesario está vacía o falta el saldo anterior.',
};

export function MinasStockEvidenceIssues({issues}:{issues?:StockEvidenceIssue[]}) {
  if(!issues?.length)return null;
  return <section aria-label="Evidencia pendiente del cierre" className="space-y-2 rounded-md bg-muted/35 p-4">
    <h3 className="text-sm font-semibold">Qué revisar en la planilla</h3>
    <ul className="list-disc space-y-2 ps-5 text-sm">
      {issues.map(issue=><li key={issue.field} className="break-words">
        <strong>{fields[issue.field]}:</strong> {reasons[issue.code]}
        {issue.sheets?.length?<span className="block text-xs text-muted-foreground">Hojas: {issue.sheets.join(' · ')}</span>:issue.sheet?<span className="block text-xs text-muted-foreground">Hoja: {issue.sheet}{issue.row!==null?' · Fila '+issue.row:''}</span>:null}
      </li>)}
    </ul>
  </section>;
}
