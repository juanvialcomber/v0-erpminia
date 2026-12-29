# MOTIL · programación nocturna por bloques de una hora

> **Política prospectiva six-half-hour-v1**: el manifiesto canónico propone
> hasta seis tareas, 23:15–02:15 Chile, un slot de 30 minutos cada una.
> Sólo un PR draft, scopes disjuntos y CI exacto previo. Exige una autorización
> verificada de capacidad que vincule night/runId/baseSha/manifestDigest/expiry.
> El límite de cinco horas y la expiración de los permisos anteriores se
> conservan. Las referencias de tres bloques de una hora y ventanas de
> recuperación siguientes documentan el contrato histórico; no autorizar
> por ellas un nuevo turno o permiso. La activación efectiva del horario
> depende de la configuración verificada del único ejecutor existente.
> Ver docs/motil-nightly-capacity-v2.md.


El chequeo único de las 00:17 UTC (21:17 Chile en verano, 20:17 en invierno) conserva un solo job/build. Luego de aprobar los diez controles de calidad, en el primer intento programado o en el fallback manual explícito aquí descrito, selecciona hasta tres funcionalidades reales, ordenadas por prioridad, de un manifiesto revisado por el dueño. Las rutas de cada bloque deben ser disjuntas; no se inventan tareas. Hoy hay tres candidatas verificadas: Geología, Planta y Minas (MIN-02, exportación del listado de excepciones visible). Ninguna comparte archivos ni cambia datos oficiales.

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
no futuros y con antigüedad del informe < 5 horas. Debe rechazarse el plazo
de recuperación posterior a las 04:00 Chile. El selector retorna la hora real
de ventana (`-03`) y `deadlineAt` (mínimo de fin de ventana/permiso/vigencia del informe);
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


## Fallback de auditoría manual autorizado (no cambia el cron)

Esta ruta es **opt-in**, no una conversión de una corrida diagnóstica. Cuando
GitHub no inicia la corrida de la noche, Juan puede ejecutar desde GitHub
Actions el workflow actual en `main`, ingresando `manual_recovery_night`
con la fecha Chile de la noche (YYYY-MM-DD). Vacío conserva el diagnóstico
ordinario sin plan de valor. No se ejecuta una nueva auditoría si existe un
recibo natural elegible. No usar reruns/attempt 2, otro actor, ref o SHA.
El workflow comprueba el actor y triggering_actor del propietario en el
contexto de GitHub y en REST, la fecha a partir de created_at y los diez
controles. Produce los mismos artefactos de informe y plan, con la marca
`manualRecovery: {night, actor: "juanvialcomber"}` solamente para ese candidato.
No se modifica el evento, no se añaden permisos, cron ni jobs, ni se usa QA
de otros commits. El informe manual ordinario no adquiere esa propiedad.

El guard `chooseHourlyBlock` sigue siendo una función pura y no autentica
por sí mismo ninguna prueba externa. Antes de **cualquier** reserva,
para ambos carriles, el ejecutor debe recuperar **todos** los runs relevantes
del workflow exacto de esa noche, con sus páginas, jobs y artefactos,
incluidos los disparos manuales. Debe comprobar repositorio, path y ref
exactos mediante REST, identidad de artifacts (run, intento, SHA), informe
verde y plan candidato generado por ese mismo workflow; ni los outputs
supuestos ni un resultado verde de otro job son una prueba.

Nuevos argumentos de la función:
- `auditInventoryComplete: true` únicamente con inventario completo y
  verificable; `auditRuns`: array de objetos normalizados de esa noche:
  `{id: String(run.id), attempt: run.run_attempt, sha: run.head_sha,
  event: run.event, createdAt: run.created_at, status, conclusion, candidate}`.
  `candidate: true` exige el run completo y verde, intento 1, todos los jobs
  y artefactos exactos/verificados, más plan candidato; `false` exige prueba
  terminal de ausencia de candidato (p. ej., diagnóstico ordinario sin plan);
  `null` indica pendiente o evidencia no verificable. No omitir candidatos
  ya adquiridos aunque llegue el cron natural después.
