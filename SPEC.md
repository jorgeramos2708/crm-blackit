# SPEC — Evolución CRM BlackIT

**Estado:** APROBADA por el usuario el 2026-11-23 («Adelante»).
**Modo:** Brownfield sobre `crm-blackit`; `crm` permanece intacto como referencia.

## 1. Objetivo

Convertir el CRM actual en un sistema comercial con cinco perfiles, jerarquía recursiva, visibilidad por propietario y subárbol, ficha integral de empresa/contacto, oportunidades con cotizaciones y un pipeline unificado configurable con tablero Kanban.

## 2. Alcance

### Incluye

1. Roles `superadmin`, `admin`, `gerencial`, `ventas` y `admon`.
2. Alta y administración de usuarios con `managerId`, sin ciclos ni jerarquías entre tenants.
3. Contacto con nombre, cargo, empresa, correo, teléfono y propietario obligatorios.
4. Campos complementarios de empresa y contacto descritos en FR-04.
5. Propietario por defecto del usuario autenticado y asignación manual autorizada.
6. Empresa con oportunidad principal, valor, etapa y cotizaciones estructuradas/archivos.
7. Kanban por empresa/oportunidad principal con nueve etapas iniciales.
8. Propietario visible en personas, empresas, oportunidades, tablas y tarjetas.
9. Pipeline unificado configurable y extensible.
10. Comentarios, reportes por alcance, cargas/descargas masivas y mailing dentro del mismo modelo de autorización.

### Fuera de esta iteración

- Multi-tenant SaaS entre empresas dentro de un mismo despliegue.
- Reescritura del frontend o sustitución del stack.
- Un segundo sistema de adjuntos, cotizaciones, equipos o permisos paralelo.
- Migración destructiva de columnas, etapas o datos históricos.
- Configuración de secretos OAuth/SMTP por Gerencial.

## 3. Matriz de autorización aprobada

| Capacidad              | SuperAdmin            | Admin                    | Gerencial                        | Ventas               | Admon                 |
| ---------------------- | --------------------- | ------------------------ | -------------------------------- | -------------------- | --------------------- |
| Crear usuarios         | Cualquier perfil      | Gerencial/Ventas/Admon   | Solo Ventas bajo sí              | No                   | No                    |
| Gestionar jerarquía    | Completa              | Sin gestionar SuperAdmin | Subordinados directos            | No                   | No                    |
| Visibilidad            | Todo el tenant        | Todo el tenant           | Propio + subárbol recursivo      | Solo propio          | Todo el tenant        |
| Crear/editar registros | Todo                  | Todo                     | Dentro de alcance                | Solo propios         | No                    |
| Eliminar registros     | Sí                    | Sí                       | No                               | No                   | No                    |
| Asignar propietario    | Cualquiera del tenant | Cualquiera del tenant    | Solo subárbol                    | Automático: él mismo | No                    |
| Pipelines/campos       | Sí                    | Sí                       | No                               | No                   | No                    |
| Comentar               | Sí                    | Sí                       | En alcance                       | En propios           | En cualquier registro |
| Reportes               | Todos                 | Todos                    | Individual/subárbol              | Solo propios         | Individual/grupal     |
| Masivos                | Sí                    | Sí                       | Limitados a subárbol             | No                   | No                    |
| Mailing                | Completa              | Completa                 | Operativa, sin secretos globales | No                   | No                    |

Los permisos por usuario existentes se conservan como overrides, nunca para ampliar el alcance fuera de lo permitido por la matriz.

## 4. Requisitos funcionales verificables

### FR-01 — Roles y permisos

- La API aplica la matriz en listados, detalle, mutaciones, bulk, CSV, descargas, reportes y workers.
- Ocultar controles en frontend es complementario, nunca la medida de seguridad.
- Ventas y Admon no pueden eliminar registros.

### FR-02 — Usuarios y jerarquía

- `users.managerId` es FK autorreferenciada nullable.
- Gerencial ve su propio registro y todos sus descendientes recursivos.
- Se rechazan autojefatura, ciclos, jefe inactivo/inexistente y jefe de otro tenant.
- Desactivar o mover un usuario con subordinados exige reasignación explícita.
- El último SuperAdmin activo no puede degradarse ni desactivarse.

### FR-03 — Alta obligatoria de contacto

- Obligatorios en UI y API: `nombre`, `cargo`, `empresaId`, `email`, `telefono`, `propietarioId`.
- Email se normaliza y valida; teléfono se normaliza sin inventar formato internacional.
- El propietario se asigna por defecto del usuario autenticado.

### FR-04 — Campos complementarios

- Empresa: razón social, dirección, ciudad, estado, vertical, giro, origen y condiciones de compra.
- Contacto: rol, ubicación y tipo `aliado|tecnico|tomador_decision|dueno|ceo|administracion`.
- Estos campos son opcionales salvo cambio posterior aprobado.

### FR-05 — Propietario

- Contactos, empresas y oportunidades tienen propietario relacional.
- SuperAdmin/Admin asignan a cualquier usuario activo del tenant; Gerencial solo dentro de su subárbol; Ventas no reasigna.
- El propietario aparece en listas, detalle, tarjetas Kanban y exports.

### FR-06 — Empresa, oportunidad y cotización

