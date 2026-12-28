# Contrato candidato de capacidad nocturna MOTIL

Propuesta de 28/12/2026, aún no activada:
- Misma ventana operativa 23:15–02:15 Chile: seis slots exclusivos de 30 min
  (23:15, 23:45, 00:15, 00:45, 01:15, 01:45).
- Una rama y un PR en borrador; cada tarea tiene archivos disjuntos, su
  reserva y su commit, pruebas focales y CI completo del SHA anterior.
- Políticas anteriores preservadas; ningún slot retroactivo/doble y máximo
  seis tareas (recuperación 03:00 sólo si autorización exacta adicional y
  capacidad restante). Fecha de corte del recibo, fin del slot y expiraciones
  autorizadas se aplican por mínimo.
- El JSON `motil-nightly-value-backlog-v2.candidate.json` es una propuesta;
  el manifiesto principal conserva tres slots. El productor puede probar el
  candidato como fixture pero no se emite un plan de seis desde el manifiesto
  activo. No debe usarse el candidato como autorización.
- La política `six-half-hour-v1` exige una aprobación del dueño verificada e
  inequívoca del alcance, exacta al recibo (noche, runId, baseSha, digest,
  expiresAt) para el consumidor. No suponerla por QA verde, copiar autorizaciones
  anteriores, activar horarios propios del entorno ni duplicar cron de GitHub.
  Reservar la capacidad con una única línea MOTIL_VALUE_CAPACITY=six-half-hour-v1
  en el PR, y comprobarla antes de cada append; es una declaración verificable
  del formato, no prueba de autorización.
- Falta preparar la vinculación al ejecutor real y a Control Tower para leer
  los seis slots sin simular certificación, revisar el backlog con Juan y
  aprobar el cambio del manifiesto canónico antes de la noche. Mantener
  pruebas de 3 slots y replay histórico. No ejecutar un nuevo run por este
  documento.
- Tres CI reales del 28/12 duración creación→cierre: 52208444298 2,97 min,
  52216220216 2,85 min, 52280814534 2,68 min. El presupuesto propuesto es 25
  min de trabajo+CI y 5 min de margen por bloque, no una promesa de duración.
  Si CI queda pendiente o el run nocturno de GitHub llega tarde, el siguiente
  slot no empieza hasta que corresponda por contrato. No relanzar CI por tiempo.
- El backlog candidato conserva los 6 IDs históricos, incluidos los tres ya
  entregados, y propone 6 contratos nuevos basados en rutas de main
  f6a37e664bb984f24e3f0a8cf33d1a926f4bc101. Total nueve disponibles bajo
  inventario observado; la verificación de historia/ramas del productor es
  obligatoria antes de seleccionar. Las seis nuevas tareas no están hechas.

En invierno el chequeo UTC llega antes en hora Chile, y el límite de cinco
horas puede vencer antes de las 02:15. No se amplía por calendario ni se simula
que los seis siempre caben: recalcular con timestamps y expiración reales.
