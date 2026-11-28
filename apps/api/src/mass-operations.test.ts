import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { pool } from "./test/setup.js";
import { registerAuthRoutes } from "./routes/index.js";
import { generateToken } from "./services/auth.js";

vi.mock("./services/queues.js", () => ({
  scheduleCampaignSend: vi.fn(),
  scheduleTaskDueReminder: vi.fn().mockResolvedValue(undefined),
  cancelJob: vi.fn().mockResolvedValue(undefined),
  getCampaignQueue: vi.fn().mockReturnValue({}),
  getTaskQueue: vi.fn().mockReturnValue({}),
  scheduleAction: vi.fn().mockResolvedValue(undefined),
}));

const tag = `t013-${randomUUID().slice(0, 8)}`;
let app: FastifyInstance;

interface Actor {
  id: string;
  email: string;
  name: string;
  role: string;
  tenantId: string;
}

beforeAll(async () => {
  app = Fastify({ logger: false });
  await app.register(import("@fastify/cookie"), {
    secret: "t013-test-secret-with-enough-entropy",
    parseOptions: {},
  });
  await app.register(import("@fastify/multipart"), {
    limits: { fileSize: 25 * 1024 * 1024, files: 1 },
  });
  await registerAuthRoutes(app);
  await app.ready();
}, 120_000);

afterEach(async () => {
  process.env.AUTH_SCOPE_V2 = "false";
  await pool.query(
    "DELETE FROM presupuestos WHERE oportunidad_id IN (SELECT id FROM oportunidades WHERE nombre LIKE $1)",
    [`${tag}-%`],
  );
  await pool.query("DELETE FROM oportunidades WHERE nombre LIKE $1", [
    `${tag}-%`,
  ]);
  await pool.query("DELETE FROM contactos WHERE email LIKE $1", [
    `${tag}-%@test.local`,
  ]);
  await pool.query("DELETE FROM companies WHERE nombre LIKE $1", [`${tag}-%`]);
  await pool.query("DELETE FROM pipelines WHERE nombre LIKE $1", [`${tag}-%`]);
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

function cookie(actor: Actor) {
  return `token=${generateToken({ id: actor.id, email: actor.email, name: actor.name, role: actor.role, v: 0 })}`;
}

async function createUser(
  tenantId: string,
  role: string,
  label: string,
  managerId: string | null = null,
): Promise<Actor> {
  const actor: Actor = {
    id: randomUUID(),
    email: `${tag}-${label}@test.local`,
    name: label,
    role,
    tenantId,
  };
  await pool.query(
    `INSERT INTO users(id, email, password_hash, name, role, tenant_id, manager_id)
     VALUES ($1, $2, 'not-used', $3, $4, $5, $6)`,
    [actor.id, actor.email, actor.name, actor.role, tenantId, managerId],
  );
  return actor;
}

async function createCompany(tenantId: string, ownerId: string, label: string) {
  const id = randomUUID();
  await pool.query(
    "INSERT INTO companies(id, tenant_id, propietario_id, nombre) VALUES ($1, $2, $3, $4)",
    [id, tenantId, ownerId, `${tag}-${label}`],
  );
  return id;
}

async function createContact(
  tenantId: string,
  companyId: string,
  ownerId: string,
  label: string,
) {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO contactos(id, tenant_id, empresa_id, propietario_id, nombre, cargo, email, telefono)
     VALUES ($1, $2, $3, $4, $5, 'CTO', $6, '+525551234567')`,
    [
      id,
      tenantId,
      companyId,
      ownerId,
      `${tag}-${label}`,
      `${tag}-${label}@test.local`,
    ],
  );
  return id;
}

async function createFixture() {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  await pool.query(
    "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, 'T013', $2), ($3, 'T013 other', $4)",
    [
      tenantId,
      `${tag}-a-${tenantId.slice(0, 6)}`,
      otherTenantId,
      `${tag}-b-${otherTenantId.slice(0, 6)}`,
    ],
  );
  const admin = await createUser(tenantId, "admin", "admin");
  const admon = await createUser(tenantId, "admon", "admon");
  const manager = await createUser(tenantId, "gerencial", "manager");
  const sales = await createUser(tenantId, "ventas", "sales", manager.id);
  const otherSales = await createUser(tenantId, "ventas", "other-sales");
  const cross = await createUser(otherTenantId, "ventas", "cross");
  const inactive = await createUser(tenantId, "ventas", "inactive", manager.id);
  await pool.query("UPDATE users SET activo = false WHERE id = $1", [
    inactive.id,
  ]);
  const ownCompany = await createCompany(tenantId, sales.id, "own-company");
  const otherCompany = await createCompany(
    tenantId,
    otherSales.id,
    "other-company",
  );
  const crossCompany = await createCompany(
    otherTenantId,
    cross.id,
    "cross-company",
  );
  const ownContact = await createContact(
    tenantId,
    ownCompany,
    sales.id,
    "own-contact",
  );
  await createContact(tenantId, otherCompany, otherSales.id, "other-contact");
  await createContact(otherTenantId, crossCompany, cross.id, "cross-contact");
  const pipelineId = randomUUID();
  const stageId = randomUUID();
  await pool.query("INSERT INTO pipelines(id, nombre) VALUES ($1, $2)", [
    pipelineId,
    `${tag}-pipeline`,
  ]);
  await pool.query(
    "INSERT INTO pipeline_stages(id, pipeline_id, nombre, activo) VALUES ($1, $2, 'Nuevo', true)",
    [stageId, pipelineId],
  );
  for (const [companyId, ownerId, label] of [
    [ownCompany, sales.id, "own-opp"],
    [otherCompany, otherSales.id, "other-opp"],
    [crossCompany, cross.id, "cross-opp"],
  ] as const) {
    await pool.query(
      `INSERT INTO oportunidades(id, nombre, pipeline_id, stage_id, empresa_id, propietario_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        randomUUID(),
        `${tag}-${label}`,
        pipelineId,
        stageId,
        companyId,
        ownerId,
      ],
    );
  }
  return {
    tenantId,
    otherTenantId,
    admin,
    admon,
    manager,
    sales,
    otherSales,
    cross,
    inactive,
    ownCompany,
    otherCompany,
    crossCompany,
    ownContact,
    pipelineId,
    stageId,
  };
}

