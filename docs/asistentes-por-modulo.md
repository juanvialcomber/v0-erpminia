# Asistentes por módulo · primera ola

| Módulo | Pregunta guiada | Evidencia | Lo que no concluye |
|---|---|---|---|
| Bodega | ¿Qué falta para validar el piloto COM-02? | Fecha de la constancia registrada en Traspasos o estado de consulta no verificable. | Que exista o no una OT real fuera de la ficha. |
| Bodega | Revisar vale por folio exacto | Vale de Central visible para esa cuenta, estado de OT y movimientos históricos solo si el cargo tiene acceso de revisión. | Una recepción de OC, el stock actual, devoluciones ni aceptación. Un vale rotulado de prueba se descarta. |
| Compras | ¿Qué respaldo falta en el traspaso COM-02? | Fecha de la constancia de traspaso, sin texto de la referencia. | Que un material haya sido recibido, retirado o asignado automáticamente a una OT. |
| Finanzas | ¿Qué falta verificar en la factura 55 de RPR? | Identidad de factura, proveedor y OC exactos en Laudus, y existencia comprobable de una constancia de referencia. | Conformidad del servicio, autenticidad del acta, pago conciliado ni autorización. |

Las consultas guiadas conservan el historial de chat de MOTIL, pero no necesitan un modelo de lenguaje para contestar. Usan la organización y el cargo verificados en cada solicitud, prueban el vínculo exacto y devuelven un enlace interno permitido. Una consulta fallida no se interpreta como un cero o evidencia inexistente. Los atajos rellenan el campo de pregunta; no envían nada hasta que la persona pulse enviar.

La ampliación a otro módulo debe definir la pregunta, su fuente autorizada, cómo manejar evidencia incompleta y qué decisión corresponde a una persona. Validar un caso real por módulo antes de ampliar el alcance.

## Finanzas: radar de vencimientos

La pregunta «¿Qué vencimientos de Laudus debe revisar Finanzas hoy?» consulta saldos abiertos observados, con jornada Chile y última sincronización informada separadas. La cobertura debe ser completa dentro del límite operativo; una página incompleta, duplicada o inconsistente no produce totales.

Presenta monedas por separado, con montos decimales exactos. Clasifica fechas vencidas, de hoy, próximos siete días desde mañana, días 8–30, posteriores y no verificables, sin superponer tramos. Los registros de prueba rotulados se excluyen. Una factura sin moneda verificable se informa en un conteo aparte y no se asume como CLP. Hasta tres facturas CLP ilustran señales distintas de revisión y enlazan por ID Laudus. No es una orden de pago, un saldo bancario ni una predicción estadística.

### Inconsistencias graves de Laudus y control en MOTIL

Si hay saldos abiertos sin moneda utilizable en la consulta, se muestran **antes de los vencimientos**, con el conteo, una muestra enlazada por ID exacto y la corrección requerida. Se conservan como observaciones de origen, no se asumen en CLP ni participan en los importes. El aviso no atribuye la causa al documento si el problema puede estar en la integración. Sin cobertura completa no hay total ni se reporta cero.

Para registrar una factura operativa, ambas pantallas de Compras exigen ingresar el código que figura en el original, sin preseleccionarlo. El servidor lo compara contra la OC de la organización; si falta o difiere, rechaza antes de registrar. La aprobación por el flujo de Compras rechaza también una factura sin código utilizable. Esto no cambia los registros históricos ni sus montos; el control actúa en los flujos de aplicación indicados y no es una migración SQL.

### Confirmar moneda CLP con respaldo

La bandeja de Conciliación lista los saldos abiertos cuyo origen no informa una moneda utilizable. No muestra importes acumulados de esa bandeja. Sólo la Gerencia de Finanzas con permiso de escritura puede confirmar CLP, de forma individual, después de revisar el original e ingresar una referencia. Se guarda una constancia en el registro existente, con responsable, fecha y una huella de la factura de origen. Si los datos que identifican la factura cambian, el radar no reutiliza la confirmación anterior. Si Laudus informa una moneda válida, prevalece esa moneda y no se le aplica la confirmación. No se convierte ningún monto, no se cruza ni aprueba una cuenta por pagar y no se corrige Laudus.

Si Laudus no informa el nombre del proveedor, Finanzas debe consignar el RUT que leyó en el original. Si Laudus tiene un RUT válido, debe coincidir. Esa constancia no crea ni modifica un proveedor.

Cada alerta de moneda abre la factura exacta en la bandeja de Conciliación, sin buscar por folio ni recorrer páginas. La misma bandeja tiene búsqueda por ID interno. Si una actualización de Laudus ya trae una moneda válida, la consulta muestra esa moneda y no permite reemplazarla desde este flujo.

### Empezar la operación nueva en MOTIL

El atajo de Finanzas abre acciones de Tesorería. Si no hay obligación operativa, deriva al flujo de Compras o al traspaso con el área según permisos. Si ya existe una obligación nativa, muestra el siguiente paso: conciliar el pago registrado, definir vencimiento desde el respaldo o documentar un pago ya efectuado. El formulario no sugiere monto o fecha como si se hubiera pagado; requiere referencia y confirmación humana antes de guardar. Laudus sigue consultable para historial, diferencias y respaldos. El chat no aprueba, paga, traslada ni escribe.
