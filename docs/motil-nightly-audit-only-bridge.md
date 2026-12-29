# MOTIL: conexión audit-only + selector continuo (candidato inactivo)

El audit-only (workflow 472915404) ya tiene prueba real diagnóstica
52517517722, 3m59s, 4550/4550 +3 pruebas, reporte y nonce verificados.
Ese run fue manual por el owner y **no** autoriza trabajo nocturno.

La ruta nueva acepta exclusivamente un sobre Ed25519
`N3_MOTIL_AUDIT_ONLY_QUALITY_V1`, firmado en Monitor tras verificar los
dos artefactos, app bot real, intento único y cola aprobada, con protocolo
canónico y clave pública aprobada por autoridad fuente-owned. La huella de
esa clave debe coincidir con la autoridad; no tomar claves de reportes/PR.

- `buildAuditOnlyPlan` conserva la selección oficial, historial, retiros,
  ramas y alcance. Valida SHA y bytes del manifiesto/reporte, identidad del
  run audit-only, expiración, IDs ordenados y límite de bloques firmado;
  cualquier tarea retirada, no elegible o fuera de alcance impide toda la
  propuesta, no se sustituye. Una cola firmada de 3 puede usar un manifiesto
  con tope 6 sin declararse autorizada para 6. Para 6 conserva la aprobación
  separada de capacidad. No modifica el manifiesto ni los horarios.
- `chooseHourlyBlock` requiere plan actual verificado por el ledger, sobre
  exacto, modo continuo, SHA/CI/commit chain intactos y cero otros PR
  (también el draft histórico protegido impide la ruta audit-only).
  Una auditoría verde sin sobre/plan firmado, owner manual o receipt
  viejo no habilita este carril. Los carriles antiguos conservan sus gates.
- El checkpoint Monitor conserva `queueDigest`, `auditDigest`,
  `authorityDigest`, `maxBlocks` y el límite firmado. El bridge
  `continuousOfficialNext` exige coincidencia de todos.
- El PR nocturno debe añadir exactamente
  `MOTIL_VALUE_AUDIT_ONLY=<qualityDigest>` junto a los marcadores
  `MOTIL_VALUE_CONTINUOUS=continuous-v1`, `MOTIL_VALUE_RUN`,
  `MOTIL_VALUE_BASE`, `MOTIL_VALUE_NIGHT`, `MOTIL_VALUE_CAPACITY`
  cuando corresponda, y un `MOTIL_VALUE_TASK`/ordinal
  `MOTIL_VALUE_SLOT=YYYY-MM-DD-step-N` por commit. El legacy no puede
  anexar a ese draft. CI exacta obligatoria antes del siguiente commit.

Ningún workflow importa la ruta nueva. No firma real, no App, ni reserva,
PR de valor, cron, migración, merge o ejecución con este candidato.
QA local 47/47 pruebas de selectores incluidas 6 nuevas y prueba cruzada
6/6 usando directamente el serializador del candidato Monitor. Se requiere
CI de release exacta del candidato antes de aprobar. Integración real
pendiente de provisionar y verificar App/clave autorizados, leer/confirmar
checkpoint fuente-owned, un solo coordinador, decisión separada de retirar
legacy, y una prueba controlada con un alcance real de cola autorizado.
