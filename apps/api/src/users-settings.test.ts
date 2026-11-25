import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { pool } from "./test/setup.js";
import { registerAuthRoutes } from "./routes/index.js";
import { hashPassword } from "./services/auth.js";

const tag = `t006-${randomUUID()}`;
let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify({ logger: false });
  await app.register(import("@fastify/cookie"), {
    secret: "t006-test-secret-with-enough-entropy",
    parseOptions: {},
  });
  await registerAuthRoutes(app);
  await app.ready();
}, 120_000);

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

afterAll(async () => {
  await app.close();
});

async function createTenant(): Promise<string> {
  const id = randomUUID();
  await pool.query(
    "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, 'T006', $2)",
    [id, `${tag}-${id.slice(0, 8)}`],
  );
  return id;
}

async function createUser(
  tenantId: string,
  role: string,
  label: string,
  managerId: string | null = null,
  activo = true,
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO users(id, email, password_hash, name, role, tenant_id, manager_id, activo)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      id,
      `${tag}-${label}@test.local`,
      await hashPassword("Test1234!"),
      label,
      role,
      tenantId,
      managerId,
      activo,
    ],
  );
  return id;
}

async function login(label: string): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: {
      email: `${tag}-${label}@test.local`,
      password: "Test1234!",
    },
  });
  expect(response.statusCode).toBe(200);
  const cookie = response.headers["set-cookie"];
  return String(cookie).match(/token=([^;]+)/)?.[0] ?? "";
}

async function listUsers(cookie: string) {
  return app.inject({ method: "GET", url: "/api/users", headers: { cookie } });
}

describe("T006: listado y árbol de usuarios", () => {
  it("limita Admin a su tenant y nunca expone passwordHash", async () => {
    const tenantId = await createTenant();
    const otherTenantId = await createTenant();
    await createUser(tenantId, "admin", "admin");
    const managerId = await createUser(tenantId, "gerencial", "manager");
    await createUser(tenantId, "ventas", "sales", managerId);
    await createUser(otherTenantId, "ventas", "cross-tenant");
    const cookie = await login("admin");

    const response = await listUsers(cookie);

    expect(response.statusCode, response.body).toBe(200);
    const rows = response.json();
    const taggedRows = rows.filter((user: any) =>
      user.email.startsWith(`${tag}-`),
    );
    expect(taggedRows).toHaveLength(3);
    expect(taggedRows.map((user: any) => user.role).sort()).toEqual([
      "admin",
      "gerencial",
      "ventas",
    ]);
    expect(
      taggedRows.find((user: any) => user.email.endsWith("-sales@test.local")),
    ).toMatchObject({ managerId, activo: true, name: "sales" });
    expect(
      taggedRows.some((user: any) =>
        user.email.endsWith("cross-tenant@test.local"),
      ),
    ).toBe(false);
    for (const user of rows) {
      expect(user).not.toHaveProperty("passwordHash");
      expect(user).not.toHaveProperty("tokenVersion");
    }
  });

  it("Gerencial recibe solo sí mismo y su subárbol recursivo, no la otra rama", async () => {
    const tenantId = await createTenant();
    const otherTenantId = await createTenant();
    const rootId = await createUser(tenantId, "superadmin", "root");
    const managerA = await createUser(
      tenantId,
      "gerencial",
      "manager-a",
      rootId,
    );
    const branchA = await createUser(
      tenantId,
      "gerencial",
      "branch-a",
      managerA,
    );
    const salesA = await createUser(tenantId, "ventas", "sales-a", branchA);
    const managerB = await createUser(
      tenantId,
      "gerencial",
      "manager-b",
      rootId,
    );
    await createUser(tenantId, "ventas", "sales-b", managerB);
    await createUser(otherTenantId, "ventas", "cross-tenant");
    const cookie = await login("manager-a");

    const response = await listUsers(cookie);

    expect(response.statusCode, response.body).toBe(200);
    const taggedRows = response
      .json()
      .filter((user: any) => user.email.startsWith(`${tag}-`));
    expect(new Set(taggedRows.map((user: any) => user.id))).toEqual(
      new Set([managerA, branchA, salesA]),
    );
    expect(taggedRows.find((user: any) => user.id === managerA)).toMatchObject({
      managerId: rootId,
    });
    expect(taggedRows.find((user: any) => user.id === branchA)).toMatchObject({
      managerId: managerA,
    });
    expect(taggedRows.find((user: any) => user.id === salesA)).toMatchObject({
      managerId: branchA,
    });
  });

  it.each(["ventas", "admon"])(
    "%s no tiene gestión de usuarios",
    async (role) => {
      const tenantId = await createTenant();
      await createUser(tenantId, role, role);
      const cookie = await login(role);

      const response = await listUsers(cookie);

      expect(response.statusCode, response.body).toBe(403);
      expect(response.json().code).toBe("FORBIDDEN");
    },
  );
});

