# Piloto de Bodega Central desde OT — revisión y runbook (2026-12-29)

Estado: **revisión documentada y ajuste de integración en PR borrador**. No se ejecutaron escrituras ni cambios de saldos en producción.

## 1. Plan contra el cual se contrastó
- Gantt `BOD-01` (`lib/gerencia/gantt-development-plan.mjs`): *«Piloto de 10–15 materiales por OT con recepción, reserva, entrega y saldo trazables»*; `gantt-progress.ts` mantiene la aceptación como pendiente (`nextDelivery`: *«Ejecutar piloto controlado de materiales asociados a OT»*).
- Pantalla existente `/dashboard/bodega/movimientos` («Piloto de materiales», meta 10–15, leyenda «Laudus no modifica estos saldos», tope de 15 activados en `warehouse_voucher_stock_activation`).
- Al 29-dic-2026 hay **0 conteos** (`bodega_motil_stock_counts_v1`), **0 activaciones** y **0 filas** en el stock del piloto: el piloto aún no ha iniciado.

## 2. Hallazgos sobre los artículos de las OT de Ariel
- Ariel (`profiles.id = 6bc039fa-ac0e-4be8-b4ee-444a13996581`) tiene **51 OT**: 4 open, 2 in_progress, 40 completed, 5 cancelled. Solo 2 tienen filas en `work_order_material_requirements`:
  - **`OT-2026-0076`** («Mantención preventiva.», **open**, equipo **Volkswagen Amarok 2024 – STWK-87**, creada 2026-12-28): **5 filtros** (`Filtro0169`, `Filtro0170`, `Filtro0171`, `Filtro0172`, `Filtro0173`), cantidad requerida 1 c/u, registrados en lote a las `2026-12-28T19:56:39.298924Z`.
  - **`OT-2026-0011`** («Mantención de 250 h.», **completed** el 7-oct): 6 filtros de Scoop ST1030. **Quedan excluidos** del piloto como demanda nueva (son de una OT cerrada; la guía histórica de cierre Bodega–Mantenimiento prohíbe convertir líneas de OT finalizadas en pedidos actuales). Las 9 líneas restantes de la tabla (20 totales) pertenecen a OT cerradas creadas por otros usuarios.
- **Falso `procurement_needed`:** las 5 líneas de `OT-2026-0076` guardan `quantity_available = 0` porque `work_order_parts` (reservas/entregas) está en 0 filas y aún no existe posición abierta en `warehouse_stock` para la bodega 002 (solo filas antiguas del 25-jun con `warehouse_id = null` y saldo 0). Sin embargo, la conciliación operativa muestra saldos **alineados** (`reconciliation_state = 'aligned'`) de **1, 2, 1, 1 y 1 unidades** respectivamente. Los 5 productos ya existen en el catálogo canónico: **no se crean artículos duplicados ni se compran por esta señal**; se cuentan físicamente y se les da apertura en el libro MOTIL.
- **Chequeos pendientes antes de contar `Filtro0170`:**
  1. Su descripción cita chasis `WV1ZZZ2HZKA046003`, mientras los otros 4 citan `WV1ZZZ2HZPA015973` (la OT es de la Amarok STWK-87): Ariel debe confirmar que `Filtro0170` corresponde al VIN de STWK-87.
  2. Tiene `unit_cost = 0` en `warehouse_stock` (los otros 4 valen $11.770–$53.331): revisar valorización.
- Vales de consumo no completan hoy una tanda de 10–15: solo existen 2 vales en producción (1 `delivered` y 1 `cancelled`, ambos por 1 perno `Ferretería0034` en `OT-2026-0055`).

## 3. Revisión de asignaciones de verificador en Bodega Central 002
Tabla `bodega_stock_verifier_assignments` (bodega `warehouse_id = 8727e20d-f4f7-46b9-a0ec-4981b83f998a`, código `002`):
- **Esteban** (`profile_id = a4616733-3bd1-45dc-8dfd-b483c22fcce1`, asignación `b3b2f6a1-f584-47d9-a23f-ef879dfc53c4`): `is_active = true`, `expires_at = null` (sin vencimiento). Cargo `JEFE BODEGA`: tiene confirmación directa de apertura habilitada por `motil_bodega_can_confirm_own_opening_v1`.
- **Ariel López** (`profile_id = 6bc039fa-ac0e-4be8-b4ee-444a13996581`, asignación `31d493d1-de78-43f2-859b-8d71953ebf12`): `is_active = true`, **`expires_at = 2027-01-01T03:00:00Z` = 1 de enero de 2027 a las 00:00 hora de Chile continental (UTC-3)**. Tras ese instante `canPost` será `false` y la RPC rechazará con `not_authorized` hasta extenderla o asignar a otro verificador vigente.

