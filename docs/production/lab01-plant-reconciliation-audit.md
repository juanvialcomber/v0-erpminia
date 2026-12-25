# LAB-01: cotejo preliminar de reportes de turno

Este control compara evidencia en revisión con turnos de Planta existentes. No valida un ensaye, no aprueba una importación y no reemplaza el registro vigente confirmado. El corte de un Excel registrado en el catálogo documental no demuestra que sus turnos estén cargados en la tabla canónica.

## Uso interno de solo lectura

Ejecutar con un rol autorizado para leer las fuentes de esa organización y con el UUID de la organización ya verificado:

```sh
psql -X -v ON_ERROR_STOP=1 -v organization_id='<uuid-autorizado>' -f scripts/production/lab01-plant-reconciliation-audit.sql
```

La salida sólo trae conteos por cola y motivo. No publica valores de ley, IDs de muestras, mensajes, adjuntos ni datos de otra organización. Usa la fecha explícita del documento y el turno A/B, nunca la fecha de WhatsApp como sustituto. Si hay más de una interpretación del turno o más de un turno canónico equivalente, tampoco lo considera comparable. Cancha y concentrado se excluyen: tienen otro nivel de detalle.

## Cómo leer el resultado

- **No hay turno canónico:** pedir el registro de Planta para ese día y turno, no usar un día vecino ni rellenar con cero.
- **Fecha contradictoria, turno sin verificar o duplicado:** revisar el adjunto original antes de comparar.
- **Comparación posible:** confirmar el resultado y la versión con el responsable, la fuente de origen (Excel consolidado, correo o adjunto de WhatsApp, según corresponda) y la cadena de custodia. Una coincidencia no aprueba una carga.

Si no hay filas, la consulta no encontró candidatos en las dos colas incluidas para la organización consultada. No equivale a ausencia de ensayes ni a cero incidencias en Laboratorio.

No ejecuta migraciones ni cambios de permisos. LAB-02 sigue condicionado a identificar y validar el registro de Laboratorio de la misma fecha y turno.


Verificación de compatibilidad (25 de diciembre de 2026): las tres vistas y sus columnas requeridas están presentes. El plan de consulta se compiló con `EXPLAIN` sin `ANALYZE` y un alcance nulo; no se ejecutó la lectura de ensayes ni se modificaron registros. Esto no acredita un resultado operacional ni una aprobación de datos.
