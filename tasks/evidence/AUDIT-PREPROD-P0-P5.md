# Auditoría preproducción — requisitos comerciales y de seguridad

**Fecha:** 2026-11-30 10:45 CST
**Alcance:** requisitos 1–8 proporcionados por el usuario.
**Objeto validado:** working tree actual de `crm-blackit` (base Git `20e24b4` más cambios T014/branding todavía no comprometidos).
**Resultado funcional:** **APTO EN PREPRODUCCIÓN**. Los ocho requisitos tienen evidencia ejecutada y vigente.
**Restricción:** este documento **no autoriza por sí solo el despliegue**; la activación de V2, SMTP real y el release P6 siguen siendo controles operativos obligatorios.

## 1. Resumen de ejecución

| Nivel                            |                               Resultado | Entorno                                                 |
| -------------------------------- | --------------------------------------: | ------------------------------------------------------- |
| API, suite completa              |     **196 passed, 14 skips declarados** | `crm_test`, un worker                                   |
| Migraciones de integración       |                        **14/14 passed** | `crm_migration_test` aislada y posteriormente eliminada |
| Web, suite completa              | **180 passed, 3 skips no relacionados** | Vitest/jsdom                                            |
| HTTP real con `AUTH_SCOPE_V2=*** |                        **10/10 passed** | API aislada `127.0.0.1:3002`, `crm_test`                |
| HTTP real con `AUTH_SCOPE_V2=*** |                        **10/10 passed** | API aislada `127.0.0.1:3003`, `crm_test`                |
| E2E completo                     |                        **93/93 passed** | 31 Chromium + 31 Firefox + 31 WebKit                    |
| Accesibilidad axe                |                        **18/18 passed** | 6 recorridos por cada motor                             |
| Build API                        |                                **PASS** | TypeScript `tsc`                                        |
| Build web/PWA                    |                                **PASS** | Vite production build                                   |
| Logs de las APIs aisladas        |               **Sin entradas level=50** | Puertos 3002/3003                                       |

Los 14 skips iniciales de API fueron cerrados ejecutando `src/migrate.test.ts` explícitamente contra `crm_migration_test`. Los 3 skips web son pruebas previas de filtrado/teclado de CommandPalette y no afectan los requisitos 1–8.

## 2. Matriz de aceptación

### 1. Perfiles y permisos — **APROBADO**

- **SuperAdmin/Admin:** creación y edición de usuarios, pipelines y campos validadas por `users-roles.test.ts`, `users-settings.test.ts`, `pipeline-stages.test.ts`, `commercial-fields.test.ts` y `Settings.test.ts`.
- **Gerencial:** creación de Ventas bajo sí mismo, visibilidad recursiva de su rama, reportes por alcance, cargas/descargas y mailing validados por `users-roles.test.ts`, `scope-reports.test.ts`, `mass-operations.test.ts`, `scope-mailing.test.ts` y `scope-campaign-send.test.ts`.
- **Ventas:** altas con propietario propio, listados limitados a sus registros, bloqueo de eliminación y reportes restringidos al propio usuario validados por `commercial-fields.test.ts`, `scope-opportunities.test.ts`, `scope-reports.test.ts` y las suites HTTP ON/OFF.
- **Admon:** lectura tenant sin permisos de eliminación/edición, comentarios vinculados y reportes individual/grupal validados por `scope-opportunities.test.ts`, `activities-post.test.ts`, `EntityComments.test.ts`, `scope-reports.test.ts` y `PipelineUnified.test.ts`.
- Los endpoints revalidan rol, tenant, jerarquía, propietario y estado del usuario; no dependen solamente de controles visuales.

### 2. Altas y jerarquía — **APROBADO**

- `managerId`, CTE recursiva, creación por rol, jefe elegible y reasignación antes de desactivar/eliminar están cubiertos por `users-roles.test.ts`, `users-settings.test.ts` y servicios de jerarquía/alcance.
- Se validan ciclos, jefes inactivos, cross-tenant, último SuperAdmin y subordinados al cambiar/desactivar un jefe.
- UI: Gerencial solo crea Ventas bajo sí mismo; el árbol muestra dos ramas y descendientes (`Settings.test.ts`).

### 3. Campos mínimos obligatorios — **APROBADO**

- API rechaza contactos nuevos sin **nombre, cargo, empresaId, email o teléfono** (`commercial-fields.test.ts`).
- Empresa relacional es obligatoria también con flag OFF (`commercial-relationships.test.ts`).
- Propietario se asigna por defecto del actor; Gerencial/Admin pueden asignar solo dentro de su alcance y Ventas no puede reasignar (`commercial-fields.test.ts`, `Contactos.test.ts`, `Empresas.test.ts`).
- Las reglas se mantienen en actualización e importación: no se puede limpiar un obligatorio ni el propietario.

### 4. Campos complementarios — **APROBADO**

- **Empresa:** razón social, dirección, ciudad, estado, vertical, giro, origen y condiciones de compra persisten y regresan en lectura (`commercial-fields.test.ts`, `Empresas.test.ts`).
- **Contacto:** rol, ubicación y tipo se validan y persisten; el catálogo de tipos y su alcance se comprueba por API y UI (`commercial-fields.test.ts`, `Contactos.test.ts`).
- Email/teléfono normalizados, relaciones N:M y bandeja de conflictos también tienen cobertura.

