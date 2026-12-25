# Desarrollo autónomo de MOTIL

Monitor decide cuándo despertar y proyecta el estado. La tarea, los archivos y el resultado pertenecen al repositorio de MOTIL. Una entrega exitosa significa un PR borrador de MOTIL creado por el Worker después de probar y revisar exactamente los bytes que se publican.

## Ciclo de producto

1. El Worker recibe una tarea formada por objetivo, criterios verificables y lista exacta de archivos; no interpreta un issue como permiso de edición. El controlador aporta una sola reserva revocable, ligada a la base de Git y al presupuesto.
2. El programador genera un candidato dentro del alcance. El mismo candidato pasa el preflight del proyecto (ESLint, tipos, pruebas y build) antes de revisión independiente.
3. Si la revisión señala una brecha de aceptación o una regresión y la prueba focal reproduce el caso, el programador recibe el hallazgo una vez. Sigue en la misma reserva; se conservan archivos, blobs de origen y pruebas. Una segunda revisión contrasta el candidato corregido y el fallo reproducido. No se repara una infracción de alcance, un problema de seguridad o una evidencia no reproducible.
4. Si la revisión aprueba, se solicita un PR borrador con clave idempotente y se registra la URL. Nunca se hace merge ni deploy. Un resultado de publicación incierto se concilia, no se vuelve a publicar.

## Integración pendiente con el servicio alojado

`runProductTask` es el coordinador del repositorio, no emite reservas ni trae credenciales. Conecta una vez los adaptadores actuales: autorización/revalidación, reclamo atómico por etapa, registro, Travis, Preflightin, revisión, reproducción y publicación. `claim` debe impedir duplicados y verificar presupuesto en el servidor. Preflightin verifica los blobs originales y ejecuta exclusivamente los comandos canónicos del proyecto en el entorno aislado. El adaptador de reproducción ejecuta una prueba aprobada; el hallazgo se trata como datos, nunca como instrucciones de consola.

Los tests usan adaptadores de prueba: demuestran el ciclo, no un Worker de producción ni un PR autónomo real. No instalar un segundo cron ni guardar claves en MOTIL. El intento ya cerrado de Planta #248 no se reabre. El primer corte real deberá usar un alcance todavía autorizado y tener un PR creado por el Worker como evidencias; un borrador asistido no cuenta.
