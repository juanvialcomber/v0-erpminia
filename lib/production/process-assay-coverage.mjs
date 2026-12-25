function numeric(value){
  if(typeof value!=='number'&&(typeof value!=='string'||value.trim()===''))return null;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:null;
}

function metric(values){
  return values.length?{min:Math.min(...values),max:Math.max(...values),avg:values.reduce((a,b)=>a+b,0)/values.length}:null;
}

export function summarizeProcessAssays(rows,exactCount){
  if(!Array.isArray(rows)||!Number.isSafeInteger(exactCount)||rows.length!==exactCount)return null;
  const ids=new Set();
  for(const row of rows){
    if(typeof row?.plant_shift_id!=='string'||!row.plant_shift_id||ids.has(row.plant_shift_id))return null;
    ids.add(row.plant_shift_id);
  }
  const assayed=rows.filter(row=>row.metallurgy_state==='assayed');
  const pendingRows=rows.filter(row=>row.metallurgy_state!=='assayed');
  const perField=(key)=>assayed.map(row=>numeric(row[key])).filter(value=>value!==null);
  const head=perField('head_grade'),conc=perField('concentrate_grade'),tail=perField('tailings_grade');
  const recovery=[];
  let reported=0;
  let derived=0;
  for(const row of assayed){
    const direct=numeric(row.recovery_reported);
    const alternative=numeric(row.recovery_by_grades_pct);
    if(direct!==null){recovery.push(direct);reported+=1;}
    else if(alternative!==null){recovery.push(alternative);derived+=1;}
  }
  return {totalShifts:rows.length,assayed:assayed.length,pending:pendingRows.length,pendingRows,
    coveragePct:rows.length?assayed.length/rows.length*100:null,
    headGrade:metric(head),concentrateGrade:metric(conc),tailingsGrade:metric(tail),recovery:metric(recovery),
    fieldEvidence:{head:head.length,concentrate:conc.length,tailings:tail.length,recoveryReported:reported,recoveryDerived:derived}};
}