- Para el manual: `audit.actor`, `audit.triggeringActor` desde REST,
  `audit.manualRecoveryNight` de la marca del plan verificado, `audit.createdAt`,
  `audit.reportGeneratedAt`, `plan.generatedAt` (orden estricto y antigüedad
  del informe inferior a 5 horas). `manualAuthorization` es la decisión
  **independientemente verificada** del dueño de usar ese recibo, con
  `{ownerApproved: true, night, runId, baseSha, manifestDigest, expiresAt}`
  exactos del candidato; no construirla solo desde un resultado de QA, ni
  deducirla de la aprobación de un PR. Fijar la expiración de acuerdo al
  alcance explícito de la autorización y nunca más tarde de las 04:00 Chile.

La primera reserva toma el candidato elegible más antiguo del **main exacto**,
ordenando createdAt y el ID numérico. Si un run anterior sigue sin
clasificarse, HOLD hasta verificarlo; no suponer fallas ni inventar candidatos.
El ejecutor relee el inventario y debe usar creación atómica de rama y CAS
del ref como antes. Una vez reservado, `MOTIL_VALUE_RUN`,
`MOTIL_VALUE_NIGHT`, `MOTIL_VALUE_BASE` y la historia all-state impiden
cambiar al run tardío, crear otra rama o volver a reclamar un slot. Si el
run natural aparece después, el PR ya reservado continúa exclusivamente
desde el recibo original mientras siga vigente; un plan de otro run no
puede anexarse. Si una reserva no tiene su commit, detener. No se abre otra
rama/PR aunque falten bloques. No habilitar un cuarto bloque.
La fecha/hora de fin es la más temprana entre fin del slot, expiración
aprobada y 5 horas desde el informe; revalidar antes de cada efecto.
Para usar 03:00–04:00 se necesita además `recoveryAuthorization` explícito
del dueño: el permiso de fallback manual no extiende los horarios normales.

Este cambio requiere actualizar el lector externo de los cuatro slots antes
de habilitarlo: recuperar ambos tipos de runs, clasificar exactos artefactos,
pasar los nuevos argumentos y no seleccionar por horario ni por conveniencia.
Al probar el cambio en PR, el recibo de main anterior no autoriza el nuevo SHA:
solo después de merge (con revisión de Juan) se puede iniciar un nuevo run
explícito para el SHA vigente. No hacer merge ni volver a ejecutar esta noche
solo para simular que el atraso ya está resuelto. No se toca Monitor, producción,
Worker de QA ni crons.

## Vigencia prospectiva del recibo (28/12)

Una vez integrado este cambio y únicamente para el main exacto que lo contiene,
la vigencia de un informe verificable es de cinco horas exclusivas desde su
generación, también en el carril natural. El productor y consumidor comparten
la constante y la cronología de evidencia. Los tres slots de una hora quedan
intactos; no se prorroga ninguna firma anterior ni se reabre una noche cerrada.
El ejecutor debe respetar deadlineAt (mínimo del fin del slot, antigüedad
máxima y cualquier expiración aprobada). Un recibo cuya expiración firmada
sea anterior sigue venciendo antes. Esto no adelanta el inicio del cron de
GitHub ni permite omitir el CI exacto de la tarea anterior.

### Candidato de continuidad MON-CONTINUOUS-02 (sin activación)

El selector conserva la agenda y el contrato existente por defecto. La
opción `continuousAuthorization` únicamente se considera si la decisión del
dueño vincula la política continuous-v1, noche, run, SHA, digest y vencimiento
exactos, y el coordinador ha verificado su checkpoint persistido. Aún aplica
la autorización separada de capacidad seis, la vigencia del recibo,
inventario completo, PR draft único, orden, alcance y CI exacto. La hora
del primer turno y el cierre 02:15 Chile no cambian; la decisión usa el
ordinal real de la tarea, no una hora inventada. Marcador nuevo
`MOTIL_VALUE_CONTINUOUS=continuous-v1` y `MOTIL_VALUE_SLOT=YYYY-MM-DD-step-N`
excluyen el carril antiguo. No crear una segunda rama si la primera sigue
sin resolver, ni migrar marcadores de un draft existente.

`continuousOfficialNext` adapta la salida del selector al contrato
`officialNext` del candidato de Monitor #384 (checkpoint verificado,
commit/pr exacto, plan y lista de tareas exactos). No autentica al dueño
ni descarga recibos; requiere un adaptador de fuente de confianza que
pruebe ambos, antes de ejecutar. La política es inerte hasta la aprobación
y certificación de la transición real; no hay cambio de cron, Worker,
permisos, base de datos, proveedor ni automatización. Pendiente conectar
el verificador oficial de fuentes y el controlador único, ampliar el
observador Monitor para el marcador ordinal y adaptar PP sin quitar su
gate privado. No contar la decisión de un selector como entrega.

