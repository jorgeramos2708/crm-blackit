import { redis } from "./redis.js";
import { pool } from "../db/index.js";
import {
  isAuthScopeV2Enabled,
  resolveVisibilityScope,
  type AuthenticatedScopeActor,
  type VisibilityScope,
} from "./scope.js";
import { isAdminRole } from "./roles.js";

export type OperationalResourceKind =
  | "automatizacion"
  | "email-template"
  | "email-campaign"
  | "contact-list"
  | "email-sequence"
  | "email-enrollment";

export type OperationalAction =
  "read" | "write" | "delete" | "send" | "execute";

export interface OperationalOwnership {
  actorId: string;
  tenantId: string;
  createdAt: string;
}

export interface OperationalExecutionContext {
  actor: AuthenticatedScopeActor;
  scope: VisibilityScope;
}

export function operationalOwnershipKey(
  kind: OperationalResourceKind,
  id: string,
) {
  return `auth-scope:resource:${kind}:${id}`;
}

export function canUseOperationalChannel(
  actor: AuthenticatedScopeActor,
  action: OperationalAction,
): boolean {
  if (!actor.id || !actor.tenantId) return false;
  if (isAdminRole(actor.role)) return true;
  // Mailing/automatizaciones son operativos para Gerencial, nunca borrado ni
  // configuración global. Ventas/Admon no pueden ampliarse con overrides rwx.
  return actor.role === "gerencial" && action !== "delete";
}

export async function resolveExecutionActor(
  actorId: unknown,
  expectedTenantId?: unknown,
): Promise<AuthenticatedScopeActor | null> {
  if (typeof actorId !== "string" || !actorId) return null;
  const result = await pool.query<{
    id: string;
    role: string;
    tenant_id: string | null;
    activo: boolean;
  }>(
    "SELECT id, role, tenant_id, activo FROM public.users WHERE id = $1 LIMIT 1",
    [actorId],
  );
  const row = result.rows[0];
  if (!row?.activo || !row.tenant_id) return null;
  if (expectedTenantId !== undefined && row.tenant_id !== expectedTenantId)
    return null;
  return { id: row.id, role: row.role, tenantId: row.tenant_id };
}

export async function resolveOperationalExecution(
  actorId: unknown,
  expectedTenantId: unknown,
  action: OperationalAction = "execute",
): Promise<OperationalExecutionContext | null> {
  if (!isAuthScopeV2Enabled()) return null;
  const actor = await resolveExecutionActor(actorId, expectedTenantId);
  if (!actor || !canUseOperationalChannel(actor, action)) return null;
  return { actor, scope: await resolveVisibilityScope(pool, actor) };
}

export async function registerOperationalResource(
  kind: OperationalResourceKind,
  id: string,
  actor: AuthenticatedScopeActor,
): Promise<void> {
  if (!isAuthScopeV2Enabled()) return;
  if (!id || !actor.id || !actor.tenantId) {
    throw new Error("No se puede registrar un recurso sin actor/tenant");
  }
  const ownership: OperationalOwnership = {
    actorId: actor.id,
    tenantId: actor.tenantId,
    createdAt: new Date().toISOString(),
  };
  await redis.set(operationalOwnershipKey(kind, id), JSON.stringify(ownership));
}

export async function removeOperationalResource(
  kind: OperationalResourceKind,
  id: string,
): Promise<void> {
  await redis.del(operationalOwnershipKey(kind, id));
}

export async function getOperationalOwnership(
  kind: OperationalResourceKind,
  id: string,
): Promise<OperationalOwnership | null> {
  try {
    const raw = await redis.get(operationalOwnershipKey(kind, id));
    if (!raw) return null;
    const value = JSON.parse(raw);
    if (
      typeof value?.actorId !== "string" ||
      typeof value?.tenantId !== "string" ||
      !value.actorId ||
      !value.tenantId
    ) {
      return null;
    }
    return value as OperationalOwnership;
  } catch {
    return null;
  }
}

export async function filterOperationalResources<T extends { id: string }>(
  rows: T[],
  kind: OperationalResourceKind,
  actor: AuthenticatedScopeActor,
): Promise<T[]> {
  if (!isAuthScopeV2Enabled()) return rows;
  if (!canUseOperationalChannel(actor, "read")) return [];
  const scope = await resolveVisibilityScope(pool, actor);
  const visible: T[] = [];
  for (const row of rows) {
    const ownership = await getOperationalOwnership(kind, row.id);
    // No hay backfill fiable para objetos globales históricos: fail closed.
    if (!ownership || ownership.tenantId !== actor.tenantId) continue;
    if (scope.ownerIds && !scope.ownerIds.includes(ownership.actorId)) continue;
    visible.push(row);
  }
  return visible;
}

export async function findOperationalResource<T extends { id: string }>(
  rows: T[],
  kind: OperationalResourceKind,
  actor: AuthenticatedScopeActor,
): Promise<T | null> {
  return (await filterOperationalResources(rows, kind, actor))[0] || null;
}

export async function filterMailingContacts<
  T extends { tenantId: string; propietarioId?: string | null },
>(actor: AuthenticatedScopeActor, contacts: T[]): Promise<T[]> {
  if (!canUseOperationalChannel(actor, "read")) return [];
  const scope = await resolveVisibilityScope(pool, actor);
  return contacts.filter((contact) => {
    if (contact.tenantId !== actor.tenantId) return false;
    if (scope.ownerIds) {
      return (
        contact.propietarioId != null &&
        scope.ownerIds.includes(contact.propietarioId)
      );
    }
    return contact.propietarioId != null || scope.includeUnassigned;
  });
}
