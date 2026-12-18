# Constancias del piloto de traspasos

La ficha registra únicamente el primer respaldo señalado por una persona. Una constancia no valida un acta, no reserva stock, no libera pagos ni cierra un hito en la Gantt.

| Recorrido | Quién registra | Dato mínimo |
|---|---|---|
| COM-02, Compras → Bodega → Mantenimiento | Edición de inventario y autorización vigente para aprobar o entregar vales | El folio del vale de Bodega Central que ya está relacionado con una OT abierta y real. La consulta excluye vales rotulados UAT o PRUEBA MOTIL. |
| Factura 55 de RPR | Cargo Jefe Ingeniería y Proyectos con acceso vigente a su módulo | Código del acta o avance visado que corresponde al servicio. El registro no modifica el proyecto y no exige cambiar su permiso de lectura del proyecto. |

Los otros equipos con acceso a la ficha pueden ver la fecha de la última constancia, no su texto. El registro es de solo anexado: otra constancia deja el historial anterior intacto. Un reintento con los mismos datos no duplica la constancia.

## Puerta de puesta en marcha

- Migración aditiva: `20261218182103_motil_os_handoff_constancias.sql`. Crea una tabla vacía con RLS y un RPC de solo registro, accesibles por el servicio. No cambia registros operacionales existentes ni ejecuta pruebas en producción.
- Producción: la migración ya se aplicó con aprobación y quedó registrada como versión `20261218182103`. El archivo fue renombrado para coincidir con el registro; el SQL no cambió. No volver a ejecutar en una base que ya tenga esa versión.
- Después de aplicar: verificar por lectura que existen tabla y RPC, RLS está habilitada y los roles de cliente no pueden leer la tabla ni ejecutar el RPC. No crear una constancia de prueba en producción.
- Primera revisión real: usar un vale que Esteban confirme como parte de una OT real o un acta que Ingeniería pueda identificar. Revisar uno por uno, sin usar los folios de capacitación.