### 5. Empresa, oportunidad y cotizaciones — **APROBADO**

- Oportunidad requiere empresa, permite una sola principal abierta por empresa/pipeline y conserva valor/propietario (`commercial-relationships.test.ts`).
- Cotización requiere oportunidad, hereda empresa/contacto y rechaza vínculos contradictorios.
- Se validan importe manual/cotización vigente, ficha 360°, PDF upload/download autorizado por el padre y filtros por owner/tenant.
- UI: `Empresas.test.ts` valida la ficha y adjunto PDF; `Presupuestos.test.ts` valida herencia; `PipelineUnified.test.ts` valida empresa, valor y cotización en ambas vistas.
- Las nueve etapas canónicas y sus outcomes están comprobadas por `pipeline-stages.test.ts` y las 14 pruebas de migración.

### 6. Avance Kanban — **APROBADO**

- Nueve columnas en orden: **Nuevo, ToDo, Contactado, Presentación, Levantamiento/Preventa, Cotización, Evaluación, Cierre, Caído**.
- Drag-drop nativo y alternativa por teclado comparten la misma transición API; Cierre produce `won` y Caído `lost`.
- E2E comprueba creación, drag-drop a ToDo, teclado, bloqueo de cerradas, filtros compartidos Kanban/Tabla y rutas legacy en los tres motores.
- `PipelineUnified.test.ts` cubre además reapertura y autoridad del API al eliminar.

### 7. Propietario visible — **APROBADO**

- Owner relacional y nombre visible se comprueban en Contactos y Empresas (`Contactos.test.ts`, `Empresas.test.ts`).
- Pipeline muestra empresa, propietario, valor y cotización en Kanban/Tabla (`PipelineUnified.test.ts`).
- API aplica owner/tenant reales a listas, detalle, export y mutaciones (`commercial-fields.test.ts`, `scope-opportunities.test.ts`).

### 8. Pipeline unificado configurable — **APROBADO**

- Crear, renombrar sin cambiar `key/outcome`, reordenar atómicamente y desactivar/borrar etapas en uso con reasignación están cubiertos por `pipeline-stages.test.ts` y `SettingsPipelines.test.ts`.
- La matriz de roles impide que Ventas configure pipelines.
- E2E confirma que las nueve etapas base permanecen ordenadas y sin duplicados, incluso al compartir filtros con Tabla.

## 3. Hallazgos y bloqueos para producción

### B-01 — Activación de V2 pendiente — **control obligatorio**

El stack principal quedó deliberadamente con `AUTH_SCOPE_V2=***. La compatibilidad OFF está aprobada, pero **las restricciones nuevas de alcance no deben darse por activas en producción hasta ejecutar el rollout ON**. Se comprobó ON en una API aislada, no en el despliegue principal.

### B-02 — SMTP real no certificado — **pendiente operativo**

La lógica de mailing, alcance, idempotencia y workers está aprobada con mocks/dry-run. Falta configurar SMTP en el entorno destino y enviar a un buzón controlado. No debe hacerse una campaña masiva como prueba inicial.

### B-03 — Release aún no formalizado — **pendiente P6**

La auditoría cubre el working tree actual, que contiene cambios T014/branding aún sin commit. Antes de producción se requiere commit/tag del candidato, `RELEASE.md`, aprobación humana y despliegue exacto de ese artefacto.

### Observaciones menores

- Tres skips previos de CommandPalette permanecen fuera del alcance funcional de esta auditoría.
- Existen warnings Vue previos de inyección en pruebas Dashboard/Tareas; no produjeron fallos ni errores HTTP en las APIs aisladas.
- Opera se cubre por motor Chromium; no se validó un ejecutable Opera instalado.

## 4. Limpieza y estado final

- Cuentas E2E temporales eliminadas de `crm` y `crm_test`.
- Fixtures E2E de empresas, contactos y oportunidades: **0 residuales**.
- APIs aisladas 3002/3003 detenidas y `crm_migration_test` eliminada.
- Stack principal restaurado a `AUTH_SCOPE_V2=*** y `RATE_LIMIT_MAX=300`.
- `admin@blackit.com.mx` permanece activo; `admin@crm.local` permanece desactivado.
- `git diff --check`: sin errores.

## 5. Recomendación de salida

1. Confirmar y etiquetar el working tree auditado.
2. Realizar backup y desplegar con secretos, CORS/HTTPS y rollback documentado.
3. Ejecutar smoke con cinco roles en el entorno destino y activar V2 de forma controlada.
4. Configurar SMTP y validar entrega a un buzón controlado.
5. Repetir el smoke post-despliegue de login BlackIT, jerarquía, Contactos, Empresas, Oportunidades, cotizaciones, Pipeline y reportes.

**Conclusión:** no se detectaron bloqueos funcionales en los ocho requisitos. La salida a producción queda condicionada a B-01, B-02 y B-03, no a nuevas correcciones funcionales de P0–P5.
