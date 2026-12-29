# Objetivo delegado a Codex — Entregado MOTIL por vales en Materiales de OT

## Contexto
MOTIL Central 002 ya descuenta saldo real mediante vales (`warehouse_voucher_command_v1`). La superficie `/dashboard/bodega/materiales-mantenimiento` (`GET /api/bodega/maintenance-supply`) cruza `quantity_required` (requerido en OT), `reportedInstalledQuantity` (instalación declarada/confirmada) y referencias de stock Laudus, pero **no muestra cuánto se ha entregado realmente por vales MOTIL para esa OT y material**.

## Meta verificable (Definition of Done)
Enriquecer ese módulo existente, trabajando EN ESTA MISMA rama (`agent/goal-motil-ot-deliveries`) y actualizando esta PR borrador:

1. **Lectura real de entregas MOTIL en `app/api/bodega/maintenance-supply/route.ts` (solo lectura, sin cambiar permisos ni SQL):**
   - Desde las OT cargadas en `workOrderIds` (acotado en chunks razonables, p. ej. 100, para no exceder límites de URL PostgREST), consultar líneas de `warehouse_consumption_voucher_lines` (`canonical_product_id,quantity,delivered,voucher_id`) unidas a `warehouse_consumption_vouchers` cuyo `organization_id` sea la org, `warehouse_id` sea la bodega código `002` y `work_order_id` esté en `workOrderIds`. Filtrar vouchers a estados que representan ciclo válido (`approved`, `delivered` — excluir `pending`, `rejected`, `cancelled`; si hay duda, el valor `delivered` de la línea es lo entregado físicamente registrado y líneas con `delivered=0` no aportan saldo).
   - Conservar guardias existentes (`requireModuleAccess` `BODEGA_INVENTARIO`, `getOrganizationContext`, checks de org). Si la bodega `002` no existe o la lectura de vales falla/trunca, **no inventar cero**: devolver los campos MOTIL con estado `'unavailable'` y `motilDeliveredQuantity: null` (sin romper las filas de mantenimiento existentes). Documentar el comportamiento.
   - Cada fila de salida agrega:
     - `motilDeliveryState: 'verified' | 'unavailable'`
     - `motilDeliveredQuantity: string | null` — suma exacta decimal de `delivered` para `(work_order_id, canonical_product_id)` de esa fila (string decimal normalizada sin ceros sobrantes, `"0"` si verificado sin entregas).
     - `motilDeliveredLineCount: number` — cantidad de líneas de vales con `delivered > 0` que aportaron a esa suma.
   - La suma NO debe sumar múltiples veces la misma línea aunque haya varias declaraciones de instalación de la misma OT+producto: el monto por OT+producto se calcula una vez en un mapa previo y cada fila de requisito consulta ese mapa.

2. **Helper puro nuevo `lib/bodega/motil-ot-delivery-summary.mjs` (+ `.d.mts` para tipos TS limpios):**
   - Función pura (sin fetch ni supabase) que recibe filas normalizadas de líneas de vales ya filtradas por org/bodega/estado de voucher en la ruta, y devuelve un mapa/objeto indexado por `${workOrderId}:${canonicalProductId}` con suma exacta decimal y conteo de líneas positivas.
   - **Precisión decimal exacta (hasta 6 decimales), prohibido sumar floats para totales de inventario** (usar enteros escalados con `BigInt` o helper decimal existente del repo; `0.1 + 0.2` debe dar exactamente `"0.3"`). Normalizar `0.000000` a `"0"`, rechazar valores no finitos/negativos o más de 6 decimales sin ensuciar la suma (ignorar inválidos y reflejar si hubo datos inválidos o fallar de forma segura; documentar la elección en test).

3. **UI en `app/dashboard/bodega/materiales-mantenimiento/page.tsx` (superficie existente, sin panel paralelo aislado):**
   - Extender tipo `Row` con `motilDeliveryState`, `motilDeliveredQuantity` y `motilDeliveredLineCount`.
   - En la tarjeta/detalle de cada material mostrar de forma legible la etiqueta **«Entregado por vales MOTIL»** con la cantidad y su unidad (o «No verificado» cuando `motilDeliveryState==='unavailable'`, nunca `0` falso), junto a un enlace discreto a `/dashboard/bodega/vales` y una aclaración breve: lo entregado por vales es retiro real registrado en bodega y no equivale por sí solo a instalación declarada ni ajusta stock al leerse.
   - Cuando `motilDeliveredQuantity` supere `quantityRequired` (comparación decimal exacta o en unidad numérica segura sólo para la alerta visual sin alterar el string), mostrar una nota informativa no bloqueante «Retiro MOTIL supera el requerido de la OT».
   - Mantener intactos filtros, recuperación, paneles y autoridad de stock existentes. No tocar flujos de entrega, `warehouse_voucher_command_v1`, ni relajaciones del piloto.

4. **Tests obligatorios:**
   - Nuevo `tests/motil-ot-delivery-summary.test.mjs` con Node 22 (`npx --yes node@22 --test tests/motil-ot-delivery-summary.test.mjs`):
     - Suma exacta `0.1` + `0.2` = `"0.3"` y normalización de `"4.500000"` a `"4.5"`.
     - Aislamiento entre OTs y productos, líneas con `delivered=0` no suman ni cuentan, líneas de vouchers cancelados/pendientes excluidas por el filtro de la ruta (probar también la función pura con la entrada recibida).
     - Ninguna doble suma al proyectar sobre múltiples filas de requisito de la misma OT+material.
     - Caso `'unavailable'` representado como `null` y nunca cero silencioso.
   - Test adicional (en el mismo archivo o `tests/` existente sin romper mocks actuales) que verifique que la ruta filtra por organización, bodega `002` y estados válidos, y que la página renderiza «Entregado por vales MOTIL».
   - Si agregas imports a la ruta/página cubiertos por fixtures VM existentes, ejecuta también las suites de `maintenance-supply` y `operations-review` para no romper mocks cerrados.

5. **Límites duros:**
   - Sin migraciones ni cambios en `supabase/`, DB, `.github/`, `package.json` ni lockfiles. Sin dependencias nuevas.
   - No hacer push a `main`, no marcar la PR como lista, no mergear, no cerrar otras PRs. Commit(s) y push sólo a la rama `agent/goal-motil-ot-deliveries` de esta PR.
   - Respetar `AGENTS.md` en la raíz. Si no puedes ejecutar tests en tu entorno, indícalo explícitamente en el comentario final del agente; la PR queda en CI `Production release gate`.
