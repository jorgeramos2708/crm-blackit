import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import {
  afterAll,
  beforeAll,
  beforeEach,
  afterEach,
  describe,
  expect,
  it,
} from "vitest";
import { pool } from "../test/setup.js";
import {
  assertActiveSuperadminRemains,
  assertNoSubordinates,
  getDescendantIds,
  validateManagerAssignment,
} from "./hierarchy.js";

let client: PoolClient;

beforeAll(async () => {
  client = await pool.connect();
});

beforeEach(async () => {
  await client.query("BEGIN");
});

afterEach(async () => {
  await client.query("ROLLBACK");
});

afterAll(async () => {
  client.release();
});

async function createTenant(): Promise<string> {
  const id = randomUUID();
  await client.query(
    "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, 'Tenant', $2)",
    [id, `t-${id}`],
  );
  return id;
}

async function createUser(
  tenantId: string,
  role = "ventas",
  managerId: string | null = null,
  activo = true,
): Promise<string> {
  const id = randomUUID();
  await client.query(
    `INSERT INTO users(id, email, password_hash, name, role, tenant_id, manager_id, activo)
     VALUES ($1, $2, 'test-hash', 'Test', $3, $4, $5, $6)`,
    [id, `${id}@crm.local`, role, tenantId, managerId, activo],
  );
  return id;
}

describe("resolvedor recursivo de descendientes", () => {
  it("resuelve dos ramas completas sin incluir raíz, ajenos ni otro tenant", async () => {
    const tenantId = await createTenant();
    const otherTenantId = await createTenant();
    const root = await createUser(tenantId, "gerencial");
    const branchA = await createUser(tenantId, "gerencial", root);
    const salesA = await createUser(tenantId, "ventas", branchA);
    const deepA = await createUser(tenantId, "ventas", salesA);
    const branchB = await createUser(tenantId, "gerencial", root);
    const salesB = await createUser(tenantId, "ventas", branchB);
    const unrelated = await createUser(tenantId);
    const crossTenant = await createUser(otherTenantId, "ventas", root);

    const descendants = await getDescendantIds(client, root, tenantId);

    expect(new Set(descendants)).toEqual(
      new Set([branchA, salesA, deepA, branchB, salesB]),
    );
    expect(descendants).not.toContain(root);
    expect(descendants).not.toContain(unrelated);
    expect(descendants).not.toContain(crossTenant);
  });
});

describe("validación de managerId", () => {
  it("acepta sin jefe y una asignación válida en el mismo tenant", async () => {
    const tenantId = await createTenant();
    const manager = await createUser(tenantId, "gerencial");
    const user = await createUser(tenantId);

    await expect(
      validateManagerAssignment(client, {
        userId: user,
        tenantId,
        managerId: null,
      }),
    ).resolves.toBeUndefined();
    await expect(
      validateManagerAssignment(client, {
        userId: user,
        tenantId,
        managerId: manager,
      }),
    ).resolves.toBeUndefined();
  });

  it("rechaza autojefatura", async () => {
    const tenantId = await createTenant();
    const user = await createUser(tenantId);
    await expect(
      validateManagerAssignment(client, {
        userId: user,
        tenantId,
        managerId: user,
      }),
    ).rejects.toMatchObject({ code: "MANAGER_SELF" });
  });

  it("rechaza un jefe inexistente", async () => {
    const tenantId = await createTenant();
    await expect(
      validateManagerAssignment(client, {
        tenantId,
        managerId: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: "MANAGER_NOT_FOUND" });
  });

  it("rechaza un jefe inactivo", async () => {
    const tenantId = await createTenant();
    const manager = await createUser(tenantId, "gerencial", null, false);
    await expect(
      validateManagerAssignment(client, { tenantId, managerId: manager }),
    ).rejects.toMatchObject({ code: "MANAGER_INACTIVE" });
  });

  it("rechaza un jefe de otro tenant", async () => {
    const tenantId = await createTenant();
    const otherTenantId = await createTenant();
    const manager = await createUser(otherTenantId, "gerencial");
    await expect(
      validateManagerAssignment(client, { tenantId, managerId: manager }),
    ).rejects.toMatchObject({ code: "MANAGER_TENANT_MISMATCH" });
  });

  it("rechaza un ciclo al mover la raíz bajo su descendiente", async () => {
    const tenantId = await createTenant();
    const root = await createUser(tenantId, "gerencial");
    const child = await createUser(tenantId, "ventas", root);
    await expect(
      validateManagerAssignment(client, {
        userId: root,
        tenantId,
        managerId: child,
      }),
    ).rejects.toMatchObject({ code: "MANAGER_CYCLE" });
  });

  it("permite 20 aristas y rechaza la profundidad 21", async () => {
    const tenantId = await createTenant();
    let parent = await createUser(tenantId, "gerencial");
    for (let depth = 1; depth < 20; depth += 1) {
      parent = await createUser(tenantId, "ventas", parent);
    }

    await expect(
      validateManagerAssignment(client, { tenantId, managerId: parent }),
    ).resolves.toBeUndefined();
    const depth20 = await createUser(tenantId, "ventas", parent);
    await expect(
      validateManagerAssignment(client, { tenantId, managerId: depth20 }),
    ).rejects.toMatchObject({ code: "MANAGER_DEPTH" });
  });

  it("exige reasignar subordinados antes de mover o desactivar", async () => {
    const tenantId = await createTenant();
    const root = await createUser(tenantId, "gerencial");
    const otherManager = await createUser(tenantId, "gerencial");
    const child = await createUser(tenantId, "ventas", root);

    await expect(assertNoSubordinates(client, root)).rejects.toMatchObject({
      code: "SUBORDINATES_REASSIGN_REQUIRED",
    });
    await client.query("UPDATE users SET manager_id = $1 WHERE id = $2", [
      otherManager,
      child,
    ]);
    await expect(assertNoSubordinates(client, root)).resolves.toBeUndefined();
  });

  it("protege degradación, desactivación y borrado del último superadmin activo", async () => {
    await client.query(
      "UPDATE users SET activo = false WHERE role = 'superadmin'",
    );
    const tenantId = await createTenant();
    const only = await createUser(tenantId, "superadmin");

    await expect(
      assertActiveSuperadminRemains(client, {
        userId: only,
        nextRole: "admin",
        nextActive: true,
      }),
    ).rejects.toMatchObject({ code: "LAST_ACTIVE_SUPERADMIN" });
    await expect(
      assertActiveSuperadminRemains(client, {
        userId: only,
        nextRole: "superadmin",
        nextActive: false,
      }),
    ).rejects.toMatchObject({ code: "LAST_ACTIVE_SUPERADMIN" });
    await expect(
      assertActiveSuperadminRemains(client, {
        userId: only,
        deleting: true,
      }),
    ).rejects.toMatchObject({ code: "LAST_ACTIVE_SUPERADMIN" });

    await createUser(tenantId, "superadmin");
    await expect(
      assertActiveSuperadminRemains(client, {
        userId: only,
        nextRole: "admin",
        nextActive: true,
      }),
    ).resolves.toBeUndefined();
  });
});
