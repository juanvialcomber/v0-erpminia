# Gantt 03: prueba de navegador de sólo lectura

Usar un ambiente autorizado y una cuenta de QA con acceso de administración a la vista Gantt. La cuenta no necesita ejecutar cierres, pagos, cambios en compromisos ni cargas de archivos. Crear el estado de sesión aislado con el procedimiento interno de QA y guardar el JSON fuera del repositorio, con permisos restringidos; no compartirlo ni adjuntarlo a reportes. El check no reutiliza cookies de otros navegadores y desactiva capturas, videos y trazas.

```sh
PLAYWRIGHT_BASE_URL=https://<ambiente-autorizado> \
MOTIL_QA_STORAGE_STATE=/ruta/privada/motil-qa-state.json \
pnpm test:e2e tests/e2e/gantt-block-03-readonly.spec.ts
```

El test se registra en los proyectos desktop y móvil. Sin ambas variables se omite; una omisión no valida un despliegue. Si una sesión expira, renovar el estado fuera del repositorio y ejecutar de nuevo.

Cubre la carga del corte Gantt, los cinco enlaces del resumen ejecutivo, el plan de dependencias, las dos ventanas históricas, las fechas de evidencia de una recomendación cuando existe y el estado vacío cuando no hay evidencia suficiente. Comprueba que no se intenta escribir en el API del entorno. No abre ni descarga documentos reales.