async function importCsv(actor: Actor, path: string, csv: string) {
  const boundary = `----t013-${randomUUID()}`;
  const payload = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${tag}-import.csv"\r\nContent-Type: text/csv\r\n\r\n${csv}\r\n--${boundary}--\r\n`,
  );
  return app.inject({
    method: "POST",
    url: path,
    headers: {
      cookie: cookie(actor),
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
    payload,
  });
}

describe("T013 import/export y asignación masiva", () => {
  it("contactos exige bulk, valida owner por fila y exporta solo la rama", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { admin, admon, manager, sales, otherSales, ownCompany } =
      await createFixture();
    const csv = [
      "nombre,cargo,empresaId,email,telefono,propietarioId",
      `${tag}-import-own,CTO,${ownCompany},${tag}-import-own@test.local,+525551234567,${sales.id}`,
      `${tag}-import-denied,CTO,${ownCompany},${tag}-import-denied@test.local,+525551234567,${otherSales.id}`,
    ].join("\n");
    const response = await importCsv(manager, "/api/contactos/import", csv);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ created: 1, totalErrors: 1 });
    expect(response.json().errors[0]).toContain("Línea 3");
    const persisted = await pool.query(
      "SELECT propietario_id FROM contactos WHERE email = $1",
      [`${tag}-import-own@test.local`],
    );
    expect(persisted.rows[0].propietario_id).toBe(sales.id);
    for (const actor of [sales, admon]) {
      const denied = await importCsv(actor, "/api/contactos/import", csv);
      expect(denied.statusCode, denied.body).toBe(403);
    }
    const exported = await app.inject({
      method: "GET",
      url: "/api/contactos/export",
      headers: { cookie: cookie(manager) },
    });
    expect(exported.statusCode, exported.body).toBe(200);
    expect(exported.body).toContain(`${tag}-own-contact`);
    expect(exported.body).not.toContain(`${tag}-other-contact`);
    const adminExport = await app.inject({
      method: "GET",
      url: "/api/contactos/export",
      headers: { cookie: cookie(admin) },
    });
    expect(adminExport.body).toContain(`${tag}-other-contact`);
  });

  it("empresas importa por rama y exporta sin cruzar tenant", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { manager, sales, otherSales } = await createFixture();
    const csv = [
      "nombre,razonSocial,propietarioId",
      `${tag}-import-company-own,Empresa propia,${sales.id}`,
      `${tag}-import-company-denied,Empresa ajena,${otherSales.id}`,
    ].join("\n");
    const response = await importCsv(manager, "/api/companies/import", csv);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ created: 1, totalErrors: 1 });
    const denied = await importCsv(sales, "/api/companies/import", csv);
    expect(denied.statusCode, denied.body).toBe(403);
    const exported = await app.inject({
      method: "GET",
      url: "/api/companies/export",
      headers: { cookie: cookie(manager) },
    });
    expect(exported.body).toContain(`${tag}-own-company`);
    expect(exported.body).not.toContain(`${tag}-other-company`);
    expect(exported.body).not.toContain(`${tag}-cross-company`);
  });

  it("oportunidades importa relaciones y owner válidos, rechazando filas inválidas", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      manager,
      sales,
      otherSales,
      ownCompany,
      ownContact,
      pipelineId,
      stageId,
    } = await createFixture();
    const csv = [
      "nombre,pipelineId,stageId,empresaId,contactoId,propietarioId,importe",
      `${tag}-import-opp-own,${pipelineId},${stageId},${ownCompany},${ownContact},${sales.id},200`,
      `${tag}-import-opp-denied,${pipelineId},${stageId},${ownCompany},${ownContact},${otherSales.id},800`,
    ].join("\n");
    const response = await importCsv(manager, "/api/oportunidades/import", csv);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ created: 1, totalErrors: 1 });
    const saved = await pool.query(
      "SELECT propietario_id, importe FROM oportunidades WHERE nombre = $1",
      [`${tag}-import-opp-own`],
    );
    expect(saved.rows[0]).toMatchObject({
      propietario_id: sales.id,
      importe: 200,
    });
    const denied = await importCsv(sales, "/api/oportunidades/import", csv);
    expect(denied.statusCode, denied.body).toBe(403);
    const exported = await app.inject({
      method: "GET",
      url: "/api/oportunidades/export",
      headers: { cookie: cookie(manager) },
    });
    expect(exported.body).toContain(`${tag}-own-opp`);
    expect(exported.body).not.toContain(`${tag}-other-opp`);
  });

  it("asignación de empresas detalla cada ID y rechaza owner inactivo o fuera de rama", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      admon,
      manager,
      sales,
      otherSales,
      inactive,
      ownCompany,
      otherCompany,
      crossCompany,
    } = await createFixture();
    const response = await app.inject({
      method: "POST",
      url: "/api/companies/bulk",
      headers: { cookie: cookie(manager) },
      payload: {
        ids: [ownCompany, otherCompany, crossCompany],
        action: "assign",
        payload: { propietarioId: sales.id },
      },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().succeeded).toEqual([ownCompany]);
    expect(
      response
        .json()
        .failed.map((row: any) => row.id)
        .sort(),
    ).toEqual([otherCompany, crossCompany].sort());
    for (const ownerId of [otherSales.id, inactive.id]) {
      const denied = await app.inject({
        method: "POST",
        url: "/api/companies/bulk",
        headers: { cookie: cookie(manager) },
        payload: {
          ids: [ownCompany],
          action: "assign",
          payload: { propietarioId: ownerId },
        },
      });
      expect(denied.json().succeeded).toEqual([]);
      expect(denied.json().failed[0]).toMatchObject({ id: ownCompany });
    }
    const readOnly = await app.inject({
      method: "POST",
      url: "/api/companies/bulk",
      headers: { cookie: cookie(admon) },
      payload: {
        ids: [ownCompany],
        action: "assign",
        payload: { propietarioId: sales.id },
      },
    });
    expect(readOnly.statusCode, readOnly.body).toBe(403);
  });
});
