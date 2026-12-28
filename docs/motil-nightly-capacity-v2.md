# Contrato candidato de capacidad nocturna MOTIL

Contrato prospectivo preparado el 28/12/2026. La promoción del manifiesto no certifica ni inicia ejecución:
- Misma ventana operativa 23:15–02:15 Chile: seis slots exclusivos de 30 min
  (23:15, 23:45, 00:15, 00:45, 01:15, 01:45).
- Una rama y un PR en borrador; cada tarea tiene archivos disjuntos, su
  reserva y su commit, pruebas focales y CI completo del SHA anterior.
- Políticas anteriores preservadas; ningún slot retroactivo/doble y máximo
  seis tareas (recuperación 03:00 sólo si autorización exacta adicional y
  capacidad restante). Fecha de corte del recibo, fin del slot y expiraciones
  autorizadas se aplican por mínimo.
- El JSON `motil-nightly-value-backlog-v2.candidate.json` es una propuesta;
  el manifiesto principal contiene los mismos scopes revisados y puede
  producir un plan de seis, pero el consumidor exige la autorización exacta
  de capacidad (no es suficiente el manifiesto o un plan candidato).
  La versión de tres slots está en el archivo histórico.
- La política `six-half-hour-v1` exige una aprobación del dueño verificada e
  inequívoca del alcance, exacta al recibo (noche, runId, baseSha, digest,
  expiresAt) para el consumidor. No suponerla por QA verde, copiar autorizaciones
  anteriores, activar horarios propios del entorno ni duplicar cron de GitHub.
  Reservar la capacidad con una única línea MOTIL_VALUE_CAPACITY=six-half-hour-v1
  en el PR, y comprobarla antes de cada append; es una declaración verificable
  del formato, no prueba de autorización.
- La configuración real del ejecutor debe verificar el merge, el SHA de main
  y el manifiesto canónico exactos. Eliminar solapamiento con los tres turnos
  anteriores antes de habilitar seis. Mantener pruebas históricas; no declarar
  agenda activa a partir de este documento ni ejecutar auditorías nuevas.
  El permiso natural exacto nunca cubre un fallback manual sin aprobación
  independiente, o una recuperación fuera de 23:15–02:15.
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
