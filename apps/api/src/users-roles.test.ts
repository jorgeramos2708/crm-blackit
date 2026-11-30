import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { pool } from "./test/setup.js";
import { registerAuthRoutes } from "./routes/index.js";
import { hashPassword } from "./services/auth.js";

const tag = `t004-${randomUUID()}`;
let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify({ logger: false });
  await app.register(import("@fastify/cookie"), {
    secret: "t004-test-secret-with-enough-entropy",
    parseOptions: {},
  });
  await registerAuthRoutes(app);
  await app.ready();
}, 120_000);

afterEach(async () => {
  await pool.query("DELETE FROM activities WHERE titulo LIKE $1", [`${tag}-%`]);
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
    "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, 'T004', $2)",
    [id, `${tag}-${id.slice(0, 8)}`],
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
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      `${tag}-${label}@test.local`,
      await hashPassword("Test1234!"),
      label,
      role,
      tenantId,
      managerId,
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

describe("endpoints de roles y jerarquía", () => {
  it("superadmin crea ventas con managerId válido y su mismo tenant", async () => {
    const tenantId = await createTenant();
    await createUser(tenantId, "superadmin", "root");
    const managerId = await createUser(tenantId, "gerencial", "manager");
    const cookie = await login("root");

    const response = await app.inject({
      method: "POST",
      url: "/api/users",
      headers: { cookie },
      payload: {
        email: `${tag}-sales@test.local`,
        password: "Test1234!",
        name: "Sales",
        role: "ventas",
        managerId,
      },
    });

    expect(response.statusCode, response.body).toBe(201);
    expect(response.json()).toMatchObject({
      email: `${tag}-sales@test.local`,
      role: "ventas",
      managerId,
      tenantId,
    });

    const list = await app.inject({
      method: "GET",
      url: "/api/users",
      headers: { cookie },
    });
    expect(list.statusCode, list.body).toBe(200);
    const listed = list
      .json()
      .find((user: any) => user.email === `${tag}-sales@test.local`);
    expect(listed).toMatchObject({ role: "ventas", managerId });
  });

  it("superadmin actualiza rol y managerId validados", async () => {
    const tenantId = await createTenant();
    await createUser(tenantId, "superadmin", "root");
    const oldManager = await createUser(tenantId, "gerencial", "old-manager");
    const newManager = await createUser(tenantId, "gerencial", "new-manager");
    const target = await createUser(tenantId, "ventas", "target", oldManager);
    const cookie = await login("root");

    const response = await app.inject({
      method: "PUT",
      url: `/api/users/${target}`,
      headers: { cookie },
      payload: { role: "gerencial", managerId: newManager },
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      id: target,
      role: "gerencial",
      managerId: newManager,
      tenantId,
    });
  });

  it("rechaza eliminar un jefe hasta reasignar sus subordinados", async () => {
    const tenantId = await createTenant();
    await createUser(tenantId, "superadmin", "root");
    const manager = await createUser(tenantId, "gerencial", "manager");
    await createUser(tenantId, "ventas", "child", manager);
    const cookie = await login("root");

    const response = await app.inject({
      method: "DELETE",
      url: `/api/users/${manager}`,
      headers: { cookie },
    });

    expect(response.statusCode, response.body).toBe(400);
    expect(response.json().code).toBe("SUBORDINATES_REASSIGN_REQUIRED");
    const persisted = await pool.query("SELECT id FROM users WHERE id = $1", [
      manager,
    ]);
    expect(persisted.rowCount).toBe(1);
  });

  it("elimina permanentemente un usuario y conserva su historial de actividades", async () => {
    const tenantId = await createTenant();
    await createUser(tenantId, "superadmin", "root");
    const target = await createUser(tenantId, "ventas", "delete-activity");
    const activityId = randomUUID();
    await pool.query(
      `INSERT INTO activities(id, tipo, titulo, entity_type, entity_id, user_id)
       VALUES ($1, 'nota', $2, 'user', $3, $3)`,
      [activityId, `${tag}-history`, target],
    );
    const cookie = await login("root");

    const response = await app.inject({
      method: "DELETE",
      url: `/api/users/${target}`,
      headers: { cookie },
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    const persisted = await pool.query(
      `SELECT (SELECT count(*)::int FROM users WHERE id = $1) AS users,
        (SELECT count(*)::int FROM activities WHERE id = $2 AND user_id IS NULL) AS activities`,
      [target, activityId],
    );
    expect(persisted.rows[0]).toEqual({ users: 0, activities: 1 });
  });

  it("aplica la matriz de creación y el manager directo de Gerencial", async () => {
    const tenantId = await createTenant();
    await createUser(tenantId, "admin", "admin");
    const manager = await createUser(tenantId, "gerencial", "manager");
    const otherManager = await createUser(tenantId, "gerencial", "other");
    const adminCookie = await login("admin");

    for (const [role, expected] of [
      ["superadmin", 403],
      ["admin", 403],
      ["contractor", 400],
    ] as const) {
      const response = await app.inject({
        method: "POST",
        url: "/api/users",
        headers: { cookie: adminCookie },
        payload: {
          email: `${tag}-admin-${role}@test.local`,
          password: "Test1234!",
          name: role,
          role,
        },
      });
      expect(response.statusCode, response.body).toBe(expected);
    }

    const managerCookie = await login("manager");
    const valid = await app.inject({
      method: "POST",
      url: "/api/users",
      headers: { cookie: managerCookie },
      payload: {
        email: `${tag}-managed-sales@test.local`,
        password: "Test1234!",
        name: "Managed sales",
        role: "ventas",
        managerId: manager,
      },
    });
    expect(valid.statusCode, valid.body).toBe(201);

    for (const payload of [
      {
        email: `${tag}-other-branch@test.local`,
        role: "ventas",
        managerId: otherManager,
      },
      {
        email: `${tag}-manager-role@test.local`,
        role: "admon",
        managerId: manager,
      },
    ]) {
      const response = await app.inject({
        method: "POST",
        url: "/api/users",
        headers: { cookie: managerCookie },
        payload: { ...payload, password: "Test1234!", name: "Forbidden" },
      });
      expect(response.statusCode, response.body).toBe(403);
    }
  });

  it("rechaza jefes inactivos y de otro tenant en el alta", async () => {
    const tenantId = await createTenant();
    const otherTenantId = await createTenant();
    await createUser(tenantId, "superadmin", "root");
    const inactive = await createUser(tenantId, "gerencial", "inactive");
    const crossTenant = await createUser(otherTenantId, "gerencial", "cross");
    await pool.query("UPDATE users SET activo = false WHERE id = $1", [
      inactive,
    ]);
    const cookie = await login("root");

    for (const [managerId, code] of [
      [inactive, "MANAGER_INACTIVE"],
      [crossTenant, "MANAGER_TENANT_MISMATCH"],
    ] as const) {
      const response = await app.inject({
        method: "POST",
        url: "/api/users",
        headers: { cookie },
        payload: {
          email: `${tag}-${code}@test.local`,
          password: "Test1234!",
          name: "Invalid manager",
          role: "ventas",
          managerId,
        },
      });
      expect(response.statusCode, response.body).toBe(400);
      expect(response.json().code).toBe(code);
    }
  });

  it("devuelve 409 ante un email duplicado sin alterar el usuario existente", async () => {
    const tenantId = await createTenant();
    await createUser(tenantId, "superadmin", "root");
    const existingId = await createUser(tenantId, "ventas", "existing");
    const cookie = await login("root");

    const response = await app.inject({
      method: "POST",
      url: "/api/users",
      headers: { cookie },
      payload: {
        email: `${tag}-existing@test.local`,
        password: "Test1234!",
        name: "Duplicado",
        role: "ventas",
      },
    });

    expect(response.statusCode, response.body).toBe(409);
    const persisted = await pool.query(
      "SELECT id, role FROM users WHERE id = $1",
      [existingId],
    );
    expect(persisted.rows[0]).toMatchObject({ id: existingId, role: "ventas" });
  });

  it("rechaza mover o desactivar un jefe con subordinados", async () => {
    const tenantId = await createTenant();
    await createUser(tenantId, "superadmin", "root");
    const manager = await createUser(tenantId, "gerencial", "manager");
    const other = await createUser(tenantId, "gerencial", "other");
    await createUser(tenantId, "ventas", "child", manager);
    const cookie = await login("root");

    for (const payload of [{ activo: false }, { managerId: other }]) {
      const response = await app.inject({
        method: "PUT",
        url: `/api/users/${manager}`,
        headers: { cookie },
        payload,
      });
      expect(response.statusCode, response.body).toBe(400);
      expect(response.json().code).toBe("SUBORDINATES_REASSIGN_REQUIRED");
    }
  });
});
