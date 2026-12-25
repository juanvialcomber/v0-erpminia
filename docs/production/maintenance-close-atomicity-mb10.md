# MB-10 — Cierre atómico: integración en borrador, sin activar

## Estado y límites (25 diciembre de 2026)

- #311 permanece borrador. No nuevas migraciones bajo `supabase/migrations`, no DDL/ledger/filas de producción modificadas, no nuevo PR. Todo SQL nuevo está en `docs/production/sql/*.review.sql`.
- Vercel #311 no tenía despliegue del head MB-09 ni bindings de base específicos. La configuración general de preview comparte Supabase/PG con producción. Los dos proyectos QA existentes sin data real son de otros flujos y carecen de RPC, readiness y objetos de delegación/handoff. No reutilizar, no iniciar capturas ni escrituras en ellos.
- `getOrganizationContext` rechaza mutaciones de preview no aislado. El POST nuevo, y los escritores integrados, requieren `VERCEL_ENV=preview`, configuración deliberada `MOTIL_ATOMIC_CLOSE_PREVIEW_ENABLED=true`, `MOTIL_ATOMIC_CLOSE_PREVIEW_PROJECT_REF` y URL exacta de ese proyecto distinto de producción. Los URL alternativos y conexiones PG presentes tampoco pueden resolver a otro proyecto. El servidor no crea contexto privilegiado para un POST de cierre no habilitado.
- La función `motil_atomic_close_preview_ready_v1` devuelve **false por diseño** hasta cerrar TODOS los gates DB/roles/escritores. La fixture aislada de CI es la única que la sustituye por true temporalmente para probar el protocolo. La bandera de Vercel sola no activa el cierre. El runtime de producción de main sigue intacto; **no mergear** este borrador.

## Flujo implementado

Cola: consulta el último número de snapshot por OT, acotado por tenant y una fila exacta. Al clicar cerrar, guarda solicitud UUID + OT + secuencia previa, aislada por tenant y perfil en el navegador; no reenvía horas ni textos vistos en una pantalla antigua. Reintentar después de fallar transporte usa la misma solicitud y no puede reabrir ni cerrar un nuevo ciclo. El POST valida el alcance operativo, asignación/delegación y faena; para reintento de una OT completada el RPC verifica el mismo actor, empresa, solicitud y último cierre aun si expiró la delegación. Una llamada de mutación, sin fallbacks de permisos, sin terminación de timer/detalles/revisión en transacciones separadas. El recibo es la prueba del commit; recargar el UI fallidamente no convierte un cierre confirmado en fracaso.

`motil_close_work_order_preview_v1` bloquea la OT, comprueba ciclo y snapshot de fluidos v2, llama el RPC atómico MB-09 y conserva ese recibo. Revoca el llamado alternativo directo de v2 en el **candidato**. No activa cambios de esquema; el gate anterior sobre estado terminal y revocación RPC legado sigue como revisión coordinada.

