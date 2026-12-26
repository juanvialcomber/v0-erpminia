# QA dedicado: aprobación única acotada

La política de Producción permanece inmutable. El alcance de QA es un registro
opt-in separado que referencia al administrador designado ya validado, sin
ampliar los módulos ni los cargos de la política de Producción.

1. Revisar y ejecutar `scripts/sql/provision-dedicated-qa-single-approval.sql`.
   El script **no activa el alcance**, no crea solicitudes y no concede permisos.
2. Verificar la autorización del propietario, organización canónica, cargo exacto
   QA MOTIL - SOLO LECTURA, perfil QA activo viewer y administrador designado
   existente. Crear explícitamente un único registro de
   `role_matrix_qa_single_approval_scope` con la referencia de autorización.
   La fila es inmutable excepto su estado de activación y puede deshabilitarse.
3. Las solicitudes anteriores mantienen su doble aprobación e historial.
   Resolverlas por el flujo normal (por ejemplo, rechazo por sustitución) antes
   de volver a solicitar. Nunca cambiar sus columnas de política ni borrarlas.
4. Solo nuevas solicitudes de ese cargo, solicitadas por el administrador
   designado, con motivo registrado y operación upsert LEC para
   `mant_operaciones` o `fin_compras` se enrutan a aprobación única existente.
   La decisión explícita de Juan sigue siendo necesaria; no se escribe stock,
   roles de otros usuarios ni accesos administrativos.
5. La resolución vuelve a comprobar el perfil activo, ámbito de la organización,
   política habilitada y aprobador designado. Deshabilitar el alcance detiene
   nuevas solicitudes y decisiones pendientes. Las demás solicitudes siguen
   las reglas anteriores.

Después de las dos aprobaciones comprobar la matriz efectiva (exactamente
2 LEC, cero ED) y el entorno protegido de GitHub antes de lanzar QA autenticada.
