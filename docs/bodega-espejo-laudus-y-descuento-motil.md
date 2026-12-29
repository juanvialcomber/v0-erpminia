# Espejo inicial Laudus → MOTIL y descuento real en MOTIL (arranque 1-ene-2027)

Estado al 29-dic-2026 (verificado en producción, solo lectura salvo Fase 0):

- **Fase 0 ya aplicada en producción (29-dic-2026):**
  - Los 13 accesos de vales (`warehouse_voucher_access`) quedaron vigentes: los 12 solicitantes hasta `2028-01-01T02:59:59Z` (**31-dic-2027 23:59:59 hora Chile**) y Esteban (`a4616733-3bd1-45dc-8dfd-b483c22fcce1`, único `can_approve`/`can_deliver`) hasta `2036-01-01T02:59:59Z` (**31-dic-2035 23:59:59 hora Chile**, porque la función exige `expires_at > now()` y una fecha nula lo bloquearía).
  - El verificador de Ariel López en Central 002 (`bodega_stock_verifier_assignments.id = 31d493d1-de78-43f2-859b-8d71953ebf12`) quedó hasta `2028-01-01T02:59:59Z`. El de Esteban ya no vence.

## Qué problema resuelve este PR

1. **Siembra inicial espejo (`Fase 1`)**: carga en MOTIL Bodega Central `002` el saldo de **Laudus bodega `002`** (`integration.laudus_product_stock` filtrado por `warehouse_external_id = '002'`), NO `operational_quantity` de `bodega_inventory_operational_service_v1` —esa vista suma `stock` de todas las bodegas Laudus (`001`, `002`, `003`, `004`, etc.)—.
2. **Descuento real en MOTIL (`Fase 2`)**: `warehouse_voucher_command_v1` antes exigía `reconciliation_state = 'aligned'` con Laudus en cada entrega. Al descontar en MOTIL, los saldos se separan de Laudus y esa regla habría dejado de descontar. Ahora, un ítem con **apertura MOTIL verificada** (conteo `approved_for_opening` + activación de vale + libro publicado cuya suma de `quantity_delta` desde la apertura iguala `warehouse_stock.quantity_on_hand`, sin entregas pendientes en cola desde el conteo) **descuenta `warehouse_stock` de verdad** aunque Laudus esté `quantity_mismatch`.

## Qué NO cambia

- Laudus sigue sincronizando con normalidad (`motil_ingest_laudus_product_stock` escribe tablas de `integration`, nunca pisa `warehouse_stock` de bodega `002`).
- Los ítems **no abiertos** en MOTIL siguen la regla actual: entrega física con confirmación `unreconciledStockConfirmed=true` hacia `warehouse_voucher_stock_reconciliation_queue` (motivo ahora `motil_opening_or_book_unverified`), sin modificar saldo, con `quantity_delta=0` en libro hasta conciliación.
- Siguen bloqueando: QR/estado, `can_deliver`, confirmación física, `insufficient_available` (disponible = `quantity_on_hand - quantity_reserved`, por lo que un vale nunca consume stock reservado a una OT).
- El tope manual de 15 materiales del piloto en `motil_bodega_movement_command_v1` sigue intacto para aperturas manuales desde la UI; la siembra inicial por lote es una función aparte, explícita y auditable.

## Preview real calculado en producción (29-dic-2026)

Filas mapeadas a producto canónico en posiciones de bodega Laudus `002` (prioridad de estados: `already_opened_in_motil` → `invalid_product_or_unit` → `ambiguous_external_mapping` → `non_positive_laudus_quantity` → `eligible`):

| Estado | Cantidad | Tratamiento en siembra |
|---|---:|---|
| `eligible` | 5.511 (16 con decimales) | Se abre con conteo + revisión directa Esteban + asiento `opening` + activación |
| `non_positive_laudus_quantity` | 3.205 | Se omite (no crea saldo abierto) |
| `invalid_product_or_unit` | 632 | Se omite y queda contado en el resumen |
| `ambiguous_external_mapping` | 47 | Se omite: varios `external_id` Laudus apuntan al mismo canónico; requieren revisión manual, no se suman a ciegas |
| `already_opened_in_motil` | 0 (al 29-dic) | Se omite (protege cualquier posición ya existente) |

Último `synced_at` de Laudus visto en ese cálculo: `2026-12-29T12:12:13Z`. Volver a consultar `GET /api/bodega/central-pilot/laudus-seed` antes de ejecutar porque el saldo vivo cambia con cada sincronización.

## Cómo operar después del merge y aplicación de la migración

La migración **no siembra ni modifica saldos al aplicarse**. La siembra solo ocurre al llamar al RPC en modo `execute` con actor que tenga apertura directa vigente (Esteban; su revisión usa la nota exacta exigida por el trigger `validate_bodega_motil_stock_count_review_v1`).

- **Preview (solo lectura):** `GET /api/bodega/central-pilot/laudus-seed` (o RPC con `{"mode":"preview"}`).
- **Execute por subconjunto (recomendado vía API):** `POST /api/bodega/central-pilot/laudus-seed` con `{ "confirmed": true, "requestId": "<uuid>", "productIds": ["<uuid>", ...] }` en lotes de ~300–500 productos. Cada llamada es transaccional (todo o nada dentro del lote) y reanudable: volver a correr un lote omite los ya abiertos (`skippedAlreadyOpened`) y genera un `request_id` único por ítem (los índices únicos de `stock_movements`, conteos y libro son por `request_id` individual, guardando el `batchRequestId` del lote en `request_payload`).
- **Execute de todo el universo elegible:** vía SQL directo de servidor (rol `postgres`, evitando el `statement_timeout=8s` de `authenticator` en PostgREST):
  ```sql
  select public.motil_seed_central_opening_from_laudus_v1(
    '2bd7fe06-8e4f-4a3a-b261-e3f5d8aa3dee',
    'a4616733-3bd1-45dc-8dfd-b483c22fcce1',
    jsonb_build_object('mode','execute','requestId', gen_random_uuid(), 'confirmAll', true)
  );
  ```
- Efecto colateral esperado (de PR #732): cada apertura inserta en el libro y dispara `motil_sync_pilot_book_to_ot_supply_v1`, que **reserva automáticamente stock libre de bodega 002 a requerimientos de OT activas** (sube `quantity_reserved`, no cambia `quantity_on_hand`). Los vales solo descuentan el disponible libre.
- Si el saldo de un ítem abierto deja de cuadrar con su libro (p. ej. ajuste manual fuera del libro), el vale deja de tratarlo como conciliado y pide confirmación de no conciliado en vez de descontar a ciegas.

## Separación definitiva de Laudus (después del período paralelo)

Mantener esta corrida paralela hasta validar que los vales descuentan y que las diferencias contra Laudus se explican por entregas de MOTIL. Luego activar el corte en `bodega_stock_authority_cutovers` hacia `motil_primary` (PR #731, hoy con 0 filas y corte apagado) y conectar los lectores operativos a autoridad MOTIL.