## REC-DAY-01 — Recuperación diurna explícita

El contrato nuevo es independiente de los slots nocturnos. No modifica sus
permisos, vigencia, código de auditoría ni condiciones de revisión y CI.
La revisión diurna puede preparar el expediente al terminar el turno fallido.
La admisión de escritura es opt-in mediante `daytimeAuthorization` y
`motil-daytime-recovery-v1`; sin esa autorización el guard nocturno se conserva,
y un plan con marca diurna no se puede consumir por el carril antiguo.

### Alcance

- Ventana **08:30–18:00 Chile**, exclusiva en el cierre, con fecha local real
  y noche inmediatamente anterior. Se eligió este rango para separar ambos
  turnos nocturnos y permitir la revisión matinal. Aprobación por tarea de
  hasta 60 minutos desde su emisión, nunca más allá de la ventana, del
  vencimiento del dueño, del lease ni de cinco horas desde el informe.
- Una sola recuperación de una tarea no reservada por noche fallida.
  Los IDs ya reservados se retiran según la historia all-state existente,
  incluso cuando el PR se cerró sin merge. No reabrir PR cerrados, no anexar
  a un PR bajo otro recibo, no reservar otros slots ni tocar #311. Si existe
  cualquier PR abierto o ejecución activa, HOLD. La recuperación crea el
  único draft determinista `codex/motil-value-<id>`; la tarea siguiente de
  una noche con PR cerrado requiere ser realmente pendiente, sin marcador
  previo de reserva. Un PR abierto se entrega a revisión, no se replica.
- No tocar datos oficiales, OT, API, base de datos, credenciales, permisos,
  workflows, otros proyectos, ni realizar merge o deploy. El release gate del
  nuevo commit, sus pruebas focales y revisión siguen siendo obligatorios.

### Entrada confiable

El coordinador único verifica antes de emitir y consumir el permiso:

1. Noche terminal sin ejecutor activo y causas reales (`audit_missing`,
   `audit_failed`, `audit_late`, `receipt_expired`, `main_changed`,
   `prior_ci_failed` o `slot_missed`). Construir el expediente `failureBytes`
   como JSON con protocol, repository, night, status=terminal, reason,
   runId (null para ausencia), observedAt (epoch ms), inventoryComplete=true,
   noActiveExecutor=true, pendingTaskIds en orden del manifiesto y runs
   normalizados. El expediente se comprueba contra la fuente de decisiones
   e inventario real; la lista aprobada no se deduce de un error genérico.
2. Nueva auditoría de lectura del SHA actual, intento 1, desde el workflow
   existente `.github/workflows/motil-audit-only.yml` (ID 472915404) con
   intent autorizado, nonce y noche previa. El disparo es responsabilidad
   del productor autorizado, no del selector. REST verifica repo, ref,
   workflow, SHA, actor/triggering_actor, run y cronología. Descargar los
   bytes exactos del informe y del recibo n3-audit-intent; verificar sus
   huellas, cruce de nonce/run/SHA y diez controles completos. No reutilizar
   un diagnóstico genérico, un run antiguo, una firma vencida o un informe
   de otro commit.
3. Inventario REST completo, tanto schedule como workflow_dispatch de ambos
   workflows relevantes desde la ocurrencia nocturna hasta now, incluidos
   otro SHA, llegadas tardías, diagnósticos y estados pendientes. El guard
   exige identidad con los runs del expediente hasta observedAt y un único
   nuevo candidato. Pendiente o evidencia ambigua bloquea. Cada registro
   contiene id (string), sha, event, attempt, createdAt, repository,
   headBranch, workflow, status, conclusion y candidate. No hacer
   truncamiento ni convertir desconocidos en falsos.
4. Historia all-state por cada ID de las ramas canónicas
   `codex/motil-value-<id>` y `feature/<id>`, con metadatos exactos de PRs y
   refs; branches[id] indica existencia de cualquiera de esas ramas, history[id]
   su unión completa. Inventario abierto exacto y vacío. Verificar además
   cada daytimeCompleted contra el PR integrado exacto y su merge ancestro
   del main actual; sólo entonces marcar completionInventoryVerified y su SHA.
   La selección exige la primera tarea elegible del expediente, sin retirar
   artificialmente IDs ni repetir MIN-02.