- `oportunidades.empresaId` se añade y se backfill solo cuando la relación sea unívoca.
- Cada empresa tiene como máximo una oportunidad principal/activa por pipeline para el tablero.
- La ficha de empresa incluye Resumen, Contactos, Oportunidades, Cotizaciones, Archivos e Historial.
- Cotización pertenece a una oportunidad y hereda empresa/contacto; se reutilizan `presupuestos` y `archivos`/MinIO.
- El valor de oportunidad y la cotización vigente tienen una regla explícita de sincronización, sin dobles fuentes de verdad silenciosas:
  - `importeManual` conserva el último importe manual y `importe` es el valor efectivo usado por listas y reportes.
  - Si existe una cotización `aceptada` con `esVigente=true`, `importe = total` de esa cotización. Aceptar otra cotización de la misma oportunidad sustituye explícitamente a la anterior, que queda `enviada` y no vigente; nunca se elige silenciosamente entre varias aceptadas legacy.
  - Al rechazar, desactivar o eliminar la cotización vigente, `importe` vuelve a `importeManual`; no se reactiva una cotización histórica automáticamente.
  - Con una cotización vigente, API y workers rechazan cambios manuales de `importe`. `importeManual` no es escribible directamente por payload y sólo cambia junto a un importe manual permitido o durante la migración.
  - Las altas nuevas exigen empresa en oportunidad y padre en cotización mediante triggers `BEFORE INSERT`; las filas legacy pendientes siguen siendo actualizables para conciliación, sin convertir sus constraints en destructivas.

### FR-07 — Kanban unificado

- Nueve etapas iniciales: Nuevo, ToDo, Contactado, Presentación, Levantamiento/Preventa, Cotización, Evaluación, Cierre y Caído.
- La tarjeta muestra empresa, oportunidad, propietario, valor, cotización y salud.
- Drag-and-drop y alternativa por teclado usan el mismo endpoint transaccional.
- Cierre equivale a ganado; Caído equivale a perdido.

### FR-08 — Visibilidad y comentarios

- Admon lee todo, no edita ni elimina, pero puede comentar en cualquier registro permitido.
- Los comentarios reutilizan actividades y conservan autor, fecha, entidad y alcance.

### FR-09 — Pipeline configurable y canales secundarios

- Admin/SuperAdmin crea, edita, reordena y desactiva etapas; etapas en uso no se borran destructivamente.
- Reportes, masivos, mailing y workers reevalúan rol, jerarquía y estado del usuario al ejecutar.
- Los IDs e importes visibles deben coincidir con CSV/PDF/email.

## 5. Decisiones de arquitectura

1. **Autorización central:** una política de rol + tenant + propietario + subárbol, sin nuevas comparaciones dispersas de `admin`.
2. **Jerarquía:** CTE recursiva de PostgreSQL; `equipos` permanece como agrupación complementaria.
3. **Modelo comercial:** empresa → oportunidad → cotización; no se duplica etapa en `companies`.
4. **Claves estables:** etapas con `key` y `outcome=open|won|lost`; nombres, colores y orden son configuración.
5. **Datos existentes:** expandir → backfill → validar → restringir; drops solo en una versión posterior aprobada.
6. **Sin inferencias ambiguas:** relaciones dudosas van a una bandeja de revisión de Admin.
7. **Legado sin propietario:** visible solo para SuperAdmin/Admin hasta asignación; no fail-open.
8. **Mailing:** Gerencial configura operación; secretos globales quedan en Admin/SuperAdmin.

## 6. Migración inicial del pipeline

| Actual               | Destino propuesto        |
| -------------------- | ------------------------ |
| Prospección          | Nuevo                    |
| Calificación         | Levantamiento/Preventa   |
| Reunión/Demostración | Presentación             |
| Propuesta            | Cotización               |
| Negociación          | Evaluación               |
| Ganado               | Cierre                   |
| Perdido              | Caído                    |
| Postventa            | Etapa adicional opcional |

`ToDo` y `Contactado` se insertan como etapas nuevas. La correspondencia se validará contra datos reales antes de activarse.

## 7. UX objetivo

- `/pipeline`: vista canónica con selector Kanban/Tabla y filtros compartidos.
- `/negocios`: redirige a la vista Tabla; no mantiene un CRUD paralelo.
- Empresa: ficha 360° con oportunidad principal y acciones precargadas.
- Settings: Usuarios y jerarquía, Equipos, Permisos, Conexiones e Integraciones.
- Nueve columnas con scroll horizontal estable en escritorio y móvil.
- Reportes reutiliza la misma barra de alcance/propietario que Oportunidades.

## 8. Comandos de referencia

```bash
docker compose up -d --build
(cd apps/api && npm test)
(cd apps/web && npm test)
docker compose exec -T api npx tsx src/migrate.ts
docker compose exec -T api npx tsx src/seed.ts
```

Node 24, npm/pnpm según el paquete, Docker Compose. Los comandos nuevos de validación se documentarán en `PLAN.md` y CI.

## 9. Definition of Done global

- Los nueve requisitos del usuario tienen pruebas de aceptación.
- Cero accesos fuera de alcance en API, detalle, CSV, reportes, descargas y workers.
- Migración y rollback ensayados con copia real restaurada.
- Suites API/web, integración HTTP, E2E por los cinco roles y accesibilidad verdes.
- `RELEASE.md` y aprobación humana antes de producción.