describe("T006: desactivación con reasignación", () => {
  it("reasigna subordinados directos en la misma transacción antes de desactivar", async () => {
    const tenantId = await createTenant();
    await createUser(tenantId, "superadmin", "root");
    const targetId = await createUser(tenantId, "gerencial", "target");
    const nextManagerId = await createUser(
      tenantId,
      "gerencial",
      "next-manager",
    );
    const childId = await createUser(tenantId, "ventas", "child", targetId);
    const grandchildId = await createUser(
      tenantId,
      "ventas",
      "grandchild",
      childId,
    );
    const cookie = await login("root");

    const rejected = await app.inject({
      method: "PUT",
      url: `/api/users/${targetId}`,
      headers: { cookie },
      payload: { activo: false },
    });
    expect(rejected.statusCode, rejected.body).toBe(400);
    expect(rejected.json().code).toBe("SUBORDINATES_REASSIGN_REQUIRED");

    const response = await app.inject({
      method: "PUT",
      url: `/api/users/${targetId}`,
      headers: { cookie },
      payload: { activo: false, reassignSubordinatesTo: nextManagerId },
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ id: targetId, activo: false });
    expect(response.json()).not.toHaveProperty("passwordHash");
    const persisted = await pool.query(
      `SELECT target.activo, child.manager_id AS child_manager,
        grandchild.manager_id AS grandchild_manager
       FROM users target
       JOIN users child ON child.id = $2
       JOIN users grandchild ON grandchild.id = $3
       WHERE target.id = $1`,
      [targetId, childId, grandchildId],
    );
    expect(persisted.rows[0]).toEqual({
      activo: false,
      child_manager: nextManagerId,
      grandchild_manager: childId,
    });
  });

  it("rechaza reasignación cross-tenant y hace rollback completo", async () => {
    const tenantId = await createTenant();
    const otherTenantId = await createTenant();
    await createUser(tenantId, "superadmin", "root");
    const targetId = await createUser(tenantId, "gerencial", "target");
    const childId = await createUser(tenantId, "ventas", "child", targetId);
    const crossManagerId = await createUser(
      otherTenantId,
      "gerencial",
      "cross-manager",
    );
    const cookie = await login("root");

    const response = await app.inject({
      method: "PUT",
      url: `/api/users/${targetId}`,
      headers: { cookie },
      payload: { activo: false, reassignSubordinatesTo: crossManagerId },
    });

    expect(response.statusCode, response.body).toBe(400);
    expect(response.json().code).toBe("MANAGER_TENANT_MISMATCH");
    const persisted = await pool.query(
      `SELECT target.activo, child.manager_id
       FROM users target JOIN users child ON child.id = $2
       WHERE target.id = $1`,
      [targetId, childId],
    );
    expect(persisted.rows[0]).toEqual({ activo: true, manager_id: targetId });
  });

  it("no modifica un subordinado de otro tenant en un vínculo heredado inválido", async () => {
    const tenantId = await createTenant();
    const otherTenantId = await createTenant();
    await createUser(tenantId, "superadmin", "root");
    const targetId = await createUser(tenantId, "gerencial", "target");
    const nextManagerId = await createUser(
      tenantId,
      "gerencial",
      "next-manager",
    );
    const childId = await createUser(tenantId, "ventas", "child", targetId);
    const foreignChildId = await createUser(
      otherTenantId,
      "ventas",
      "foreign-child",
      targetId,
    );
    const cookie = await login("root");

    const response = await app.inject({
      method: "PUT",
      url: `/api/users/${targetId}`,
      headers: { cookie },
      payload: { activo: false, reassignSubordinatesTo: nextManagerId },
    });

    expect(response.statusCode, response.body).toBe(400);
    expect(response.json().code).toBe("MANAGER_TENANT_MISMATCH");
    const persisted = await pool.query(
      `SELECT target.activo, child.manager_id, foreign_child.manager_id AS foreign_manager
       FROM users target
       JOIN users child ON child.id = $2
       JOIN users foreign_child ON foreign_child.id = $3
       WHERE target.id = $1`,
      [targetId, childId, foreignChildId],
    );
    expect(persisted.rows[0]).toEqual({
      activo: true,
      manager_id: targetId,
      foreign_manager: targetId,
    });
  });
});
