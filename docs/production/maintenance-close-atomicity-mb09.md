# MB-09 — Protocolo de cierre sobre el contrato real (revisión, no despliegue)

## Alcance
- Producción consultada solo lectura: PostgreSQL 17.6; sin cambios de esquema, OT, costos o datos.
- El RPC actual y timer se copiaron por definición de catálogo para una fixture desechable PostgreSQL. Las columnas consultadas mantienen nombres y tipos; las vistas de costo y plan se representan con tablas controladas. No equivale a clonar RLS, dependencias, triggers, constraints ni datos productivos.
- Candidato SQL exclusivamente en `docs/production/sql/maintenance-close-atomic-v2.review.sql`: no es una migración ni se ejecuta al desplegar. Encadena el timer (reloj posterior al bloqueo), detalles, RPC canónico, evento, costo y reingreso de revisión dentro de una transacción. Idempotencia por OT/actor/solicitud, último cierre; rechaza reutilización tras reapertura. Mantiene evidencia de materiales como conciliación posterior y no altera disponibilidad histórica.
- Ruta PATCH genérica ya no permite completar/cerrar; lista antigua lleva al flujo de cierre por ID. Recepción de transporte de neumático no equivale a cierre de OT. Inicio de terreno compara estado y responsable observados. Son cambios propuestos, no activos en producción.
- Pruebas en CI desechable: 8 escenarios de ejecución y rollback; 8 de identidad/delegación y privilegios; 6 de capacidad preventiva/evidencia física; carrera con dos sesiones reales y pruebas de acceso directo por roles. MB-08 adicional conserva prueba de migración de preimagen y protocolo de bloqueo. Regresiones de ruta estáticas no acreditan un E2E autenticado.

## Reconciliación de catálogo: aprobación independiente
| Versión | Evidencia de lectura | Decisión propuesta (no ejecutada) |
|---|---|---|
| 20261222144500 | Falta entrada y la variante de función/vista prevista aún no está instalada; md5 actual RPC 5240cbc24700db90e24a5e77dfb28dab y vista 04285701cdd462ecac21b5effb11d770. Fixture preimagen superada en MB-08. | Revisar una migración forward sobre copia aislada exacta; no marcar aplicada ni reejecutar a ciegas. |
| 20261222150500 | Falta entrada, objeto de delegación presente; metadata fingerprint 3f0fad9437096414da7e1b05cdaef233. | Revalidar columnas, FK, constraints, índices, políticas y grants contra SQL original; solo entonces proponer reparación de historial sin DDL. |
| 20261222153200 | Falta entrada, objeto de handoff presente; metadata fingerprint 945f2e10db6c895c4227f51b8c748da4. | Igual: equivalencia exacta, reparación de historial separada si procede. |

No ejecutar ningún `migration repair`, `db push` ni DDL de producción por este PR. Contrastar los hashes en el mismo motor/serialización y comprobar backup/rollback y dependencias antes de aprobación por versión.

## Gates restantes antes de publicar #311
1. Verificar el catálogo completo de restricciones, grants, RLS y triggers en un entorno no productivo con paridad. Prueba de capacidad preventiva sobre esquema real y caso de evidencia física fluido/residuo relacionado.
2. El gate de escritura directa y revocación del RPC legado están propuestos en `docs/production/sql/maintenance-close-cutover-gates.review.sql`, probados con roles aislados y permisos directos amplios. No son migraciones, no excluyen todavía todas las funciones de dueño existentes ni certifican la paridad RLS.
3. Auditar/serializar escritores de foto, declaración/uso/residuo, plan, runtime, timer/switch, mano de obra, servicios, materiales/abastecimiento, apoyos y revisión/reapertura. No instalar trayectorias genéricas de bloqueo de hijos hasta probar transacciones compuestas y correcciones legítimas poscierre. El trigger auxiliar del candidato está definido pero no instalado.
4. Gate DB para impedir transición a completada por escritura directa o RPC antiguo, manteniendo creación, cancelación y reapertura. Validar roles, mapeo de identidad, alcance taller, delegaciones, compatibilidad de RPC y rutas API; conservar gates de autorización actuales. Migración y aplicación coordinadas, con rollback; no revocar acceso al RPC antiguo antes de cambiar llamadores.
5. Integrar POST de cierre con contrato atómico, solicitud persistida y reintento/recibo incluso si falla la recarga. Probar respuesta perdida, dos sesiones, fallos intermedios y reingreso de revisión. QA autenticado en preview con fixtures aisladas, jamás en OT reales.
6. PR #311 permanece borrador; ninguna certificación de cierre atómico productivo ni aprobación automática de migraciones.
