import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { pool } from "./test/setup.js";
import { registerAuthRoutes } from "./routes/index.js";
import { hashPassword } from "./services/auth.js";

const tag = `att-${randomUUID()}`;
let app: FastifyInstance;

beforeAll(async () => {
  app = Fastify({ logger: false });
  await app.register(import("@fastify/cookie"), {
    secret: "attendance-test-secret-with-enough-entropy",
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

async function createTenant(label = "main") {
  const id = randomUUID();
  const subdominio = `${tag}-${label}`.slice(0, 50);
  await pool.query(
    "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, $2, $3)",
    [id, `Asistencia ${label}`, subdominio],
  );
  return { id, subdominio };
}

async function createUser(
  tenantId: string,
  role: string,
  label: string,
  managerId: string | null = null,
) {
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

async function login(label: string) {
  const response = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: {
      email: `${tag}-${label}@test.local`,
      password: "Test1234!",
    },
  });
  expect(response.statusCode, response.body).toBe(200);
  return (
    String(response.headers["set-cookie"]).match(/token=([^;]+)/)?.[0] ?? ""
  );
}

function cookieFrom(response: any, name: string) {
  const header = String(response.headers["set-cookie"] || "");
  return header.match(new RegExp(`${name}=[^;]+`))?.[0] ?? "";
}

describe("checador público y administración de asistencia", () => {
  it("lista los nombres configurados y el tenant sin exponer credenciales", async () => {
    const tenant = await createTenant("profiles");
    await createUser(tenant.id, "superadmin", "root-profiles");
    const employeeId = await createUser(
      tenant.id,
      "ventas",
      "employee-profiles",
    );
    const adminCookie = await login("root-profiles");
    await app.inject({
      method: "PUT",
      url: `/api/asistencia/profiles/${employeeId}`,
      headers: { cookie: adminCookie },
      payload: { displayName: "Empleado Configurado", activo: true },
    });

    const response = await app.inject({
      method: "GET",
      url: "/api/asistencia/profiles",
      headers: { cookie: adminCookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().tenant.subdominio).toBe(tenant.subdominio);
    expect(response.json().items).toEqual([
      expect.objectContaining({
        userId: employeeId,
        displayName: "Empleado Configurado",
        activo: true,
      }),
    ]);
    expect(response.body).not.toContain("tokenHash");
    const salesCookie = await login("employee-profiles");
    const forbidden = await app.inject({
      method: "GET",
      url: "/api/asistencia/profiles",
      headers: { cookie: salesCookie },
    });
    expect(forbidden.statusCode).toBe(403);
  });

  it("vincula un kiosko y registra una sola entrada y salida por día", async () => {
    const tenant = await createTenant();
    await createUser(tenant.id, "superadmin", "root");
    const employeeId = await createUser(tenant.id, "ventas", "employee");
    const adminCookie = await login("root");

    const profile = await app.inject({
      method: "PUT",
      url: `/api/asistencia/profiles/${employeeId}`,
      headers: { cookie: adminCookie },
      payload: { displayName: "José Pérez", activo: true },
    });
    expect(profile.statusCode, profile.body).toBe(200);
    expect(profile.json()).toMatchObject({
      userId: employeeId,
      displayName: "José Pérez",
      normalizedName: "jose perez",
      activo: true,
    });

    const device = await app.inject({
      method: "POST",
      url: "/api/asistencia/devices",
      headers: { cookie: adminCookie },
      payload: { nombre: "Recepción" },
    });
    expect(device.statusCode, device.body).toBe(201);
    const deviceCookie = cookieFrom(device, "blackit_attendance_device");
    expect(deviceCookie).not.toBe("");

    const status = await app.inject({
      method: "GET",
      url: `/api/public/attendance/${tenant.subdominio}/status`,
      headers: { cookie: deviceCookie },
    });
    expect(status.statusCode, status.body).toBe(200);
    expect(status.json()).toMatchObject({
      authorized: true,
      tenant: { subdominio: tenant.subdominio },
    });

    const entryRequestId = randomUUID();
    const entry = await app.inject({
      method: "POST",
      url: `/api/public/attendance/${tenant.subdominio}/check`,
      headers: { cookie: deviceCookie },
      payload: {
        employeeName: "  JOSÉ  PÉREZ ",
        action: "entrada",
        requestId: entryRequestId,
      },
    });
    expect(entry.statusCode, entry.body).toBe(200);
    expect(entry.json()).toMatchObject({
      ok: true,
      action: "entrada",
      displayName: "José Pérez",
      nextAction: "salida",
    });
    expect(entry.headers["set-cookie"]).toBeUndefined();

    const repeated = await app.inject({
      method: "POST",
      url: `/api/public/attendance/${tenant.subdominio}/check`,
      headers: { cookie: deviceCookie },
      payload: {
        employeeName: "José Pérez",
        action: "entrada",
        requestId: entryRequestId,
      },
    });
    expect(repeated.statusCode, repeated.body).toBe(200);

    const duplicateEntry = await app.inject({
      method: "POST",
      url: `/api/public/attendance/${tenant.subdominio}/check`,
      headers: { cookie: deviceCookie },
      payload: {
        employeeName: "José Pérez",
        action: "entrada",
        requestId: randomUUID(),
      },
    });
    expect(duplicateEntry.statusCode, duplicateEntry.body).toBe(409);

    const exit = await app.inject({
      method: "POST",
      url: `/api/public/attendance/${tenant.subdominio}/check`,
      headers: { cookie: deviceCookie },
      payload: {
        employeeName: "José Pérez",
        action: "salida",
        requestId: randomUUID(),
      },
    });
    expect(exit.statusCode, exit.body).toBe(200);
    expect(exit.json()).toMatchObject({
      action: "salida",
      nextAction: "entrada",
    });

    const persisted = await pool.query(
      `SELECT work_date, entry_at, exit_at, entry_device_id, exit_device_id
       FROM attendance_days WHERE user_id = $1`,
      [employeeId],
    );
    expect(persisted.rowCount).toBe(1);
    expect(persisted.rows[0].work_date.toISOString().slice(0, 10)).toBe(
      entry.json().workDate,
    );
    expect(persisted.rows[0].entry_at).toBeInstanceOf(Date);
    expect(persisted.rows[0].exit_at).toBeInstanceOf(Date);
    expect(persisted.rows[0].entry_device_id).toBe(device.json().id);
    expect(persisted.rows[0].exit_device_id).toBe(device.json().id);
  });

  it("exige un kiosko autorizado, nombres únicos y permite revocarlo", async () => {
    const tenant = await createTenant("security");
    await createUser(tenant.id, "superadmin", "root-security");
    const first = await createUser(tenant.id, "ventas", "first-security");
    const second = await createUser(tenant.id, "ventas", "second-security");
    const adminCookie = await login("root-security");

    const unauthorized = await app.inject({
      method: "POST",
      url: `/api/public/attendance/${tenant.subdominio}/check`,
      payload: {
        employeeName: "Empleado Uno",
        action: "entrada",
        requestId: randomUUID(),
      },
    });
    expect(unauthorized.statusCode, unauthorized.body).toBe(401);
    expect(unauthorized.json().code).toBe("DEVICE_UNAUTHORIZED");

    for (const userId of [first, second]) {
      const profile = await app.inject({
        method: "PUT",
        url: `/api/asistencia/profiles/${userId}`,
        headers: { cookie: adminCookie },
        payload: { displayName: "Empleado Uno", activo: true },
      });
      if (userId === first) expect(profile.statusCode).toBe(200);
      else expect(profile.statusCode, profile.body).toBe(409);
    }

    const device = await app.inject({
      method: "POST",
      url: "/api/asistencia/devices",
      headers: { cookie: adminCookie },
      payload: { nombre: "Kiosko revocable" },
    });
    const deviceCookie = cookieFrom(device, "blackit_attendance_device");
    const deviceId = device.json().id;

    const list = await app.inject({
      method: "GET",
      url: "/api/asistencia/devices",
      headers: { cookie: adminCookie },
    });
    expect(list.statusCode, list.body).toBe(200);
    const listed = list.json().find((item: any) => item.id === deviceId);
    expect(listed).toMatchObject({ nombre: "Kiosko revocable", activo: true });
    expect(listed.tokenHash).toBeUndefined();
    expect(listed.token).toBeUndefined();

    const revoked = await app.inject({
      method: "DELETE",
      url: `/api/asistencia/devices/${deviceId}`,
      headers: { cookie: adminCookie },
    });
    expect(revoked.statusCode, revoked.body).toBe(200);

    const status = await app.inject({
      method: "GET",
      url: `/api/public/attendance/${tenant.subdominio}/status`,
      headers: { cookie: deviceCookie },
    });
    expect(status.statusCode).toBe(200);
    expect(status.json().authorized).toBe(false);

    const rejected = await app.inject({
      method: "POST",
      url: `/api/public/attendance/${tenant.subdominio}/check`,
      headers: { cookie: deviceCookie },
      payload: {
        employeeName: "Empleado Uno",
        action: "entrada",
        requestId: randomUUID(),
      },
    });
    expect(rejected.statusCode, rejected.body).toBe(401);
    const persisted = await pool.query(
      "SELECT count(*)::int AS count FROM attendance_days WHERE tenant_id = $1",
      [tenant.id],
    );
    expect(persisted.rows[0].count).toBe(0);
  });
  it("rechaza acciones inválidas y un requestId reutilizado para otra acción", async () => {
    const tenant = await createTenant("idempotency");
    await createUser(tenant.id, "superadmin", "root-idempotency");
    const employeeId = await createUser(
      tenant.id,
      "ventas",
      "employee-idempotency",
    );
    const adminCookie = await login("root-idempotency");
    await app.inject({
      method: "PUT",
      url: `/api/asistencia/profiles/${employeeId}`,
      headers: { cookie: adminCookie },
      payload: { displayName: "Empleado Turno", activo: true },
    });
    const device = await app.inject({
      method: "POST",
      url: "/api/asistencia/devices",
      headers: { cookie: adminCookie },
      payload: { nombre: "Kiosko idempotencia" },
    });
    const deviceCookie = cookieFrom(device, "blackit_attendance_device");

    const invalid = await app.inject({
      method: "POST",
      url: `/api/public/attendance/${tenant.subdominio}/check`,
      headers: { cookie: deviceCookie },
      payload: {
        employeeName: "Empleado Turno",
        action: "borrar",
        requestId: randomUUID(),
      },
    });
    expect(invalid.statusCode, invalid.body).toBe(400);

    const requestId = randomUUID();
    const entry = await app.inject({
      method: "POST",
      url: `/api/public/attendance/${tenant.subdominio}/check`,
      headers: { cookie: deviceCookie },
      payload: { employeeName: "Empleado Turno", action: "entrada", requestId },
    });
    expect(entry.statusCode).toBe(200);
    const conflict = await app.inject({
      method: "POST",
      url: `/api/public/attendance/${tenant.subdominio}/check`,
      headers: { cookie: deviceCookie },
      payload: { employeeName: "Empleado Turno", action: "salida", requestId },
    });
    expect(conflict.statusCode, conflict.body).toBe(409);
    expect(conflict.json().code).toBe("REQUEST_ID_CONFLICT");
    const persisted = await pool.query(
      "SELECT exit_at FROM attendance_days WHERE user_id = $1",
      [employeeId],
    );
    expect(persisted.rows[0].exit_at).toBeNull();
  });

  it("serializa entradas simultáneas y conserva el día de una jornada nocturna", async () => {
    const tenant = await createTenant("concurrency");
    await createUser(tenant.id, "superadmin", "root-concurrency");
    const employeeId = await createUser(
      tenant.id,
      "ventas",
      "employee-concurrency",
    );
    const adminCookie = await login("root-concurrency");
    await app.inject({
      method: "PUT",
      url: `/api/asistencia/profiles/${employeeId}`,
      headers: { cookie: adminCookie },
      payload: { displayName: "Empleado Nocturno", activo: true },
    });
    const device = await app.inject({
      method: "POST",
      url: "/api/asistencia/devices",
      headers: { cookie: adminCookie },
      payload: { nombre: "Kiosko concurrencia" },
    });
    const deviceCookie = cookieFrom(device, "blackit_attendance_device");
    const makeCheck = (action: string) =>
      app.inject({
        method: "POST",
        url: `/api/public/attendance/${tenant.subdominio}/check`,
        headers: { cookie: deviceCookie },
        payload: {
          employeeName: "Empleado Nocturno",
          action,
          requestId: randomUUID(),
        },
      });

    const entries = await Promise.all([
      makeCheck("entrada"),
      makeCheck("entrada"),
    ]);
    expect(entries.map((response) => response.statusCode).sort()).toEqual([
      200, 409,
    ]);
    const created = await pool.query(
      "SELECT id, work_date FROM attendance_days WHERE user_id = $1",
      [employeeId],
    );
    expect(created.rowCount).toBe(1);
    await pool.query(
      `UPDATE attendance_days
       SET work_date = '2026-11-29', entry_at = '2026-11-30 04:00:00+00'
       WHERE id = $1`,
      [created.rows[0].id],
    );
    const exit = await makeCheck("salida");
    expect(exit.statusCode, exit.body).toBe(200);
    expect(exit.json().workDate).toBe("2026-11-29");
    const nextEntry = await makeCheck("entrada");
    expect(nextEntry.statusCode, nextEntry.body).toBe(200);
    const days = await pool.query(
      "SELECT count(*)::int AS count FROM attendance_days WHERE user_id = $1",
      [employeeId],
    );
    expect(days.rows[0].count).toBe(2);
  });
});

describe("reportes de días trabajados", () => {
  it("aplica alcance por rol, filtros, resumen y exportación CSV", async () => {
    const tenant = await createTenant("reports");
    const otherTenant = await createTenant("other-reports");
    const root = await createUser(tenant.id, "superadmin", "root-report");
    const manager = await createUser(tenant.id, "gerencial", "manager-report");
    const otherManager = await createUser(
      tenant.id,
      "gerencial",
      "other-manager-report",
    );
    const salesA = await createUser(
      tenant.id,
      "ventas",
      "sales-a-report",
      manager,
    );
    const salesB = await createUser(
      tenant.id,
      "ventas",
      "sales-b-report",
      otherManager,
    );
    await createUser(tenant.id, "admon", "admon-report");
    const otherUser = await createUser(
      otherTenant.id,
      "ventas",
      "other-user-report",
    );
    void root;

    for (const [userId, displayName] of [
      [manager, "Manager Report"],
      [salesA, "Sales A Report"],
      [salesB, "Sales B Report"],
    ] as const) {
      await pool.query(
        `INSERT INTO attendance_profiles(user_id, tenant_id, display_name, normalized_name)
         VALUES ($1, $2, $3, $4)`,
        [userId, tenant.id, displayName, displayName.toLowerCase()],
      );
    }
    const device = await pool.query<{ id: string }>(
      `INSERT INTO attendance_devices(tenant_id, nombre, token_hash)
       VALUES ($1, 'Kiosko reportes', $2) RETURNING id`,
      [tenant.id, randomUUID()],
    );
    async function seedDay(
      tenantId: string,
      userId: string,
      name: string,
      withExit: boolean,
      deviceId: string | null = null,
      workDate = "2026-11-15",
    ) {
      await pool.query(
        `INSERT INTO attendance_days(
           tenant_id, user_id, work_date, employee_name_snapshot,
           entry_at, entry_device_id, entry_request_id,
           exit_at, exit_device_id, exit_request_id
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          tenantId,
          userId,
          workDate,
          name,
          `${workDate} 14:00:00+00`,
          deviceId,
          randomUUID(),
          withExit ? `${workDate} 23:00:00+00` : null,
          withExit ? deviceId : null,
          withExit ? randomUUID() : null,
        ],
      );
    }
    await seedDay(tenant.id, salesA, "Sales A Report", true, device.rows[0].id);
    await seedDay(
      tenant.id,
      salesA,
      "Sales A Report",
      true,
      device.rows[0].id,
      "2026-10-31",
    );
    await seedDay(
      tenant.id,
      salesA,
      "Sales A Report",
      true,
      device.rows[0].id,
      "2026-12-01",
    );
    await seedDay(tenant.id, salesB, "Sales B Report", false);
    await seedDay(otherTenant.id, otherUser, "Other Tenant", true);

    const adminCookie = await login("root-report");
    const adminReport = await app.inject({
      method: "GET",
      url: "/api/asistencia/reportes?desde=2026-11-01&hasta=2026-11-30&pageSize=1&page=1",
      headers: { cookie: adminCookie },
    });
    expect(adminReport.statusCode, adminReport.body).toBe(200);
    expect(adminReport.json().rows).toHaveLength(1);
    expect(adminReport.json().pagination).toMatchObject({ total: 2, page: 1 });
    expect(adminReport.json().summary).toMatchObject({
      daysWorked: 2,
      complete: 1,
      incomplete: 1,
      employees: 2,
    });
    expect(adminReport.json().byEmployee).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          displayName: "Sales A Report",
          daysWorked: 1,
          complete: 1,
        }),
        expect.objectContaining({
          displayName: "Sales B Report",
          incomplete: 1,
        }),
      ]),
    );
    expect(adminReport.json().rows[0].workDate).toBe("2026-11-15");
    expect(adminReport.json().rows[0].hoursWorked).toBeUndefined();
    expect(adminReport.body).not.toContain("Other Tenant");

    const exactDate = await app.inject({
      method: "GET",
      url: `/api/asistencia/reportes?desde=2026-11-15&hasta=2026-11-15&userId=${salesA}`,
      headers: { cookie: adminCookie },
    });
    expect(exactDate.statusCode, exactDate.body).toBe(200);
    expect(exactDate.json().rows.map((row: any) => row.workDate)).toEqual([
      "2026-11-15",
    ]);
    expect(exactDate.json().summary.daysWorked).toBe(1);
    expect(exactDate.body).not.toContain("2026-10-31");
    expect(exactDate.body).not.toContain("2026-12-01");

    const filtered = await app.inject({
      method: "GET",
      url: `/api/asistencia/reportes?desde=2026-11-01&hasta=2026-11-30&estado=sin_salida&deviceId=${device.rows[0].id}`,
      headers: { cookie: adminCookie },
    });
    expect(filtered.statusCode).toBe(200);
    expect(filtered.json().summary.daysWorked).toBe(0);
    const withoutExit = await app.inject({
      method: "GET",
      url: "/api/asistencia/reportes?desde=2026-11-01&hasta=2026-11-30&estado=sin_salida",
      headers: { cookie: adminCookie },
    });
    expect(withoutExit.json().rows.map((row: any) => row.displayName)).toEqual([
      "Sales B Report",
    ]);

    const managerCookie = await login("manager-report");
    const managerReport = await app.inject({
      method: "GET",
      url: "/api/asistencia/reportes?desde=2026-11-01&hasta=2026-11-30",
      headers: { cookie: managerCookie },
    });
    expect(managerReport.statusCode, managerReport.body).toBe(200);
    expect(
      managerReport.json().rows.map((row: any) => row.displayName),
    ).toEqual(["Sales A Report"]);
    const managerFilters = await app.inject({
      method: "GET",
      url: "/api/asistencia/reportes/filtros",
      headers: { cookie: managerCookie },
    });
    expect(managerFilters.statusCode).toBe(200);
    expect(
      managerFilters.json().employees.map((row: any) => displayName(row)),
    ).toEqual(["Manager Report", "Sales A Report"]);
    function displayName(row: any) {
      return row.displayName;
    }

    const admonCookie = await login("admon-report");
    const admonReport = await app.inject({
      method: "GET",
      url: "/api/asistencia/reportes?desde=2026-11-01&hasta=2026-11-30",
      headers: { cookie: admonCookie },
    });
    expect(admonReport.statusCode).toBe(200);
    expect(admonReport.json().summary.daysWorked).toBe(2);

    const salesCookie = await login("sales-a-report");
    const salesReport = await app.inject({
      method: "GET",
      url: "/api/asistencia/reportes?desde=2026-11-01&hasta=2026-11-30",
      headers: { cookie: salesCookie },
    });
    expect(salesReport.statusCode).toBe(200);
    expect(salesReport.json().rows.map((row: any) => row.displayName)).toEqual([
      "Sales A Report",
    ]);
    const forbiddenFilter = await app.inject({
      method: "GET",
      url: `/api/asistencia/reportes?desde=2026-11-01&hasta=2026-11-30&userId=${salesB}`,
      headers: { cookie: salesCookie },
    });
    expect(forbiddenFilter.statusCode).toBe(403);

    const csv = await app.inject({
      method: "GET",
      url: "/api/asistencia/reportes/export?desde=2026-11-01&hasta=2026-11-30",
      headers: { cookie: managerCookie },
    });
    expect(csv.statusCode, csv.body).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.body).toContain("Sales A Report");
    expect(csv.body).toContain("2026-11-15");
    expect(csv.body).not.toContain("2026-10-31");
    expect(csv.body).not.toContain("2026-12-01");
    expect(csv.body).not.toContain("Sales B Report");
    expect(csv.body).not.toContain("Other Tenant");
  }, 30_000);
});