5. Permiso firmado Ed25519 específico de REC-DAY-01. El formato canónico está
   en `daytimePermitPayload`; vincula protocolo, repo, workflow, noche, día,
   SHA, digest del manifiesto, taskId, runId, actorId, nonce, digests exactos
   de report/recibo/expediente/decisión del dueño, lease, identidad del ejecutor,
   fence, revisiones y timestamps. Todos los digest son SHA-256 prefijados.
   La clave pública y autoridad deben venir de la fuente independiente
   aprobada por el dueño con su huella comprobada; una clave del artefacto
   o PR no sirve. El permiso no constituye por sí solo verificación de la
   decisión del dueño. No reutilizar el permiso de un turno anterior.

### Exclusión mutua y ciclo de admisión

`buildDaytimePlan(source)` valida esa evidencia y devuelve el plan exacto de
una sola tarea. El coordinador provee la identidad autenticada del ejecutor,
lease de ámbito repositorio y ledger duradero de claim de la noche. El lease
común debe cubrir los ejecutores de recuperación y los consumidores nocturnos,
o comprobar su liberación y que no exista otro ejecutor capaz de escribir.
Las banderas authority.sharedLeaseVerified y nightlyQuiescedVerified proceden
de comprobaciones independientes, no del agente ni del horario por sí solo.

`claimDaytimeBlock({readSource, compareAndClaim})` reobtiene el estado real,
ejecuta el mismo preflight y reclama atómicamente **ambos** registros en el
controlador: lease con revisión/fence/holder exactos y claim por (repo, noche)
con revisión exacta y estado unclaimed. El CAS transita lease y claim a claimed,
incrementa ambas revisiones y vincula permitDigest, taskId, holder y fence.
El claim nocturno persistente no se borra al vencer un lease; un timeout o
escritura ambigua se reconcilia, no se reintenta a ciegas.

El adaptador vuelve a leer las fuentes y ejecuta `chooseDaytimeBlock`. También
se integra en `chooseHourlyBlock` mediante daytimeAuthorization: sólo con
el lease y claim ya verificados de la misma reserva retorna execute/create
(reservationMarkers, lease/fence, parentSha y deadlineAt). El permiso aislado,
sin CAS confirmado, no habilita cambios. Revalidar con el guard oficial
después del CAS y **antes de cada efecto**, comprobar identidad exacta del
claim, hora, main, PR y ref y crear la rama atómicamente; si aparece la rama/PR,
no volver a crear ni reanudar de forma automática. La reserva en el PR debe
incluir las marcas devueltas. Los controles de CI existentes no se relajan:
un PR previo abierto bloquea, un SHA nuevo requiere auditoría fresca, y el
commit nuevo requiere el release gate exacto verde. No hay append diurno.

### Estado y activación

Este cambio implementa el selector oficial y el adaptador de claim con
pruebas deterministas, incluidas firmas Ed25519 válidas e inválidas,
candidatos obsoletos, carreras simultáneas, expiración y cambios de main.
Las pruebas simulan el CAS transaccional; no prueban que el controlador remoto
haya implementado ese CAS. El repositorio MOTIL no gestiona el ledger de
Monitor ni autentica por sí mismo la decisión del propietario. La conexión
del productor, firmante, fuente de autoridad y CAS duradero es un requisito
real para activar escrituras de recuperación diurna. Hasta certificarla, la
revisión matinal se mantiene en lectura y preparación. No se modifican los
workflows, crons, permisos, manifiesto de tareas ni configuración de despliegue.

## Standing owner approval (REC-DAY-02)
The one-time owner policy `motil-owner-standing-daytime-v1` is anchored
to the existing Monitor Ed25519 key and exact audit dispatcher identity.
Monitor binds the fresh verified source and exclusive durable claim to
a technical signed permit. No separate owner approval per SHA or audit
is requested under this policy. The daytime recovery remains one approved
task, no paid inference, and no production-data, permission or workflow edits.
The official `chooseDaytimeAutoMerge` gate allows only the exact claimed
task PR, a single scoped commit, complete release CI and Vercel verification.
Read actual source immediately before the expected-head merge and reconcile
the resulting production deployment. Legacy one-time permits do not gain
merge rights. No proof or lease means HOLD, never another PR.

If no preview exists for the PR head, prove the exact Vercel inventory is empty and both current main deployments are READY. A present preview must be READY. After merging, both projects must be READY on the actual merge SHA before closing the recovery.
