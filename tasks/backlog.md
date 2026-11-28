# Backlog — CRM BlackIT

## In Progress

### T014 — Integración y release candidate

- **Owner:** Raphael + Splinter
- **Aceptación:** suites/E2E/axe/restore/concurrencia verdes, flag y rollback ensayados, RELEASE y riesgos aprobados.
- **Dependencias:** T001–T013. **Estimación:** L.

## Ready

_Vacío._

## Review

_Vacío._

## Done

### T013 — Masivos y mailing autorizados

- **Owner:** Donatello + Splinter
- **Aceptación:** CSV seguro y scoped, asignación limitada, workers revalidan rol/jerarquía/estado y no duplican envíos.
- **Dependencias:** T012. **Estimación:** L.
- **Evidencia:** `tasks/evidence/T013.md`; API 207/207, verificación posterior 22/22, contratos 192 rutas, build y Prettier verdes. Flag OFF; E2E y concurrencia de procesos desplegados quedan para T014.

### T012 — Comentarios y reportes por alcance

- **Owner:** Donatello + Leonardo
- **Aceptación:** Admon comenta sin editar; reportes individual/subárbol/grupo con paridad UI/CSV/PDF/email.
- **Dependencias:** T005, T009, T011. **Estimación:** M.
- **Evidencia:** `tasks/evidence/T012.md`; API 186 passed + 13 skips declarados en BD desechable, web 174 passed + 3 skips previos, HTTP 9/9, typecheck/build/Prettier/contratos verdes. Sin commits, despliegue ni activación V2; E2E visual/multi-motor y restore quedan para T014.

### T011 — Kanban/Tabla unificado

- **Owner:** Leonardo + Michelangelo
- **Aceptación:** nueve etapas, empresa/owner/cotización, filtros, drag-drop/teclado, móvil y tres motores.
- **Dependencias:** T009, T010. **Estimación:** L.
- **Evidencia:** `tasks/evidence/T011.md`; API 195/195, web 163 ejecutadas + 3 skips, builds verdes. E2E vivo/multi-motor pendiente para T014.

### T010 — Pipeline estable y configurable

- **Owner:** Donatello + Splinter
- **Aceptación:** key/outcome, CRUD/reordenación, mapa de etapas, Cierre/Caído y protección de etapas en uso.
- **Dependencias:** T003, T009. **Estimación:** L.
- **Evidencia:** `tasks/evidence/T010.md`; API 194/194, web 154 ejecutadas + 3 skips, migración 13/13, typecheck/build verdes y 005 idempotente. Sin commits, despliegue ni activación V2; conciliación real, E2E/restore y concurrencia quedan para operación/T014.

### T009 — Empresa, oportunidad y cotización

- **Owner:** Donatello + Leonardo
- **Aceptación:** `empresaId`, oportunidad principal, ficha 360°, cotización heredada, regla explícita de valor y archivos autorizados; backfill 004 sin inferencias ambiguas.
- **Dependencias:** T005, T007. **Estimación:** L.
- **Evidencia:** `tasks/evidence/T009.md`; API 185/185, web 142/142 ejecutadas (3 skips previos), migración 11/11, builds API/web y Prettier verdes. Sin commits, despliegue ni activación V2; conciliación real y E2E/restore quedan para operación/T014.

### T008 — Formularios y listas comerciales

- **Owner:** Leonardo + Michelangelo
- **Aceptación:** obligatorios UI/API, owner default/visible, empresa relacional y asignación limitada.
- **Dependencias:** T007. **Estimación:** M.
- **Evidencia:** `tasks/evidence/T008.md`; web 137/137 ejecutadas (3 skips previos), API 164/164 unitarias ejecutadas, build y Prettier verdes. HTTP vivo 8/9 por drift imagen/base previo registrado en D-08; sin despliegue ni activación V2.

### T007 — Campos y propietario backend

- **Owner:** Donatello
- **Aceptación:** campos de SPEC, owner relacional y backfill con ambiguos revisables; constraints validados.
- **Dependencias:** T004, T005. **Estimación:** L.
- **Evidencia:** `tasks/evidence/T007.md`; 173/173 pruebas, 9/9 HTTP, build y Prettier verdes. Base principal pendiente de migrar antes de T008.

