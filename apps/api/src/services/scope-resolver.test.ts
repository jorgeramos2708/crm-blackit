import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { pool } from "../test/setup.js";
import {
  canAssignOwner,
  resolveCreateOwner,
  resolveVisibilityScope,
} from "./scope.js";

const tag = `t005-${randomUUID().slice(0, 8)}`;

async function createTenant(label: string): Promise<string> {
  const id = randomUUID();
  await pool.query(
    "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, 'T005', $2)",
    [id, `${tag}-${label}-${id.slice(0, 8)}`],
  );
  return id;
}

async function createUser(
  tenantId: string,
  role: string,
  label: string,
  managerId: string | null = null,
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO users(id, email, password_hash, name, role, tenant_id, manager_id)
     VALUES ($1, $2, 'not-used', $3, $4, $5, $6)`,
    [id, `${tag}-${label}@test.local`, label, role, tenantId, managerId],
  );
  return id;
}

afterEach(async () => {
  await pool.query("UPDATE users SET manager_id = NULL WHERE email LIKE $1", [
    `${tag}-%@test.local`,
  ]);
  await pool.query("DELETE FROM users WHERE email LIKE $1", [
    `${tag}-%@test.local`,
  ]);
  await pool.query("DELETE FROM tenants WHERE subdominio LIKE $1", [
    `${tag}-%`,
  ]);
});

describe("resolvedor central de visibilidad", () => {
  it("Gerencial deriva recursivamente solo su rama y su tenant", async () => {
    const tenantId = await createTenant("a");
    const otherTenantId = await createTenant("b");
    const manager = await createUser(tenantId, "gerencial", "manager");
    const sales = await createUser(tenantId, "ventas", "sales", manager);
    const descendant = await createUser(tenantId, "ventas", "deep", sales);
    const otherManager = await createUser(tenantId, "gerencial", "other");
    const otherSales = await createUser(
      tenantId,
      "ventas",
      "other-sales",
      otherManager,
    );
    const crossTenant = await createUser(
      otherTenantId,
      "ventas",
      "cross",
      manager,
    );

    const scope = await resolveVisibilityScope(
      pool,
      { id: manager, role: "gerencial", tenantId },
      "equipo",
    );

    expect(scope.tenantId).toBe(tenantId);
    expect(scope.ownerIds).not.toBeNull();
    expect([...scope.ownerIds!].sort()).toEqual(
      [manager, sales, descendant].sort(),
    );
    expect(scope.ownerIds).not.toContain(otherSales);
    expect(scope.ownerIds).not.toContain(crossTenant);
    expect(scope.includeUnassigned).toBe(false);
  });

  it("Ventas no puede ampliar a otra rama ni con alcance=equipo", async () => {
    const tenantId = await createTenant("ventas");
    const manager = await createUser(tenantId, "gerencial", "manager-sales");
    const sales = await createUser(tenantId, "ventas", "only-me", manager);
    const peer = await createUser(tenantId, "ventas", "peer", manager);

    const scope = await resolveVisibilityScope(
      pool,
      { id: sales, role: "ventas", tenantId },
      "equipo",
    );

    expect(scope.ownerIds).toEqual([sales]);
    expect(scope.ownerIds).not.toContain(manager);
    expect(scope.ownerIds).not.toContain(peer);
    expect(scope.includeUnassigned).toBe(false);
  });

  it("Admin y Admon ven propietarios del tenant, pero solo Admin ve legado sin owner", async () => {
    const tenantId = await createTenant("full");
    for (const [role, includeUnassigned] of [
      ["superadmin", true],
      ["admin", true],
      ["admon", false],
    ] as const) {
      const actor = await createUser(tenantId, role, role);
      const scope = await resolveVisibilityScope(pool, {
        id: actor,
        role,
        tenantId,
      });
      expect(scope.ownerIds).toBeNull();
      expect(scope.includeUnassigned).toBe(includeUnassigned);
    }
  });

  it("alcance=mio reduce aunque el rol tenga visibilidad total", async () => {
    const tenantId = await createTenant("mio");
    const admin = await createUser(tenantId, "admin", "admin-mio");
    await createUser(tenantId, "ventas", "desc-mio", admin);

    const scope = await resolveVisibilityScope(
      pool,
      { id: admin, role: "admin", tenantId },
      "mio",
    );

    expect(scope.ownerIds).toEqual([admin]);
    expect(scope.includeUnassigned).toBe(false);
  });

  it("alcance=mio reduce a Gerencial a su id sin descendientes", async () => {
    const tenantId = await createTenant("manager-mio");
    const manager = await createUser(tenantId, "gerencial", "manager-only");
    await createUser(tenantId, "ventas", "child-only", manager);

    const scope = await resolveVisibilityScope(
      pool,
      { id: manager, role: "gerencial", tenantId },
      "mio",
    );

    expect(scope.ownerIds).toEqual([manager]);
    expect(scope.includeUnassigned).toBe(false);
  });

  it("intersecta propietario y alcance sin permitir ampliación por filtros", async () => {
    const tenantId = await createTenant("owner-filter");
    const manager = await createUser(tenantId, "gerencial", "filter-manager");
    const sales = await createUser(tenantId, "ventas", "filter-sales", manager);
    const other = await createUser(tenantId, "ventas", "filter-other");
    const admon = await createUser(tenantId, "admon", "filter-admon");

    const individualDescendant = await resolveVisibilityScope(
      pool,
      { id: manager, role: "gerencial", tenantId },
      { alcance: "mio", propietarioId: sales },
    );
    expect(individualDescendant.ownerIds).toEqual([sales]);
    expect(individualDescendant.includeUnassigned).toBe(false);

    for (const [actor, ownerId] of [
      [{ id: manager, role: "gerencial", tenantId }, other],
      [{ id: sales, role: "ventas", tenantId }, manager],
    ] as const) {
      const denied = await resolveVisibilityScope(pool, actor, {
        alcance: "grupo",
        propietarioId: ownerId,
      });
      expect(denied.ownerIds).toEqual([]);
      expect(denied.includeUnassigned).toBe(false);
    }

    const admonOwner = await resolveVisibilityScope(
      pool,
      { id: admon, role: "admon", tenantId },
      { alcance: "grupo", propietarioId: other },
    );
    expect(admonOwner.ownerIds).toEqual([other]);
    expect(admonOwner.includeUnassigned).toBe(false);

    const malformed = await resolveVisibilityScope(
      pool,
      { id: admon, role: "admon", tenantId },
      { alcance: "grupo", propietarioId: "not-a-uuid" },
    );
    expect(malformed.ownerIds).toEqual([]);
  });

  it("alcance=equipo reduce Admin a su subárbol y excluye unassigned", async () => {
    const tenantId = await createTenant("admin-team");
    const admin = await createUser(tenantId, "admin", "admin-team");
    const child = await createUser(tenantId, "ventas", "admin-child", admin);
    const other = await createUser(tenantId, "ventas", "admin-other");

    const scope = await resolveVisibilityScope(
      pool,
      { id: admin, role: "admin", tenantId },
      "equipo",
    );

    expect([...scope.ownerIds!].sort()).toEqual([admin, child].sort());
    expect(scope.ownerIds).not.toContain(other);
    expect(scope.includeUnassigned).toBe(false);
  });

  it("falla cerrado con rol desconocido o tenant ausente", async () => {
    const tenantId = await createTenant("closed");
    const actor = await createUser(tenantId, "ventas", "unknown");

    const unknownRole = await resolveVisibilityScope(
      pool,
      {
        id: actor,
        role: "unknown",
        tenantId,
      },
      "equipo",
    );
    const missingTenant = await resolveVisibilityScope(pool, {
      id: actor,
      role: "admin",
      tenantId: "",
    });

    for (const scope of [unknownRole, missingTenant]) {
      expect(scope.ownerIds).toEqual([]);
      expect(scope.includeUnassigned).toBe(false);
    }
  });

  it("asignación exige owner activo, existente, en tenant y capacidad de asignar", async () => {
    const tenantId = await createTenant("assignment");
    const manager = await createUser(tenantId, "gerencial", "assign-manager");
    const sales = await createUser(tenantId, "ventas", "assign-sales", manager);
    const inactive = await createUser(tenantId, "ventas", "inactive", manager);
    await pool.query("UPDATE users SET activo = false WHERE id = $1", [
      inactive,
    ]);
    const actor = { id: manager, role: "gerencial", tenantId };

    expect(await canAssignOwner(pool, actor, sales)).toBe(true);
    expect(await canAssignOwner(pool, actor, inactive)).toBe(false);
    expect(await canAssignOwner(pool, actor, randomUUID())).toBe(false);
    expect(await canAssignOwner(pool, actor, "not-a-uuid")).toBe(false);
    expect(
      await canAssignOwner(
        pool,
        { id: sales, role: "ventas", tenantId },
        sales,
      ),
    ).toBe(false);

    expect(await resolveCreateOwner(pool, actor)).toBe(manager);
    expect(
      await resolveCreateOwner(
        pool,
        { id: sales, role: "ventas", tenantId },
        manager,
      ),
    ).toBe(sales);
    expect(
      await resolveCreateOwner(pool, {
        id: manager,
        role: "admon",
        tenantId,
      }),
    ).toBeNull();
  });
});
