# PLAN — Evolución CRM BlackIT

## Secuencia y dependencias

P0 → P1 → P2 → P3 → P4 → P5 → P6. Las tareas de frontend pueden ejecutarse en paralelo con backend cuando sus contratos estén cerrados, pero ninguna se marca Done sin integración y pruebas.

| ID | Fase | Entregable y aceptación | Dependencias | Owner | Est. |
|---|---|---|---|---|---|
| T001 | P0 | SPEC, CONSTRAINTS, PLAN y backlog aprobados y versionados. | Ninguna | Splinter | S |
| T002 | P0 | Baseline reproducible: builds/tests ejecutados, backup de PostgreSQL, evidencia de estado y riesgos iniciales. | T001 | Raphael | M |
| T003 | P0 | Harness seguro: BD desechable, pruebas HTTP que fallan si API ausente, migraciones versionadas con historial/advisory lock e idempotencia demostrada. | T002 | Donatello + Raphael | L |
| T004 | P1 | Catálogo de cinco roles, `managerId`, validación de jerarquía, seeds/migración y resolvedor recursivo con pruebas de ciclos/tenant/profundidad. | T003 | Donatello + Splinter | L |
| T005 | P1 | Política central de alcance aplicada a list/detail/mutations/bulk/CSV/downloads/reportes/workers; legado sin owner cerrado a Admin. | T004 | Splinter + Donatello | L |
| T006 | P1 | Settings con altas por rol, selector de jefe, árbol, reasignación y rutas/acciones protegidas. | T004, T005 | Leonardo | M |
| T007 | P2 | Campos obligatorios/complementarios, propietario en contacto/empresa y backfill con bandeja de ambiguos. | T004, T005 | Donatello | L |
| T008 | P2 | Formularios y listas de Contactos/Empresas con empresa relacional, owner visible/default y asignación autorizada. | T007 | Leonardo + Michelangelo | M |
| T009 | P3 | `empresaId` en oportunidades, oportunidad principal, ficha 360°, cotización heredada y archivos descargables con alcance. | T007, T005 | Donatello + Leonardo | L |
| T010 | P4 | Etapas con key/outcome, CRUD/reordenación, mapa de migración, transiciones Cierre/Caído y etapas en uso protegidas. | T003, T009 | Donatello + Splinter | L |
| T011 | P4 | Kanban/Tabla unificado con nueve etapas, empresa/owner/cotización, filtros por alcance y teclado/móvil. | T009, T010 | Leonardo + Michelangelo | L |
| T012 | P5 | Comentarios de Admon y reportes individual/subárbol/grupo con paridad de IDs/importes en UI/CSV/PDF/email. | T005, T009, T011 | Donatello + Leonardo | M |
| T013 | P5 | Import/export y asignación masiva limitados por alcance; CSV seguro; mailing operativo y workers revalidando permisos. | T012 | Donatello + Splinter | L |
| T014 | P6 | Suites completas, E2E por cinco roles y tres motores, axe, concurrencia, restore, feature flag, RELEASE y rollback <5 min. | Todas | Raphael + Splinter | L |

Estimaciones: S pequeña, M mediana, L grande. No comprometen fecha hasta medir baseline y dividir tareas L en subtareas atómicas.

## Gates por fase

### Gate P0 — Fundamentos
- Backup y baseline almacenados fuera de Git si contienen datos.
- Tests HTTP no pueden pasar por ausencia de API.
- Migración limpia y segunda ejecución sin delta.

### Gate P1 — Seguridad funcional
- Dos ramas Gerencial/Ventas demuestran aislamiento total.
- Ciclos, cross-tenant, último SuperAdmin y owner nulo cubiertos.
- Selectores de jefe/propietario limitados por alcance.

### Gate P2 — Integridad comercial
- API rechaza cualquier alta sin los cinco campos obligatorios + propietario.
- Backfill reconciliado; ambiguos solo visibles para Admin.
- Owner visible y asignación dentro del alcance.

### Gate P3/P4 — Flujo operativo
- Empresa → Contacto → Oportunidad → Cotización válido de extremo a extremo.
- No hay relaciones contradictorias ni descargas abiertas.
- Drag-drop y teclado comparten transición atómica; Cierre=won y Caído=lost.

### Gate P5 — Paridad de canales
- Mismos IDs/importes en pantalla, exports, reportes y correo.
- Desactivar usuario invalida envíos futuros.
- CSV protegido contra formula injection.

### Gate P6 — Entrega
- Suites y E2E verdes, sin nuevas violaciones axe.
- Restore ensayado y flag off/on verificado.
- `RELEASE.md`, riesgos y aprobación humana antes de producción.

## Estrategia de commits

Un commit atómico por tarea o subtarea: `type(TXXX): descripción [TXXX]`. Tests primero para comportamiento nuevo. No mezclar regeneración de goldens con refactors no relacionados.
