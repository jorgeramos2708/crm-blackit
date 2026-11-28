import { and, inArray, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { getDescendantIds, type Queryable } from "./hierarchy.js";
import { isAdminRole } from "./roles.js";

export interface AuthenticatedScopeActor {
  id: string;
  role: string;
  tenantId: string;
}

export interface VisibilityScope {
  tenantId: string;
  ownerIds: string[] | null;
  includeUnassigned: boolean;
}

export function isAuthScopeV2Enabled(
  value: string | undefined = process.env.AUTH_SCOPE_V2,
): boolean {
  const normalized = value?.trim().toLowerCase();
  return normalized === "true" || normalized === "1";
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function resolveBaseVisibilityScope(
  client: Queryable,
  actor: AuthenticatedScopeActor,
  requestedScope?: unknown,
): Promise<VisibilityScope> {
  if (!actor.tenantId) {
    return {
      tenantId: actor.tenantId,
      ownerIds: [],
      includeUnassigned: false,
    };
  }

  const fullVisibility = isAdminRole(actor.role) || actor.role === "admon";
  const knownRole =
    fullVisibility || ["gerencial", "ventas"].includes(actor.role);
  if (requestedScope === "mio" && knownRole) {
    return {
      tenantId: actor.tenantId,
      ownerIds: [actor.id],
      includeUnassigned: false,
    };
  }

  if (fullVisibility && requestedScope !== "equipo") {
    return {
      tenantId: actor.tenantId,
      ownerIds: null,
      includeUnassigned: isAdminRole(actor.role),
    };
  }
  if (actor.role === "ventas") {
    return {
      tenantId: actor.tenantId,
      ownerIds: [actor.id],
      includeUnassigned: false,
    };
  }
  const useHierarchy =
    actor.role === "gerencial" ||
    (fullVisibility && requestedScope === "equipo");
  if (!useHierarchy) {
    return {
      tenantId: actor.tenantId,
      ownerIds: [],
      includeUnassigned: false,
    };
  }

  const descendants = await getDescendantIds(client, actor.id, actor.tenantId);
  return {
    tenantId: actor.tenantId,
    ownerIds: [actor.id, ...descendants],
    includeUnassigned: false,
  };
}

export type ScopeAction =
  "create" | "update" | "delete" | "bulk" | "assign" | "read_unassigned";

export function canPerformScopeAction(
  actor: AuthenticatedScopeActor,
  action: ScopeAction,
): boolean {
  if (!actor.tenantId) return false;
  if (isAdminRole(actor.role)) return true;
  if (actor.role === "gerencial") {
    return ["create", "update", "bulk", "assign"].includes(action);
  }
  if (actor.role === "ventas") {
    return action === "create" || action === "update";
  }
  return false;
}

export interface VisibilityScopeRequest {
  alcance?: unknown;
  propietarioId?: unknown;
}

export async function resolveVisibilityScope(
  client: Queryable,
  actor: AuthenticatedScopeActor,
  requestedScope?: unknown,
): Promise<VisibilityScope> {
  const request =
    requestedScope !== null &&
    typeof requestedScope === "object" &&
    !Array.isArray(requestedScope)
      ? (requestedScope as VisibilityScopeRequest)
      : null;
  if (!request)
    return resolveBaseVisibilityScope(client, actor, requestedScope);

  const hasOwner =
    request.propietarioId !== undefined &&
    request.propietarioId !== null &&
    request.propietarioId !== "";
  const scopeName = request.alcance;
  // "Individual" con un propietario explícito permite elegir un descendiente;
  // el alcance base del rol sigue limitando la intersección.
  const baseRequest = scopeName === "mio" && hasOwner ? undefined : scopeName;
  const scope = await resolveBaseVisibilityScope(client, actor, baseRequest);
  if (!hasOwner) return scope;
  if (
    typeof request.propietarioId !== "string" ||
    !UUID_RE.test(request.propietarioId)
  ) {
    return { ...scope, ownerIds: [], includeUnassigned: false };
  }
  const ownerIds =
    scope.ownerIds === null
      ? [request.propietarioId]
      : scope.ownerIds.filter((id) => id === request.propietarioId);
  return { ...scope, ownerIds, includeUnassigned: false };
}

export async function canAssignOwner(
  client: Queryable,
  actor: AuthenticatedScopeActor,
  ownerId: unknown,
): Promise<boolean> {
  if (
    typeof ownerId !== "string" ||
    !UUID_RE.test(ownerId) ||
    !canPerformScopeAction(actor, "assign")
  ) {
    return false;
  }
  const result = await client.query<{
    tenant_id: string | null;
    activo: boolean;
  }>("SELECT tenant_id, activo FROM public.users WHERE id = $1", [ownerId]);
  const owner = result.rows[0];
  if (!owner || !owner.activo || owner.tenant_id !== actor.tenantId) {
    return false;
  }
  if (isAdminRole(actor.role)) return true;
  const scope = await resolveVisibilityScope(client, actor);
  return scope.ownerIds!.includes(ownerId);
}

export async function resolveCreateOwner(
  client: Queryable,
  actor: AuthenticatedScopeActor,
  requestedOwnerId?: unknown,
): Promise<string | null> {
  if (!canPerformScopeAction(actor, "create")) return null;
  if (actor.role === "ventas") return actor.id;
  const ownerId = requestedOwnerId === undefined ? actor.id : requestedOwnerId;
  return (await canAssignOwner(client, actor, ownerId))
    ? (ownerId as string)
    : null;
}

export function buildOwnerVisibilityCondition(
  ownerColumn: SQLWrapper,
  scope: VisibilityScope,
): SQL {
  const ownerInTenant = sql`EXISTS (
    SELECT 1 FROM public.users AS scope_owner
    WHERE scope_owner.id = ${ownerColumn}
      AND scope_owner.tenant_id = ${scope.tenantId}
  )`;

  if (scope.ownerIds) {
    if (scope.ownerIds.length === 0) return sql`false`;
    return and(inArray(ownerColumn, scope.ownerIds), ownerInTenant)!;
  }

  const assignedInTenant = and(sql`${ownerColumn} IS NOT NULL`, ownerInTenant)!;
  if (scope.includeUnassigned) {
    return or(assignedInTenant, sql`${ownerColumn} IS NULL`)!;
  }
  return assignedInTenant;
}

export function buildTenantVisibilityCondition(
  tenantColumn: SQLWrapper,
  actor: AuthenticatedScopeActor,
): SQL {
  if (!actor.tenantId) return sql`false`;
  const sameTenant = sql`${tenantColumn} = ${actor.tenantId}`;
  if (canPerformScopeAction(actor, "read_unassigned")) {
    return or(sameTenant, sql`${tenantColumn} IS NULL`)!;
  }
  return sameTenant;
}

export function buildOpportunityVisibilityCondition(
  opportunityIdColumn: SQLWrapper,
  scope: VisibilityScope,
): SQL {
  return sql`EXISTS (
    SELECT 1 FROM public.oportunidades AS scope_opportunity
    WHERE scope_opportunity.id = ${opportunityIdColumn}
      AND ${buildOwnerVisibilityCondition(sql`scope_opportunity.propietario_id`, scope)}
  )`;
}

export function buildPresupuestoVisibilityCondition(
  opportunityIdColumn: SQLWrapper,
  scope: VisibilityScope,
  includeLegacy: boolean,
): SQL {
  const linked = buildOpportunityVisibilityCondition(
    opportunityIdColumn,
    scope,
  );
  if (includeLegacy) {
    return or(linked, sql`${opportunityIdColumn} IS NULL`)!;
  }
  return linked;
}

export function buildEntityVisibilityCondition(
  entityTypeColumn: SQLWrapper,
  entityIdColumn: SQLWrapper,
  actor: AuthenticatedScopeActor,
  scope: VisibilityScope,
): SQL {
  const branches: SQL[] = [
    and(
      sql`${entityTypeColumn} = 'oportunidad'`,
      buildOpportunityVisibilityCondition(entityIdColumn, scope),
    )!,
    and(
      sql`${entityTypeColumn} = 'tarea'`,
      sql`EXISTS (
        SELECT 1 FROM public.tareas AS scope_task
        WHERE scope_task.id = ${entityIdColumn}
          AND ${buildOwnerVisibilityCondition(sql`scope_task.asignado_id`, scope)}
      )`,
    )!,
    and(
      sql`${entityTypeColumn} = 'presupuesto'`,
      sql`EXISTS (
        SELECT 1 FROM public.presupuestos AS scope_budget
        WHERE scope_budget.id = ${entityIdColumn}
          AND ${buildPresupuestoVisibilityCondition(
            sql`scope_budget.oportunidad_id`,
            scope,
            canPerformScopeAction(actor, "read_unassigned"),
          )}
      )`,
    )!,
    and(
      sql`${entityTypeColumn} = 'contacto'`,
      sql`EXISTS (
        SELECT 1 FROM public.contactos AS scope_contact
        WHERE scope_contact.id = ${entityIdColumn}
          AND ${buildTenantVisibilityCondition(sql`scope_contact.tenant_id`, actor)}
          AND ${buildOwnerVisibilityCondition(sql`scope_contact.propietario_id`, scope)}
      )`,
    )!,
    and(
      sql`${entityTypeColumn} = 'empresa'`,
      sql`EXISTS (
        SELECT 1 FROM public.companies AS scope_company
        WHERE scope_company.id = ${entityIdColumn}
          AND ${buildTenantVisibilityCondition(sql`scope_company.tenant_id`, actor)}
          AND ${buildOwnerVisibilityCondition(sql`scope_company.propietario_id`, scope)}
      )`,
    )!,
    and(
      sql`${entityTypeColumn} = 'nota'`,
      sql`${entityIdColumn} = ${actor.id}::uuid`,
    )!,
  ];
  if (canPerformScopeAction(actor, "read_unassigned")) {
    branches.push(
      and(
        sql`${entityTypeColumn} = 'nota'`,
        sql`EXISTS (
          SELECT 1 FROM public.users AS scope_note_author
          WHERE scope_note_author.id = ${entityIdColumn}
            AND scope_note_author.tenant_id = ${scope.tenantId}
        )`,
      )!,
    );
  }
  return or(...branches)!;
}