## Inventario de escritores y criterios de salida
| Escritor / superficie | Estado en #311 | Gate pendiente antes de habilitar |
|---|---|---|
| Cierre POST y cola | Integrados; recibo estable, ciclo, error de transporte y preview fail-closed | Probar navegador autenticado sobre DB dedicada y contrato actual de roles |
| Foto signed / fallback | RPC metadata+evento, objeto/ruta/tamaño MIME, duplicado exacto, no borrar objeto si respuesta incierta | E2E Storage real aislado, alcance taller, administración de objetos huérfanos y grants |
| Uso fluido + residuo vinculado | Transacción común, costo trazable sin descontar Bodega; rollback de filas/eventos | E2E rol/warehouse y contratos de producto fuente |
| Declaración fluido | Firma de IDs, cantidades, enlaces físicos; delegado exacto, corrección poscierre explícita conserva recibo | Gate de todos los escritores que afecten firma; legacy v1 solicita reconfirmación |
| Plan estándar y runtime | RPCs candidatos con bloqueo OT, sin fallback JS por permiso, preservan ED/ejecutor y plan activo | RLS, vista real de plan, fuentes de horómetro y permisos taller en preview |
| Residuo independiente POST/PATCH | Auditado; POST+evento y PATCH+evento aún separados | Crear generación atómica; mantener logística generada→almacenada→retirada→cerrada después de cierre, sin modificar hechos de generación |
| Temporizador, switch y recuperación | MB-09 timer post-lock; switch bloquea ambos padres por UUID y existe índice exclusivo por asignado; recuperación bloquea padre | Fix switch reloj post-lock/estado terminal origen, probar carrera close/switch/field y compatibilidad reloj |
| Mano de obra / terreno / apoyos | add_work_order_labor sin lock; field start CAS, notas/labor/eventos separados | RPCs por transacción, identidad y reglas activas, no bloquear trabajo válido antes de iniciar |
| Partes & requerimientos & bodega | Algunos RPCs ya bloquean padre/stock, install/return hijo primero | Orden determinista padre→hijo; distinguir emisión preinicio vs devolución/instalación/reconciliación posterior legítima |
| OC/recepciones & costos externos | Lectura/as-of separada; recepciones relacionan OT indirectamente. Trigger externo sincroniza legacy external_cost y vista detecta conflicto si hay servicio y monto positivo | Resolver contradicción de procedencia sin borrar montos ni snapshots; no desactivar guard de conflicto; bloquear padres antes de hijos, compatibilidad compras/recepciones posteriores |
| Supervisor rechazo/reapertura/aprobación | RPC existentes bloquean padre y revisión; reingreso incluido en cierre atómico | Prueba de paridad, aprobación distinta de delegante, revisión de instalación y reapertura de ciclo |
| Históricos, importadores, offline notas, escritor genérico, acceso directo | MB-09 bloquea PATCH/traslado cierre; RLS grants directos en fluidos/residuos/labor/partes/OT, eventos lectura RLS. No se retiraron grants | Inventariar todos los llamadores; fences de escritura directa con políticas compatibles; auditoría de funciones SECURITY DEFINER del dueño; ningún cierre/costo histórico reescrito |

El gate de readiness debe mantenerse falso mientras una sola fila anterior tenga una vía de escritura sin transacción demostrada. No basta un trigger de hijo cuando el API continúa usando múltiples solicitudes HTTP. Correcciones físicas de una OT cerrada necesitan una vía auditada independiente; la declaración tardía aporta evidencia sin reescribir el recibo previo.

## Verificación

Fixture desechable PostgreSQL reproduce nombres/tipos consultados, funciones actuales MB-09, campos necesarios de los escritores y privilegios efectivos service_role observados (delegación/handoff SELECT-only; lock privilegiado estrecho). No es copia íntegra del esquema ni de RLS. Ocho casos SQL de guard/rollback/firma/recibo/ciclo/foto; casos de plan/runtime y service-role delegado. CI además ejecuta dos sesiones reales: escritor gana → cierre rechaza firma, cierre gana → escritor rechaza, adaptador de aplicación con respuesta perdida post-commit → reintento recupera un recibo. Tests cliente/servidor verifican aislamiento de URL, solicitud durable por perfil, fallas desconocidas y ausencia de fallback.

## Reconciliación independiente (solo lectura de catálogo)

- 20261222150500 / 20261222153200: entradas de historial ausentes; tablas sí coinciden con 7 columnas NOT NULL, 3 FKs, 3 checks, PK, RLS, sin políticas/triggers adicionales, ACL service-role SELECT-only y anon/authenticated sin acceso. Candidatas a reparación **solo de historial**, nada de CREATE ni reaplicar la migración. Solicitar aprobación específica tras revalidar metadata/backup.
- 20261222144500: efecto ausente, marcador no existe; hashes preimagen del RPC y vista coinciden con revisión MB-09. El SQL original se probó en fixture pero requiere DDL independiente (validar paridad y rollback primero). No marcar aplicada.
- No ejecutar repair, db push, DDL, modificación de OT ni cambios de Vercel/Supabase en producción. No promocionar preview hasta probar todo el flujo con un proyecto desechable dedicado y consentimiento de costo/provisión si corresponde.
