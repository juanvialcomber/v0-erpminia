# MOTIL · programación nocturna por bloques de una hora

El chequeo único de las 00:17 UTC (21:17 Chile en verano, 20:17 en invierno) conserva un solo job/build. Luego de aprobar los diez controles de calidad y solo en el primer intento programado, selecciona hasta tres funcionalidades reales, ordenadas por prioridad, de un manifiesto revisado por el dueño. Las rutas de cada bloque deben ser disjuntas; no se inventan tareas. Hoy hay tres candidatas verificadas: Geología, Planta y Minas (MIN-02, exportación del listado de excepciones visible). Ninguna comparte archivos ni cambia datos oficiales.

El ejecutor ChatGPT/Codex despierta a las 23:15, 00:15 y 01:15 de Chile. Cada bloque es `[inicio, siguiente :15)`, hasta las 02:15 exclusivas; los minutos previos a cada corte pertenecen al bloque anterior, no habilitan una reserva nueva. Usa únicamente el recibo de la noche asociada a esa ocurrencia UTC, aunque la fecha civil cambie. Una auditoría que llega antes de terminar los bloques puede admitir trabajo pendiente en el siguiente bloque; fuera de la ventana el guard mantiene el bloqueo. El primer bloque crea una rama estable `codex/motil-value-<primer-id>` y un único PR en borrador. Los siguientes bloques se agregan como commits separados al mismo PR **solo** si el SHA del bloque anterior tiene CI completo verde, el PR sigue draft, main es idéntico al del recibo y los archivos son disjuntos. Revalidar todos los permisos y no tocar #311. Máximo tres bloques; no correr CI artificial ni abrir más PR. El único merge es decisión de Juan; si mergea antes de terminar, el worker detiene la noche. 

Cada bloque se reserva en el cuerpo del PR con una línea exacta `MOTIL_VALUE_TASK=<id>` antes de mover el ref. El historial all-state de las ramas deterministas del manifiesto retira tanto la tarea inicial como las reservadas en ese PR, incluso si se cerró sin merge. Mantener los IDs históricos en el manifiesto. Si hay duda, historial truncado, rama huérfana, PR anterior pendiente, falla o cambio de main, detener en vez de duplicar. Excepción #311 solo en el SHA exacto draft revisado. Nunca alterar producción, OT, DB, API, credenciales o workflows desde los bloques de valor. Sin modelos pagados ni Copilot.

Reporte por bloque: beneficio verificable, commit y tests focales, CI, costo externo confirmado y tiempo; registrar pendiente si no hubo QA autenticado. Una única revisión al día para Juan. Si se agotan tareas, avisar y esperar un nuevo backlog revisado.

El guard independiente `scripts/motil-nightly-hourly-block.mjs` recibe los metadatos REST comprobados y prueba la transición create → append → complete, la identidad de la noche al cruzar medianoche, reservas, CI previo y cadena de commits. Consultar su resultado antes de cada bloque; no reemplaza las comprobaciones de acceso ni los tests de la funcionalidad.


## Recuperación acotada por recibo (requiere habilitación expresa)
El productor #673 puede preparar un candidato de la misma noche hasta las
04:00 Chile. El consumidor ahora soporta una sola ventana de recuperación,
**03:00–04:00** Chile, únicamente si el ejecutor ha comprobado
una decisión del dueño que habilita la recuperación y entrega
`recoveryAuthorization` con `ownerApproved: true, night, runId, baseSha,
manifestDigest, expiresAt` exactos. No deducir esta decisión de un QA verde,
un plan candidato o una hora de inicio anterior. Sin esa decisión el contrato
actual de tres horarios sigue intacto. El objeto es un insumo externo
verificado, no una firma ni permiso que emita el selector.
El recibo completo debe ser natural, intento 1, SHA actual y diez controles,
artefactos presentes, y `audit.createdAt`, `audit.reportGeneratedAt`,
`plan.generatedAt` deben corresponder a la misma ocurrencia, en orden,
no futuros y con antigüedad del informe <= 90 min. Debe rechazarse el plazo
de recuperación posterior a las 04:00 Chile. El selector retorna la hora real
de ventana (`-03`) y `deadlineAt` (mínimo de fin de ventana/permiso);
no declarar trabajados los slots que se perdieron. No superar tres tareas
totales contando normales y recuperación, no recrear PR, rama ni reservas.
La revisión y CI exacta previa siguen obligatorias. No iniciar si el trabajo no
puede completarse antes de deadlineAt; el ejecutor revalida hora, main, estado
PR y permiso antes de **cada efecto**, conserva el lease/branch CAS y no
reintenta un efecto ambiguo. Esta PR cambia solo el selector puro, no configura
crons ni activa la recuperación. La prueba de deduplicación cubre la secuencia
de evidencia; no certifica transacciones atómicas en GitHub ni amplía mandatos.
El próximo paso es una habilitación explícita y disparador de solo lectura
que observe el recibo natural, respetando PP desde las 04:45 Chile.