**Qué deja este PR para revisar sin modificar datos:** la API de `movement-book` devuelve ahora `verifierExpiresAt` (el vencimiento de la asignación del usuario autenticado) y la página del piloto muestra un aviso visible si el permiso está vencido o vence dentro de **7 días**. Este PR **no extiende ni inserta asignaciones** en la migración.

Extensión manual (solo si el responsable la autoriza, fuera de migraciones; reemplazar `new_expiry`):
```sql
-- Verificar primero:
select id, profile_id, is_active, expires_at from public.bodega_stock_verifier_assignments
where id = '31d493d1-de78-43f2-859b-8d71953ebf12';
-- Ejecutar solo con fecha nueva aprobada (ejemplo de formato):
-- update public.bodega_stock_verifier_assignments set expires_at = '<new_expiry>'::timestamptz
-- where id = '31d493d1-de78-43f2-859b-8d71953ebf12';
```

## 4. Qué corrige la migración del piloto (`20261229170000`)
La cobertura almacenada de `work_order_material_requirements` (`quantity_available`, `status`) solo se refrescaba al re-guardar requerimientos y `refresh_work_order_supply_need` exige rol en `user_roles` de `current_application_user_id()`, por lo que no podía llamarse a ciegas desde un trigger del libro.

Se agrega un trigger `AFTER INSERT` sobre `bodega_motil_movement_book_v1` (libro inmutable y append-only) que invoca `motil_sync_pilot_book_to_ot_supply_v1` solo para movimientos `opening`, `receipt` y `adjustment`:
- Toma en orden cronológico (`required_date` nulo al final, luego `created_at`) los requerimientos no cancelados de **OT activas** (`open, assigned, pending, planned, in_progress, paused`) del producto movido. **Nunca toca OT `completed` o `cancelled` ni requisitos cancelados.**
- Reserva **solo stock libre de bodega Central (002)** (`quantity_available = on_hand - reserved > 0`), incrementando `warehouse_stock.quantity_reserved` e insertando filas `work_order_parts` en estado `reserved` vinculadas a su `warehouse_stock_id` y al `canonical_asset_id` de la OT. No inserta movimientos físicos de stock extra (la reserva no mueve unidades físicamente) y **no toca reservas de otras OT**.
- Recalcula `quantity_available` con la fórmula oficial vigente (`sum(quantity_reserved de filas reserved) + sum(quantity_issued - quantity_returned neto)`), pasa `status` a `covered` cuando cubre `quantity_required` o a `procurement_needed` si falta, y actualiza `updated_at` solo cuando el valor cambia (la columna `quantity_shortage` es generada y se recalcula sola).
- Respeta idempotencia: si se reintenta el mismo `requestId`, el comando devuelve el recibo guardado sin insertar de nuevo en el libro, por lo que el trigger no vuelve a dispararse.

## 5. Runbook recomendado para ejecutar el primer lote (5 materiales)
1. Confirmar con Ariel el chasis del separador `Filtro0170` (y su costo unitario) y decidir quién publicará la apertura con permiso vigente (Esteban sin vencimiento, o Ariel antes de su vencimiento o con extensión autorizada).
2. Hacer **conteo físico real** en Bodega Central 002 de los 5 filtros (`Filtro0169`–`Filtro0173`) por el flujo habitual de conteos. Que el conteo físico gobierne el saldo inicial (no copiar Laudus sin contar).
3. Publicar la **Apertura de saldo** en `/dashboard/bodega/movimientos` (aparecerán en el selector de conteos una vez aprobados o confirmables). Con el trigger de este PR, si el conteo confirma 1–2 unidades y la OT requiere 1, el stock abierto queda **reservado** a `OT-2026-0076` y cada línea pasa a `covered` en la misma transacción.
4. Verificar en la OT (o consulta de solo lectura) que `work_order_parts` muestra reservas por fila y que el libro muestra `Disponible = Físico − Reservado` exacto. La OT `OT-2026-0011` (cerrada) y otras OT cerradas deben seguir sin reservas nuevas.
5. Para completar la meta de 10–15 en una segunda tanda: agregar únicamente requerimientos de OT abiertas/en curso validados por Ariel, respetando el tope técnico de 15 activados.
