# Guía para agentes de desarrollo en MOTIL

Este archivo aplica a agentes autónomos, Codex, Kimi Code y asistentes que trabajen en este repositorio (`juanvialcomber/v0-erpminia`).

## Autoridad y entrega (obligatorio)

- Juan (`juanvialcomber`) revisa y decide **todos** los merges. Trabaja en una rama propia desde `main` actualizado y abre **PR borrador** (`draft: true`); nunca hagas merge a `main`, push directo a `main`, `push --force`, ni marques una PR como lista para merge sin instrucción explícita de Juan para esa PR.
- No compartas rama ni checkout con otro agente o worker activo. Si Monitor tiene una PR borrador abierta que bloquea su cola (`advanceProgramPublication`), no la pises ni la cierres.
- Reporta siempre en **español** y con las **URLs completas de GitHub** (`https://github.com/juanvialcomber/v0-erpminia/pull/...`), nunca solo el número de PR.

## Producción y base de datos (obligatorio)

- Ningún agente ejecuta DDL ni DML en producción (`apply_migration`, `UPDATE`, `INSERT`, `DELETE` de datos reales) sin autorización explícita de Juan. El trabajo normal termina en código + migración en PR borrador.
- Nunca modifiques saldos con `UPDATE warehouse_stock` directo desde scripts, SQL manual o migraciones. Las aperturas de saldo pasan por conteo físico aprobado (`/dashboard/bodega/conteo-motil`) y el flujo oficial de apertura (`/dashboard/bodega/movimientos`, `motil_bodega_movement_command_v1`).
- Las pruebas contra producción solo se hacen en transacciones que terminan en `ROLLBACK` (o `DO ... RAISE EXCEPTION` revertido) y verificando con un `SELECT` posterior que no persistió nada. Para validar funciones del libro de stock, prefiere tests locales con PGlite sobre los fixtures SQL del repo.
- Laudus es contraste externo no confiable: nunca copies costos ni saldos de Laudus a ciegas en MOTIL. Laudus sincroniza en paralelo en tablas `integration` y no sobrescribe `warehouse_stock` de Central `002`.

## Estado vigente de Bodega Central 002 (piloto MOTIL-first, 2026-12-29)

- Central 002 (bodega código `002`) ya tiene stock nativo abierto en MOTIL: **140 materiales** (2.438 unidades físicas al sembrar), con activación en `warehouse_voucher_stock_activation`, conteo/revisión aprobada y libro `bodega_motil_movement_book_v1`. La vista de saldo abierto es `bodega_motil_pilot_stock_v1` (físico, reservado y disponible).
- Los vales descuentan **saldo real en MOTIL** mediante `warehouse_voucher_command_v1`: para materiales abiertos exige libro consistente (`motil_voucher_book_consistent_v1`) y disponible suficiente; escribe `stock_movements` (`issue`) que alimentan el libro (`delivery`). No exige `source_state='aligned'` de Laudus. Si un material tiene activación pero su libro está inconsistente, falla cerrado con `motil_book_out_of_sync` (nunca lo conviertas en cola silenciosa).
- Materiales **sin apertura** en MOTIL van a `warehouse_voucher_stock_reconciliation_queue` sin mover saldo (`quantity_delta=0`). La OT del vale debe seguir abierta al momento de entregar (`invalid_work_order`); los vales vencen a los 7 días.
- Al comparar con Laudus para Central 002, filtra `integration.laudus_product_stock` por `warehouse_external_id='002'`. No uses `bodega_inventory_operational_service_v1.operational_quantity` como stock de Central 002: suma múltiples bodegas Laudus. Acceso a `integration` solo desde servidor (service role), nunca desde el browser.

### Relajaciones temporales del piloto: NO revertirlas por cuenta propia

Siguen intencionalmente activas en producción hasta que Juan diga explícitamente **«restringimos»**. Un agente NO debe «limpiarlas», endurecerlas ni revertirlas en PRs de oportunidad:

- `warehouse_voucher_settings.weekend_authorizations = true` (y `enabled = true`, `deliveries_enabled = true`).
- Esteban puede auto-aprobar y auto-entregar sus vales: migración `20261229190000_pilot_voucher_single_actor_relaxation` eliminó los chequeos `or v.requested_by=p_actor` (las capacidades `can_approve` y `can_deliver` siguen exigidas).
- Los 13 accesos de bodega (`warehouse_voucher_access`) vencen el `2028-01-01T02:59:59Z` (31-12-2027 23:59:59 Chile).
- El tope de 15 materiales se eliminó para **aperturas de stock** (`pilotLimit: null` en movement-book); la creación de un vale sigue aceptando entre 1 y 15 líneas.

## Migraciones y CI

- Los archivos en `supabase/migrations/` requieren prefijo numérico único de 14 dígitos. Antes de push ejecuta `node scripts/check-migration-versions.mjs`. Una colisión rompe `prebuild` en Vercel `main`.
- Si renombras un archivo de migración aún no aplicado, busca y actualiza los tests que hardcodean su nombre (`grep -rn "<nombre>" tests/`). Para migraciones ya aplicadas, usa una nueva migración correctiva; no reescribas historia aplicada.
- El workflow **Production release gate** (job `verify`) corre `pnpm build` y en `postbuild` ejecuta la suite completa `pnpm test` y `test:security-coverage` (tarda ~9–10 min). Considera CI verde solo cuando `verify` está en `success` sobre el **SHA exacto del head** de la PR.
- Para correr tests locales usa Node 22: `npx --yes node@22 --test --test-concurrency=2 tests/<archivo>.test.mjs`. En sandboxes pequeños (p. ej. 4 GB RAM) **no** ejecutes `next build` completo ni `tsc` sobre todo el repo (OOM); usa un `tsconfig` temporal acotado con `files: [...]` y `node_modules` reutilizables.
- Tras pushear con herramientas de API, verifica que el contenido remoto sea idéntico al local (`git fetch` + `git archive` y `cmp` archivo por archivo). Crea la rama primero y pushea después, en llamadas secuenciales (no en paralelo).
