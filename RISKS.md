# RISKS — CRM BlackIT

| ID | Severidad | Riesgo | Mitigación / propietario | Estado |
|---|---|---|---|---|
| R-01 | Alta | La visibilidad actual no es obligatoria ni uniforme en listados, detalle, exports, reportes y workers; registros sin propietario pueden ser fail-open. | T005A/B1 cierran core, tareas, cotizaciones, imports, downloads y comentarios con flag OFF; T005B2 debe cerrar listas/mailing, reportes, schedules, workers y frontend antes de producción. | Parcialmente mitigado en T005B1 |
| R-02 | Media | `vite build` en Windows falla con `Access is denied` al eliminar temporales de esbuild; Docker compila correctamente. | Raphael: usar Docker para builds de validación y documentar workaround; no bloquea el servidor de pruebas. | Abierto |
| R-03 | Alta | Dependencias reportan 26 vulnerabilidades en API (8 altas) y 56 en web (4 altas, 4 críticas). | Raphael + Donatello: inventario separado de `npm audit`, actualizar por compatibilidad sin `audit fix --force` indiscriminado. | Abierto |
| R-04 | Alta | `migrate.ts` no tiene historial transaccional/advisory lock; despliegues mixtos pueden producir estados parciales. | T003: migraciones versionadas, lock, transacciones e idempotencia. | Cerrado en T003 |
| R-05 | Media | Dockerfiles usan Node 20 mientras `.nvmrc`/root indican Node 24 y hay warnings de engines. | Donatello: alinear después del baseline, validando builds completas. | Abierto |
| R-06 | Media | `minio/minio:latest` no se pudo descargar de Docker Hub; el entorno usa una etiqueta local de `quay.io/minio/minio:latest`. | Donatello: fijar una imagen disponible y probada antes de producción. | Abierto |
| R-07 | Alta | Empresa/contacto/oportunidad/cotización tienen tenancy y relaciones inconsistentes; backfill ingenuo puede asignar datos incorrectos. | B1 suprime expansiones relacionales no autorizadas en cotización; T007/T009: backfill unívoco, bandeja de ambiguos y reconciliación de FK históricas. | Abierto |
| R-08 | Media | Las pruebas de seguridad HTTP pueden retornar sin ejecutar casos si no hay API. | T003: fallo explícito por API ausente y job de integración real. | Cerrado en T003 |
| R-09 | Media | Migrar etapas por nombre puede romper cierre, alertas, reportes y E2E. | T010: claves/outcomes estables, mapa old→new y pruebas de regresión. | Abierto |
| R-10 | Media | La contraseña contiene caracteres especiales; interpolarla manualmente en shells o URLs puede romper conexiones. | Raphael: derivar URLs desde la configuración validada del contenedor; nunca imprimir secretos. | Mitigado en baseline |
| R-11 | Baja | `apps/api` declara `npm run lint`, pero `eslint` no está instalado; la comprobación no puede ejecutarse. | Donatello: definir dependencia/configuración de lint en una tarea separada sin bloquear T003. | Abierto |
| R-12 | Baja | La regeneración completa de contratos golden puede introducir drift ajeno a la tarea. | Raphael: revisar siempre el diff y aplicar cambios selectivos como en T004. | Abierto |

## Riesgos aceptados temporalmente

- El entorno local conserva datos históricos de pruebas; no se utiliza como evidencia de una migración limpia de producción.
- Tres pruebas web permanecen skipped de manera previa al proyecto; no se consideran omitidas silenciosamente porque Vitest las reporta explícitamente.
