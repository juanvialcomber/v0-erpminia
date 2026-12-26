# MOTIL — identidad QA dedicada

La prueba protegida requiere un usuario técnico no administrativo, independiente de
las cuentas personales. La cuenta todavía no está creada. El cargo nuevo
`QA MOTIL - SOLO LECTURA` tiene una barrera adicional de dos módulos y máximo LEC;
no tiene permisos iniciales. No usar un cargo preexistente amplio.

## Aprovisionamiento (requiere revisión del propietario)
1. Revisar y aplicar una única vez `scripts/sql/provision-dedicated-qa-cargo.sql` al
   proyecto y base canónicos de MOTIL. El script crea un cargo vacío y barreras
   específicas, no modifica usuarios, permisos ni solicitudes existentes.
2. Crear la identidad de servicio autorizada por el propietario mediante Admin
   → Usuarios, con correo corporativo dedicado y contraseña fuerte; cargo QA,
   rol viewer. No registrar la contraseña en chat, Git, logs ni SQL.
3. Tramitar dos solicitudes normales de matriz, exclusivamente `mant_operaciones`
   y `fin_compras`, ambas LEC. La aprobación dual vigente debe respetarse; este
   cargo no entra en la política opcional de aprobación única de producción.
4. Verificar desde la sesión QA que `/api/me/access` reporta viewer, no admin,
   el cargo exacto y solo los dos módulos LEC. Cualquier otra entrada debe ser SR.
   El workflow lo exige antes de leer información de Flota o Compras.
5. En GitHub, entorno `motil-qa`, limitar a main y exigir revisión. Guardar
   `MOTIL_QA_EMAIL` y `MOTIL_QA_PASSWORD` como secretos de entorno, no de repo.
   Mantener el workflow manual, sin habilitar cron ni nuevas credenciales para
   el Worker ni modificar usuarios anteriores.
6. Ejecutar una vez Playwright browser QA con `run_authenticated`; comprobar
   ambos jobs, SHA exacto vigente, Flota y Compras desktop/mobile y ausencia de
   permisos de edición. No relanzar tras una falta de identidad/configuración.

El script solo añade controles a un cargo nuevo. La prueba protege el navegador
contra escrituras tras login; el alcance efectivo también debe verificarse en API.
No se infiere seguridad global ni autorización de escrituras a partir de un smoke.