### T006 — Usuarios y árbol en Settings

- **Owner:** Leonardo
- **Aceptación:** altas por rol, jefe, reasignación, árbol y acceso directo protegido; solo opciones autorizadas.
- **Dependencias:** T004, T005. **Estimación:** M.
- **Evidencia:** `tasks/evidence/T006.md`; API 159/159, web 124/124 ejecutadas (3 skips previos), builds API/web y Prettier verdes. Sin despliegue ni E2E vivo por la restricción de reinicio.

### T005B2 — Alcance en reportes, listas/mailing, schedules y workers

- **Owner:** Splinter + Donatello
- **Aceptación:** política central y revalidación en reportes/schedules/mailing/jobs/automatizaciones; paridad de IDs/importes y pruebas cross-branch/cross-tenant. Los canales sin contexto quedan fail-closed bajo V2, no habilitados.
- **Dependencias:** T005B1. **Estimación:** L.
- **Evidencia:** `tasks/evidence/T005B2.md`; 152/152 suite completa con ambas bases, 20/20 pruebas B2, HTTP 9/9, build y Prettier verdes. Residuales operativos en D-05–D-07/R-13–R-15; no equivale a activar T005 en producción.

### T001 — Formalizar gobierno del proyecto

- **Owner:** Splinter
- **Aceptación:** `SPEC.md`, `CONSTRAINTS.md`, `PLAN.md` y este backlog existen, están completos y se revisa el diff.
- **Dependencias:** ninguna.
- **Estimación:** S.
- **Evidencia:** archivos creados y `git diff --check` sin errores.

### T002 — Baseline, backup y riesgos

- **Owner:** Raphael
- **Aceptación:** builds/tests ejecutados con resultados; backup PostgreSQL creado; estado de datos y riesgos documentados; no se altera producción.
- **Dependencias:** T001. **Estimación:** M.
- **Evidencia:** `tasks/evidence/T002.md`; API 66/66, web 113 passed + 3 skipped, build web Docker PASS, backup y hash registrados.

### T003 — Harness y migraciones versionadas

- **Owner:** Donatello + Raphael
- **Aceptación:** pruebas HTTP fallan sin API; BD desechable; historial/advisory lock; dos corridas sin delta.
- **Dependencias:** T002. **Estimación:** L.
- **Evidencia:** `tasks/evidence/T003.md`; 61/61 unitarias/migración, 9/9 HTTP, negativo sin API, build y Prettier verdes.

### T004 — Roles y jerarquía backend

- **Owner:** Donatello + Splinter
- **Aceptación:** cinco roles, `managerId`, CTE recursiva, ciclos/tenant/profundidad/último SuperAdmin cubiertos.
- **Dependencias:** T003. **Estimación:** L.
- **Evidencia:** `tasks/evidence/T004.md`; 84/84 pruebas, migración local idempotente, reinicio realizado y SuperAdmin BlackIT configurado.

### T005A — Política central y recursos core

- **Owner:** Splinter + Donatello
- **Aceptación:** servicio central con flag OFF por defecto; oportunidades list/detail/create/update/delete/export/bulk/timeline y legado de contactos/companies con pruebas cross-branch/cross-tenant y compatibilidad OFF.
- **Dependencias:** T004. **Estimación:** L.
- **Evidencia:** `tasks/evidence/T005A.md`; 113/113 suite completa, 28/28 pruebas de alcance, cobertura scope.ts 100%, HTTP 9/9.

### T005B1 — Alcance central en canales secundarios operativos

- **Owner:** Splinter + Donatello
- **Aceptación:** tareas, cotizaciones, archivos/downloads, import y comentarios reutilizan T005A con flag OFF; pruebas cross-branch/cross-tenant, unassigned, descarga y compatibilidad OFF verdes.
- **Dependencias:** T005A. **Estimación:** L.
- **Evidencia:** `tasks/evidence/T005B1.md`; 132/132 suite completa, 19/19 pruebas B1, cobertura scope.ts 100%, HTTP 9/9. Listas/mailing, reportes, schedules, workers y frontend quedan en T005B2.
