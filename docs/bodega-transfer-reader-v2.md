# Lector v2 de traslados históricos — evidencia y revisión

## Evidencia de diseño (25 diciembre 2026, 15:45 Chile)
12 perfiles de hojas reales, 48 expedientes revisados y 636 observaciones v1.
Los encabezados repetidos, sin contenido de celdas privadas, muestran:
- Entregar: Producto A, Cantidad B, Descripción C (4 documentos).
- Check: Producto A, Descripción C, Cantidad D (4 documentos); también variantes Qty y destino explícito.
- GD Traslado: Producto A, Descripción B, Cantidad C (2 documentos); una hoja tiene la misma estructura de Compras, que no es una prueba de despacho.
- SBS: Código A, Producto B, 6.827–8.646 filas, sin columna de cantidad de traslado (6 documentos).
- Compras: Producto A, Descripción B, Cantidad C, Número E, Fecha F, Bodega L (3 documentos).
- Label: Producto A, Descripción B, Cantidad C (4 documentos).
- Hojas de rol no acreditado se mantienen en revisión.
El cruce de recibos v1 mostró 25 grupos del mismo documento/SKU/cantidad en más de una hoja (50 observaciones) y 7 grupos de repetición dentro de una hoja. Son señales de posible duplicación, no evidencia de un único movimiento.

El segundo lote de perfiles (24 documentos perfilados a las 15:50) confirmó nueve Entregar, nueve Check, quince SBS y seis Compras con los patrones anteriores; además apareció Check con Código A, Producto C, Qty D y Destino F, donde el identificador explícito es Código (Producto se conserva como descripción). Una hoja no acreditada con Número A, Fecha B, Producto D, Descripción E y Cantidad F queda como lista en revisión, no como guía.

## Contrato
El lector v2 conserva todas las observaciones de listas reconocidas con hoja, fila, columna y etiqueta original. Interpreta "Producto" como identidad exclusivamente si coincide con un único SKU canónico activo del catálogo suministrado; una fórmula, fuente oculta, duplicado o identidad desconocida queda sin vínculo. El número es observado, no saldo ni cantidad aprobada.
Separa guía, lista de despacho, verificación, auxiliares y hojas sin rol acreditado. No interpreta una bodega genérica, un nombre de archivo o carpeta como origen/destino. No usa hojas Compras, SBS ni Label como transferencias. No suma cantidades de hojas ni filas repetidas. Grupos por SKU dentro del mismo libro conservan las cantidades observadas y todas las ubicaciones; la agrupación no afirma identidad de partida. La comparación entre libros solo señala coincidencias posibles cuando existe guía con fecha, folio, origen/destino, unidad, SKU y cantidad explícitos verificados. Mantiene las referencias de origen sin consolidar.
Todas las salidas permanecen en revisión; approvedQuantity es null, movementCount es 0 y stockChanged es false.

## Puesta en operación posterior
Este PR instala solo lector y pruebas, sin cron, migración, cambio a tablas, seed ni ejecución productiva.
La lectura v1 conserva su punto de entrada y comportamiento, utilizando la misma lectura ZIP acotada. Para una ejecución controlada v2 se deberá: (1) elegir un lote acotado con recibos v1 terminales, (2) verificar el SHA256 del original contra el recibo v1 y su tamaño, (3) consultar el catálogo canónico de la misma organización y bodegas activas, (4) registrar evidencia v2 separada de v1, sin reemplazar o sumar recibos, y (5) comparar resultados y contradicciones; no promover stock.
