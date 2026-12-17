/** Count metadata must be exact and nonnegative. Failed reads are unknown. */
export function exactEvidenceCount(result) {
  return !result?.error && Number.isSafeInteger(result?.count) && result.count >= 0 ? result.count : null
}
export async function readEvidenceMetrics(queries) {
  const pairs = await Promise.all(Object.entries(queries).map(async ([key,query]) => {
    try { return [key, exactEvidenceCount(await query)] }
    catch { return [key,null] }
  }))
  return Object.fromEntries(pairs)
}
export function reviewEvidenceRows(areas,asOf) {
  if (!Array.isArray(areas)) return [['Evidencia operacional','Sin consulta disponible']]
  return [
    ['Evidencia operacional','Consulta',asOf??'Sin fecha'],
    ['Área','Estado de consulta','Indicador','Valor','Alcance'],
    ...areas.flatMap(area=> {
      const metrics = area.state==='restricted'?[]:area.metrics
      return metrics.length ? metrics.map(m=>[area.name,area.state,m.label,m.value??'N/D',area.note])
        : [[area.name,area.state,'Sin indicador','N/D',area.note]]
    }),
  ]
}
