# MOTIL · desarrollo nocturno por valor

El piloto #655 validó el flujo: funcionalidad real, un PR revisable y CI, no reparaciones automáticas indiscriminadas. El chequeo nocturno existente comienza a las 22:17 de Chile. Conserva un solo job y un solo build. Tras sus diez controles aprobados, únicamente el primer intento programado del mismo día puede producir el recibo de selección.

El backlog `motil-nightly-value-backlog.json` es una lista revisada por el dueño, no un generador de problemas. Se ordena por prioridad explícita; cada tarea tiene necesidad verificable, beneficio, rutas exactas y aceptación. Una propuesta de nuevo trabajo entra por revisión del manifiesto. Nunca se trata un dato no informado como cero.

- GitHub Actions solo lee el repositorio; publica el recibo `motil-nightly-value-plan-<run>-<attempt>` y un marcador en el log. No crea ramas, no programa, no llama a modelos de pago y no escribe producción.
- El worker de ChatGPT/Codex consume **solo** un recibo de una ejecución de la misma noche, completa, exitosa y sobre main actual. Vuelve a verificar el contenido del manifiesto y todos los controles, las ramas y el historial de PR antes de escribir. Un PR por noche como máximo, draft, sin merge ni acceso a producción.
- La rama del trabajo es estable: `codex/motil-value-<id>`. Un PR anterior de cualquier estado retira ese trabajo; una rama huérfana bloquea sin rehacer. Si hay una revisión pendiente, espera. El #311 está explicitamente exceptuado solo en su SHA de borrador comprobado, sin tocar archivos compartidos; cualquier cambio de su estado o SHA bloquea hasta revisión.
- No se comparte código de MOTIL con proveedores externos ni se habilitan tokens adicionales. No se cambia la política de seguridad, credenciales, Supabase, APIs, cron, dependencias ni presupuesto de Actions. No se automatizan merges.
- Prueba primero los tests focales y luego CI del commit exacto. Si falla el baseline, el plan queda obsoleto, hay divergencia de fuente o no existe un beneficio demostrable, se detiene: no inventa una tarea, no compensa con correcciones ni abre otro PR. El reporte debe identificar qué trabajo quedó listo, los tests, tiempo, costo confirmado y revisión pendiente. Si no hay más tareas, actualizar el backlog con aprobación del dueño.

## Medida de éxito
Una funcionalidad aceptada por el dueño; tiempo a PR revisable y a CI verde; porcentaje de PR aceptados; costo externo por funcionalidad. Un build verde no sustituye QA autenticado. Ahorro de tiempo medido sólo con evidencia real.
