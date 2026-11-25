import type { PoolClient } from "pg";

export const MAX_HIERARCHY_DEPTH = 20;
export type Queryable = Pick<PoolClient, "query">;

export class HierarchyError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "HierarchyError";
  }
}

interface ManagerAssignment {
  userId?: string;
  tenantId: string;
  managerId: string | null;
}

export async function validateManagerAssignment(
  client: Queryable,
  assignment: ManagerAssignment,
): Promise<void> {
  const { userId, tenantId, managerId } = assignment;
  // El llamador ejecuta la validación y el UPDATE en la misma transacción.
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [tenantId]);
  if (!managerId) return;
  if (managerId === userId) {
    throw new HierarchyError(
      "MANAGER_SELF",
      "Un usuario no puede ser su propio jefe",
    );
  }

  const manager = await client.query(
    `SELECT id, tenant_id, activo FROM public.users
     WHERE id = $1 FOR UPDATE`,
    [managerId],
  );
  if (manager.rowCount !== 1) {
    throw new HierarchyError("MANAGER_NOT_FOUND", "El jefe no existe");
  }
  if (manager.rows[0].tenant_id !== tenantId) {
    throw new HierarchyError(
      "MANAGER_TENANT_MISMATCH",
      "El jefe pertenece a otro tenant",
    );
  }
  if (!manager.rows[0].activo) {
    throw new HierarchyError("MANAGER_INACTIVE", "El jefe está inactivo");
  }

  const ancestry = await client.query(
    `WITH RECURSIVE ancestry AS (
       SELECT u.id, u.manager_id, u.tenant_id, 1 AS depth,
         ARRAY[u.id] AS path, false AS cycle
       FROM public.users AS u WHERE u.id = $1
       UNION ALL
       SELECT parent.id, parent.manager_id, parent.tenant_id,
         ancestry.depth + 1, ancestry.path || parent.id,
         parent.id = ANY(ancestry.path) AS cycle
       FROM public.users AS parent
       JOIN ancestry ON parent.id = ancestry.manager_id
       WHERE NOT ancestry.cycle AND ancestry.depth <= $2
     )
     SELECT id, tenant_id, depth, cycle FROM ancestry`,
    [managerId, MAX_HIERARCHY_DEPTH],
  );
  for (const row of ancestry.rows) {
    if (row.cycle || row.id === userId) {
      throw new HierarchyError(
        "MANAGER_CYCLE",
        "La asignación crea un ciclo en la jerarquía",
      );
    }
    if (row.tenant_id !== tenantId) {
      throw new HierarchyError(
        "MANAGER_TENANT_MISMATCH",
        "La jerarquía cruza tenants",
      );
    }
    if (row.depth > MAX_HIERARCHY_DEPTH) {
      throw new HierarchyError(
        "MANAGER_DEPTH",
        `La profundidad máxima es ${MAX_HIERARCHY_DEPTH}`,
      );
    }
  }
}

export async function assertNoSubordinates(
  client: Queryable,
  userId: string,
): Promise<void> {
  const subordinates = await client.query(
    "SELECT id FROM public.users WHERE manager_id = $1 LIMIT 1",
    [userId],
  );
  if (subordinates.rowCount) {
    throw new HierarchyError(
      "SUBORDINATES_REASSIGN_REQUIRED",
      "Reasigna los subordinados antes de mover, desactivar o eliminar al jefe",
    );
  }
}

interface SubordinateReassignment {
  userId: string;
  tenantId: string;
  managerId?: string | null;
}

export async function reassignDirectSubordinates(
  client: Queryable,
  reassignment: SubordinateReassignment,
): Promise<void> {
  const { userId, tenantId, managerId } = reassignment;
  const subordinates = await client.query(
    "SELECT id, tenant_id FROM public.users WHERE manager_id = $1 FOR UPDATE",
    [userId],
  );
  if (!subordinates.rowCount) return;
  if (
    subordinates.rows.some(
      (subordinate: { tenant_id: string | null }) =>
        subordinate.tenant_id !== tenantId,
    )
  ) {
    throw new HierarchyError(
      "MANAGER_TENANT_MISMATCH",
      "La jerarquía existente cruza tenants y requiere corrección previa",
    );
  }
  if (!managerId) {
    throw new HierarchyError(
      "SUBORDINATES_REASSIGN_REQUIRED",
      "Reasigna los subordinados antes de mover, desactivar o eliminar al jefe",
    );
  }

  // La validación del nuevo ancestro cubre tenant, estado, autojefatura,
  // profundidad y ciclos antes de tocar cualquier subordinado.
  await validateManagerAssignment(client, { userId, tenantId, managerId });
  await client.query(
    `UPDATE public.users
     SET manager_id = $1, updated_at = NOW()
     WHERE manager_id = $2 AND tenant_id = $3`,
    [managerId, userId, tenantId],
  );
}

interface SuperadminMutation {
  userId: string;
  nextRole?: string;
  nextActive?: boolean;
  deleting?: boolean;
}

export async function assertActiveSuperadminRemains(
  client: Queryable,
  mutation: SuperadminMutation,
): Promise<void> {
  const removesActiveSuperadmin =
    mutation.deleting ||
    mutation.nextActive === false ||
    (mutation.nextRole !== undefined && mutation.nextRole !== "superadmin");
  if (!removesActiveSuperadmin) return;

  await client.query("SELECT pg_advisory_xact_lock(1937077378)");
  const target = await client.query(
    "SELECT role, activo FROM public.users WHERE id = $1 FOR UPDATE",
    [mutation.userId],
  );
  if (
    target.rowCount !== 1 ||
    target.rows[0].role !== "superadmin" ||
    !target.rows[0].activo
  ) {
    return;
  }
  const active = await client.query(
    `SELECT count(*)::int AS count FROM public.users
     WHERE role = 'superadmin' AND activo = true`,
  );
  if (active.rows[0].count <= 1) {
    throw new HierarchyError(
      "LAST_ACTIVE_SUPERADMIN",
      "No se puede degradar, desactivar o eliminar al último superadmin activo",
    );
  }
}

export async function getDescendantIds(
  client: Queryable,
  managerId: string,
  tenantId: string,
): Promise<string[]> {
  const result = await client.query<{ id: string }>(
    `WITH RECURSIVE descendants AS (
       SELECT u.id, u.manager_id, u.tenant_id, 0 AS depth, ARRAY[u.id] AS path
       FROM public.users AS u
       WHERE u.id = $1 AND u.tenant_id = $2
       UNION ALL
       SELECT child.id, child.manager_id, child.tenant_id,
         descendants.depth + 1, descendants.path || child.id
       FROM public.users AS child
       JOIN descendants ON child.manager_id = descendants.id
       WHERE child.tenant_id = $2
         AND NOT child.id = ANY(descendants.path)
         AND descendants.depth < $3
     )
     SELECT id FROM descendants WHERE depth > 0`,
    [managerId, tenantId, MAX_HIERARCHY_DEPTH],
  );
  return result.rows.map((row) => row.id);
}
