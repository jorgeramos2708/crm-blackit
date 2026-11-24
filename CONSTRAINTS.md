# CONSTRAINTS — CRM BlackIT

**Estado:** ACORDADAS con la aprobación del plan el 2026-11-23.

## 1. Reglas bloqueantes

1. No modificar `C:/Proyectos-IA/crm`; todo el desarrollo ocurre en `crm-blackit`.
2. No código productivo sin tarea en `tasks/backlog.md`, criterio de aceptación y prueba asociada.
3. Toda nueva autorización se valida en servidor; nunca se confía en rol/alcance/propietario enviado por el cliente.
4. Cero accesos cross-tenant y cross-branch fuera de la matriz de `SPEC.md`.
5. No usar nombres de etapa como identidad técnica; usar claves y outcomes estables.
6. No eliminar columnas/tablas/etapas ni ejecutar `docker compose down -v` durante la migración.
7. No commitear secretos, tokens, `.env` ni contraseñas reales.
8. Producción requiere aprobación humana explícita, backup y restauración ensayados.

## 2. Quality Gates medibles

| Área | Umbral obligatorio |
|---|---|
| Tests API/web | Suites relevantes y existentes verdes; cero tests HTTP omitidos silenciosamente |
| Autorización | 100% de ramas del resolvedor de alcance y 100% de la matriz rol × acción × alcance |
| Regresión | Cero regresiones en login, contactos, empresas, oportunidades, pipeline y reportes actuales |
| Seguridad | 0 vulnerabilidades críticas/altas introducidas por el cambio; hallazgos previos registrados en `RISKS.md` |
| Datos | 0 FK huérfanas; 0 etapas inválidas; conteos e importes reconciliados antes/después |
| Migración | Dos ejecuciones consecutivas sin cambios adicionales; reanudable y con advisory lock |
| API | p95 ≤ 300 ms en listados/detalle con dataset representativo de prueba; errores 5xx < 1% |
| Kanban | p95 de movimiento ≤ 500 ms; operación idempotente ante reintento |
| Accesibilidad | Cero nuevas violaciones axe; Kanban completo por teclado |
| Contratos | Goldens regenerados solo deliberadamente y con diff revisado |
| Evidencia | Logs, comandos, resultados y riesgos residuales registrados por fase |

## 3. Límites de arquitectura

- Una sola política de autorización compartida por REST, exports, reportes y workers.
- `managerId` con validación de ciclos y tenant; profundidad máxima operativa inicial: 20.
- Máximo una oportunidad principal abierta por empresa/pipeline.
- Archivos de cotización: tipos permitidos PDF/imagen y máximo 25 MB por archivo, igual que el límite actual.
- CSV: defensa contra formula injection y exactamente el mismo alcance que la UI.
- Cachés de permisos invalidadas al cambiar rol, jefe, tenant o estado del usuario.

## 4. Migración y despliegue

- Patrón obligatorio: expand → backfill → validate → contract.
- Backfill por lotes reanudables, con registro de conflictos; nunca inferir relaciones ambiguas.
- Esquema nuevo compatible al menos con la versión inmediatamente anterior durante el despliegue.
- Feature flag inicialmente desactivado para la nueva autorización y el nuevo tablero.
- Rollback de aplicación/feature flag objetivo: menos de 5 minutos.
- Backup de PostgreSQL y MinIO antes del corte; restore probado en entorno aislado.
- Workers detenidos/drenados durante el delta final; reanudación solo tras validar invariantes.

## 5. Estilo y mantenibilidad

- TypeScript estricto en API; Vue 3 + Vite en web.
- Reutilizar componentes y servicios existentes antes de crear abstracciones paralelas.
- Commits atómicos por tarea, con tests y sin cambios visuales accidentales.
- Respetar `AGENTS.md`, contratos golden y blindajes de tablas.
- Toda nueva deuda conocida se registra en `DEBT.md`; riesgos residuales en `RISKS.md`.

## 6. Criterios de bloqueo

No se avanza de fase si existe: acceso fuera de alcance, suite roja, migración no idempotente, invariante de datos roto, vulnerabilidad crítica/alta nueva, prueba omitida sin justificación o evidencia insuficiente.
