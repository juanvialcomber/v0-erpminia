# MB-08 — cierre de OT: reconciliación y prueba aislada

**Alcance:** solo revisión de metadata del esquema real, corrección acotada de API y pruebas descartables de un protocolo propuesto. Los SQL de `scripts/fixtures` no son migraciones, no usan datos reales y jamás deben ejecutarse en un entorno operativo.

## Reconciliación al 25-12-2026

| Versión | Evidencia | Tratamiento |
|---|---|---|
| 20261222144500 | Preimagen exacta de función y vista aún presente; capacidad de preventiva programada no registrada en productivo. | Probada localmente en PostgreSQL 17.12 nativo con una preimagen reconstruida; no es clon completo productivo. Validar esquema y aprobar aplicación separadamente. |
| 20261222150500 / 20261222153200 | Las tablas de delegación y handoff existen, con columnas, restricciones, RLS y permisos equivalentes; no se encontraron registros de esas versiones en el catálogo consultado. | Reconciliar historial mediante mecanismo oficial tras aprobación y reporte, sin volver a crear tablas ni editar registros de negocio. |
| Cierre atómico | `close_work_order_safely` real y PATCH alternativo conservan controles anteriores; no coordinan todos los cambios de evidencias con la misma transacción. | Diseñar revisión forward-only, preservar permisos, triggers de pauta horaria y revisión independiente. |

No modificar grants, aprobar/ejecutar pagos, rectificar downtime histórico, reejecutar migraciones ni cerrar OT reales como parte de este PR.

## Evidencia aislada

El runner existente levanta su propio PostgreSQL por socket Unix en `/tmp`, sin red o credenciales productivas. Ejecuta `scripts/test-maintenance-close-atomicity.mjs` solo tras acreditar modo efímero, socket y directorio de datos. PostgreSQL local 17.12 en modo single-user verificó la migración preventiva sobre una preimagen mínima, el protocolo secuencial, rechazo por estado/actor/fuente, dato obsoleto y rollback. El CI verifica dos conexiones reales: bloqueo observado con `pg_blocking_pids`, unicidad del cierre y del recibo, evidencias/temporizador/actor/delegación que cambian concurrentemente y ausencia de escrituras parciales. No confundir el fixture con el RPC desplegado.

## Gate de producción que queda pendiente

Tras la prueba de protocolo, mapear y actualizar **todos** los escritores de evidencia/fluido/residuo/foto/asignación/delegación/temporizador a un bloqueo común por OT. Revisar la autoridad de cierre única (incluido PATCH) y acceso directo bajo RLS, validar las restricciones de pauta, horas, trabajos generales, correctivos, inspecciones, emergencia y preventiva programada, costos y supervisión. Probar el esquema exacto con dos sesiones y comprobar rollback de toda la operación. Las correcciones posteriores explícitas no deben modificar un recibo de cierre congelado. Solicitar aprobación separada del plan y de cualquier cambio real de esquema/historial; verificar resultado después de la aplicación autorizada. No considerar #311 listo para publicación integral hasta ese gate.
