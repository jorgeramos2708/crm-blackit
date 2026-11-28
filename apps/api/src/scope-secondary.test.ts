import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import Fastify, { type FastifyInstance } from "fastify";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { pool } from "./test/setup.js";
import { withLegacyCommercialRows } from "./test/commercialFixtures.js";
import { registerAuthRoutes } from "./routes/index.js";
import { generateToken } from "./services/auth.js";

const storageMocks = vi.hoisted(() => ({
  putObject: vi.fn(),
  statObject: vi.fn(),
  getObject: vi.fn(),
  removeObject: vi.fn(),
}));

vi.mock("./services/storage.js", () => ({
  bucketName: () => "scope-test",
  storage: () => storageMocks,
}));

vi.mock("./services/queues.js", () => ({
  scheduleCampaignSend: vi.fn(),
  scheduleTaskDueReminder: vi.fn().mockResolvedValue(undefined),
  cancelJob: vi.fn().mockResolvedValue(undefined),
  getCampaignQueue: vi.fn().mockReturnValue({}),
  getTaskQueue: vi.fn().mockReturnValue({}),
  scheduleAction: vi.fn().mockResolvedValue(undefined),
}));

const tag = `t005b1-${randomUUID().slice(0, 8)}`;
const generatedBudgetIds = new Set<string>();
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
    secret: "t005b1-test-secret-with-enough-entropy",
    parseOptions: {},
  });
  await app.register(import("@fastify/multipart"), {
    limits: { fileSize: 25 * 1024 * 1024, files: 1 },
  });
  await registerAuthRoutes(app);
  await app.ready();
}, 120_000);

beforeEach(() => {
  storageMocks.putObject.mockReset().mockResolvedValue(undefined);
  storageMocks.statObject.mockReset().mockResolvedValue({
    size: 4,
    metaData: { "content-type": "text/plain" },
  });
  storageMocks.getObject.mockReset().mockResolvedValue(Readable.from(["data"]));
  storageMocks.removeObject.mockReset().mockResolvedValue(undefined);
});

afterEach(async () => {
  process.env.AUTH_SCOPE_V2 = "false";
  await pool.query("DELETE FROM archivos WHERE nombre LIKE $1", [`${tag}-%`]);
  await pool.query(
    "DELETE FROM activities WHERE titulo LIKE $1 OR descripcion LIKE $1",
    [`${tag}-%`],
  );
  if (generatedBudgetIds.size) {
    await pool.query("DELETE FROM presupuestos WHERE id = ANY($1::uuid[])", [
      [...generatedBudgetIds],
    ]);
    generatedBudgetIds.clear();
  }
  await pool.query(
    `DELETE FROM presupuestos
     WHERE folio LIKE $1
        OR oportunidad_id IN (SELECT id FROM oportunidades WHERE nombre LIKE $1)`,
    [`${tag}-%`],
  );
  await pool.query("DELETE FROM tareas WHERE titulo LIKE $1", [`${tag}-%`]);
  await pool.query("DELETE FROM contactos WHERE email LIKE $1", [
    `${tag}-%@test.local`,
  ]);
  await pool.query("DELETE FROM oportunidades WHERE nombre LIKE $1", [
    `${tag}-%`,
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

async function createTenant(label: string): Promise<string> {
  const id = randomUUID();
  await pool.query(
    "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, 'T005B1', $2)",
    [id, `${tag}-${label}-${id.slice(0, 6)}`],
  );
  return id;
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

function cookie(actor: Actor): string {
  return `token=${generateToken({
    id: actor.id,
    email: actor.email,
    name: actor.name,
    role: actor.role,
    v: 0,
  })}`;
}

async function createPipeline(): Promise<{
  pipelineId: string;
  stageId: string;
}> {
  const pipelineId = randomUUID();
  const stageId = randomUUID();
  await pool.query("INSERT INTO pipelines(id, nombre) VALUES ($1, $2)", [
    pipelineId,
    `${tag}-pipeline`,
  ]);
  await pool.query(
    "INSERT INTO pipeline_stages(id, pipeline_id, nombre) VALUES ($1, $2, 'Nuevo')",
    [stageId, pipelineId],
  );
  return { pipelineId, stageId };
}

async function createOpportunity(
  pipeline: { pipelineId: string; stageId: string },
  ownerId: string | null,
  label: string,
): Promise<string> {
  const id = randomUUID();
  await withLegacyCommercialRows(pool, async (client) => {
    await client.query(
      `INSERT INTO oportunidades(id, nombre, pipeline_id, stage_id, propietario_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [id, `${tag}-${label}`, pipeline.pipelineId, pipeline.stageId, ownerId],
    );
  });
  return id;
}

async function createTask(
  assigneeId: string | null,
  creatorId: string | null,
  label: string,
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO tareas(id, titulo, asignado_id, creado_por)
     VALUES ($1, $2, $3, $4)`,
    [id, `${tag}-${label}`, assigneeId, creatorId],
  );
  return id;
}

async function createBudget(
  opportunityId: string | null,
  label: string,
): Promise<string> {
  const id = randomUUID();
  await withLegacyCommercialRows(pool, async (client) => {
    await client.query(
      `INSERT INTO presupuestos(id, folio, oportunidad_id)
       VALUES ($1, $2, $3)`,
      [id, `${tag}-${label}`.slice(0, 30), opportunityId],
    );
  });
  return id;
}

async function postBudget(actor: Actor, opportunityId?: string | null) {
  const year = new Date().getFullYear();
  const sequence = `presupuestos_folio_seq_${year}`;
  await pool.query(`CREATE SEQUENCE IF NOT EXISTS ${sequence} START 1`);
  await pool.query(
    `SELECT setval($1::regclass,
       COALESCE((SELECT MAX(substring(folio from '[0-9]+$')::int)
                 FROM presupuestos WHERE folio LIKE $2), 0) + 1, false)`,
    [sequence, `COT-${year}-%`],
  );
  const response = await app.inject({
    method: "POST",
    url: "/api/presupuestos",
    headers: { cookie: cookie(actor) },
    payload: { oportunidadId: opportunityId, items: [] },
  });
  if (response.statusCode === 201) generatedBudgetIds.add(response.json().id);
  return response;
}

async function uploadFile(
  actor: Actor,
  entityType: string,
  entityId: string,
  label: string,
) {
  const boundary = `----scope-${randomUUID()}`;
  const payload = Buffer.from(
    [
      `--${boundary}\r\nContent-Disposition: form-data; name="entityType"\r\n\r\n${entityType}`,
      `--${boundary}\r\nContent-Disposition: form-data; name="entityId"\r\n\r\n${entityId}`,
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${tag}-${label}.txt"\r\nContent-Type: text/plain\r\n\r\ndata`,
      `--${boundary}--\r\n`,
    ].join("\r\n"),
  );
  return app.inject({
    method: "POST",
    url: "/api/archivos",
    headers: {
      cookie: cookie(actor),
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
    payload,
  });
}

async function importContacts(actor: Actor, csv: string) {
  const boundary = `----scope-${randomUUID()}`;
  const payload = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${tag}-contacts.csv"\r\nContent-Type: text/csv\r\n\r\n${csv}\r\n--${boundary}--\r\n`,
  );
  return app.inject({
    method: "POST",
    url: "/api/contactos/import",
    headers: {
      cookie: cookie(actor),
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
    payload,
  });
}

async function createContact(tenantId: string, label: string): Promise<string> {
  const id = randomUUID();
  await withLegacyCommercialRows(pool, async (client) => {
    await client.query(
      "INSERT INTO contactos(id, tenant_id, nombre, email) VALUES ($1, $2, $3, $4)",
      [id, tenantId, `${tag}-${label}`, `${tag}-${label}@test.local`],
    );
  });
  return id;
}

async function createCompany(label: string): Promise<string> {
  const id = randomUUID();
  await withLegacyCommercialRows(pool, async (client) => {
    await client.query("INSERT INTO companies(id, nombre) VALUES ($1, $2)", [
      id,
      `${tag}-${label}`,
    ]);
  });
  return id;
}

async function attachOpportunityCompany(
  opportunityId: string,
  tenantId: string,
  ownerId: string,
  label: string,
): Promise<string> {
  const companyId = randomUUID();
  await pool.query(
    "INSERT INTO companies(id, tenant_id, propietario_id, nombre) VALUES ($1, $2, $3, $4)",
    [companyId, tenantId, ownerId, `${tag}-${label}`],
  );
  await pool.query("UPDATE oportunidades SET empresa_id = $2 WHERE id = $1", [
    opportunityId,
    companyId,
  ]);
  return companyId;
}

async function createFile(
  entityType: string,
  entityId: string,
  uploaderId: string,
  label: string,
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO archivos(id, nombre, clave, entity_type, entity_id, user_id)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      id,
      `${tag}-${label}.txt`,
      `${tag}/${label}.txt`,
      entityType,
      entityId,
      uploaderId,
    ],
  );
  return id;
}

async function createActivity(
  entityType: string,
  entityId: string,
  authorId: string,
  label: string,
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO activities(id, tipo, titulo, entity_type, entity_id, user_id)
     VALUES ($1, 'nota', $2, $3, $4, $5)`,
    [id, `${tag}-${label}`, entityType, entityId, authorId],
  );
  return id;
}

async function createFixture() {
  const tenantId = await createTenant("a");
  const otherTenantId = await createTenant("b");
  const admin = await createUser(tenantId, "admin", "admin");
  const admon = await createUser(tenantId, "admon", "admon");
  const manager = await createUser(tenantId, "gerencial", "manager-a");
  const sales = await createUser(tenantId, "ventas", "sales-a", manager.id);
  const otherManager = await createUser(tenantId, "gerencial", "manager-b");
  const otherSales = await createUser(
    tenantId,
    "ventas",
    "sales-b",
    otherManager.id,
  );
  const cross = await createUser(otherTenantId, "ventas", "cross");
  const pipeline = await createPipeline();
  const own = await createOpportunity(pipeline, manager.id, "manager");
  const descendant = await createOpportunity(pipeline, sales.id, "descendant");
  const otherBranch = await createOpportunity(
    pipeline,
    otherSales.id,
    "other-branch",
  );
  const crossTenant = await createOpportunity(
    pipeline,
    cross.id,
    "cross-tenant",
  );
  const unassigned = await createOpportunity(pipeline, null, "unassigned");
  return {
    tenantId,
    otherTenantId,
    admin,
    admon,
    manager,
    sales,
    otherManager,
    otherSales,
    cross,
    pipeline,
    own,
    descendant,
    otherBranch,
    crossTenant,
    unassigned,
  };
}

describe("T005B1 tareas", () => {
  it("lista por asignadoId con subárbol, sin cross-branch, cross-tenant ni unassigned", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { manager, sales, otherSales, cross } = await createFixture();
    const own = await createTask(manager.id, manager.id, "own");
    const descendant = await createTask(sales.id, manager.id, "descendant");
    await createTask(otherSales.id, manager.id, "other-branch");
    await createTask(cross.id, manager.id, "cross-tenant");
    await createTask(null, manager.id, "unassigned");

    const response = await app.inject({
      method: "GET",
      url: "/api/tareas?limit=100&alcance=equipo",
      headers: { cookie: cookie(manager) },
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().total).toBe(2);
    expect(
      response
        .json()
        .data.map((row: any) => row.id)
        .sort(),
    ).toEqual([own, descendant].sort());
  });

  it("alta resuelve asignadoId en servidor y rechaza Admon o asignados fuera de alcance", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { admin, admon, manager, sales, otherSales, cross } =
      await createFixture();

    const assigned = await app.inject({
      method: "POST",
      url: "/api/tareas",
      headers: { cookie: cookie(manager) },
      payload: { titulo: `${tag}-created`, asignadoId: sales.id },
    });
    expect(assigned.statusCode, assigned.body).toBe(201);
    expect(assigned.json().asignadoId).toBe(sales.id);

    const own = await app.inject({
      method: "POST",
      url: "/api/tareas",
      headers: { cookie: cookie(sales) },
      payload: { titulo: `${tag}-sales-own`, asignadoId: otherSales.id },
    });
    expect(own.statusCode, own.body).toBe(201);
    expect(own.json().asignadoId).toBe(sales.id);

    for (const [actor, asignadoId] of [
      [manager, otherSales.id],
      [manager, cross.id],
      [admin, cross.id],
    ] as const) {
      const denied = await app.inject({
        method: "POST",
        url: "/api/tareas",
        headers: { cookie: cookie(actor) },
        payload: { titulo: `${tag}-denied`, asignadoId },
      });
      expect(denied.statusCode, denied.body).toBe(403);
    }

    const readOnly = await app.inject({
      method: "POST",
      url: "/api/tareas",
      headers: { cookie: cookie(admon) },
      payload: { titulo: `${tag}-admon` },
    });
    expect(readOnly.statusCode, readOnly.body).toBe(403);
  });

  it("update exige tarea y nuevo asignado dentro de alcance y bloquea Admon", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { admin, admon, manager, sales, otherSales, cross } =
      await createFixture();
    const descendant = await createTask(sales.id, manager.id, "descendant");
    const otherBranch = await createTask(
      otherSales.id,
      manager.id,
      "other-branch",
    );
    const crossTenant = await createTask(cross.id, manager.id, "cross-tenant");
    const unassigned = await createTask(null, manager.id, "unassigned");

    const updated = await app.inject({
      method: "PUT",
      url: `/api/tareas/${descendant}`,
      headers: { cookie: cookie(manager) },
      payload: { titulo: `${tag}-updated` },
    });
    expect(updated.statusCode, updated.body).toBe(200);

    for (const [actor, id, asignadoId, expected] of [
      [manager, descendant, otherSales.id, 403],
      [manager, descendant, cross.id, 403],
      [sales, descendant, manager.id, 403],
      [manager, otherBranch, undefined, 404],
      [manager, crossTenant, undefined, 404],
      [manager, unassigned, undefined, 404],
      [admin, crossTenant, undefined, 404],
      [admon, descendant, undefined, 403],
    ] as const) {
      const denied = await app.inject({
        method: "PUT",
        url: `/api/tareas/${id}`,
        headers: { cookie: cookie(actor) },
        payload:
          asignadoId === undefined
            ? { titulo: `${tag}-forbidden` }
            : { asignadoId },
      });
      expect(denied.statusCode, denied.body).toBe(expected);
    }

    const legacy = await app.inject({
      method: "PUT",
      url: `/api/tareas/${unassigned}`,
      headers: { cookie: cookie(admin) },
      payload: { titulo: `${tag}-admin-unassigned` },
    });
    expect(legacy.statusCode, legacy.body).toBe(200);
    expect(
      (
        await pool.query("SELECT titulo FROM tareas WHERE id = $1", [
          otherBranch,
        ])
      ).rows[0].titulo,
    ).toBe(`${tag}-other-branch`);
  });

  it("delete queda restringido a Admin y nunca cruza tenant", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { admin, admon, manager, sales, otherSales, cross } =
      await createFixture();
    const descendant = await createTask(sales.id, manager.id, "descendant");
    const otherBranch = await createTask(
      otherSales.id,
      manager.id,
      "other-branch",
    );
    const crossTenant = await createTask(cross.id, manager.id, "cross-tenant");
    const unassigned = await createTask(null, manager.id, "unassigned");

    for (const actor of [manager, sales, admon]) {
      const denied = await app.inject({
        method: "DELETE",
        url: `/api/tareas/${descendant}`,
        headers: { cookie: cookie(actor) },
      });
      expect(denied.statusCode, denied.body).toBe(403);
    }
    expect(
      (await pool.query("SELECT 1 FROM tareas WHERE id = $1", [descendant]))
        .rowCount,
    ).toBe(1);

    const crossDelete = await app.inject({
      method: "DELETE",
      url: `/api/tareas/${crossTenant}`,
      headers: { cookie: cookie(admin) },
    });
    expect(crossDelete.statusCode, crossDelete.body).toBe(404);

    for (const id of [otherBranch, unassigned]) {
      const deleted = await app.inject({
        method: "DELETE",
        url: `/api/tareas/${id}`,
        headers: { cookie: cookie(admin) },
      });
      expect(deleted.statusCode, deleted.body).toBe(200);
      expect(
        (await pool.query("SELECT 1 FROM tareas WHERE id = $1", [id])).rowCount,
      ).toBe(0);
    }
  });

  it("bulk filtra cada ID, valida assign y aplica capacidades por rol", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { admin, admon, manager, sales, otherSales, cross } =
      await createFixture();
    const descendant = await createTask(sales.id, manager.id, "descendant");
    const otherBranch = await createTask(
      otherSales.id,
      manager.id,
      "other-branch",
    );
    const crossTenant = await createTask(cross.id, manager.id, "cross-tenant");
    const unassigned = await createTask(null, manager.id, "unassigned");

    const changed = await app.inject({
      method: "POST",
      url: "/api/tareas/bulk",
      headers: { cookie: cookie(manager) },
      payload: {
        ids: [descendant, otherBranch, crossTenant, unassigned],
        action: "change_state",
        payload: { estado: "en_progreso" },
      },
    });
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json().succeeded).toEqual([descendant]);
    expect(
      changed
        .json()
        .failed.map((row: any) => row.id)
        .sort(),
    ).toEqual([otherBranch, crossTenant, unassigned].sort());

    const invalidAssign = await app.inject({
      method: "POST",
      url: "/api/tareas/bulk",
      headers: { cookie: cookie(manager) },
      payload: {
        ids: [descendant],
        action: "assign",
        payload: { asignadoId: otherSales.id },
      },
    });
    expect(invalidAssign.json().succeeded).toEqual([]);
    expect(invalidAssign.json().failed).toHaveLength(1);

    for (const actor of [sales, admon]) {
      const denied = await app.inject({
        method: "POST",
        url: "/api/tareas/bulk",
        headers: { cookie: cookie(actor) },
        payload: {
          ids: [descendant],
          action: "change_state",
          payload: { estado: "completada" },
        },
      });
      expect(denied.statusCode, denied.body).toBe(403);
    }

    const managerDelete = await app.inject({
      method: "POST",
      url: "/api/tareas/bulk",
      headers: { cookie: cookie(manager) },
      payload: { ids: [descendant], action: "delete", payload: {} },
    });
    expect(managerDelete.statusCode, managerDelete.body).toBe(403);

    const adminDelete = await app.inject({
      method: "POST",
      url: "/api/tareas/bulk",
      headers: { cookie: cookie(admin) },
      payload: {
        ids: [otherBranch, crossTenant],
        action: "delete",
        payload: {},
      },
    });
    expect(adminDelete.statusCode, adminDelete.body).toBe(200);
    expect(adminDelete.json().succeeded).toEqual([otherBranch]);
    expect(adminDelete.json().failed.map((row: any) => row.id)).toEqual([
      crossTenant,
    ]);
  });

  it("detalle reutiliza el alcance por rol y reserva unassigned a Admin", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { admin, admon, manager, sales, otherSales, cross } =
      await createFixture();
    const descendant = await createTask(sales.id, manager.id, "descendant");
    const otherBranch = await createTask(
      otherSales.id,
      manager.id,
      "other-branch",
    );
    const crossTenant = await createTask(cross.id, manager.id, "cross-tenant");
    const unassigned = await createTask(null, manager.id, "unassigned");

    for (const [actor, id] of [
      [manager, descendant],
      [admon, otherBranch],
      [admin, unassigned],
    ] as const) {
      const allowed = await app.inject({
        method: "GET",
        url: `/api/tareas/${id}`,
        headers: { cookie: cookie(actor) },
      });
      expect(allowed.statusCode, allowed.body).toBe(200);
      expect(allowed.json().id).toBe(id);
    }

    for (const [actor, id] of [
      [manager, otherBranch],
      [manager, crossTenant],
      [manager, unassigned],
      [admon, crossTenant],
      [admon, unassigned],
      [admin, crossTenant],
    ] as const) {
      const denied = await app.inject({
        method: "GET",
        url: `/api/tareas/${id}`,
        headers: { cookie: cookie(actor) },
      });
      expect(denied.statusCode, denied.body).toBe(404);
    }
  });
});

describe("T005B1 presupuestos", () => {
  it("list/detail heredan la oportunidad visible y dejan legado sin padre sólo a Admin", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      admin,
      admon,
      manager,
      own,
      descendant,
      otherBranch,
      crossTenant,
      unassigned,
    } = await createFixture();
    const visible = await createBudget(descendant, "visible");
    const ownBudget = await createBudget(own, "own");
    const other = await createBudget(otherBranch, "other");
    const cross = await createBudget(crossTenant, "cross");
    const orphan = await createBudget(unassigned, "unassigned-parent");
    const legacy = await createBudget(null, "legacy");

    for (const [actor, expected] of [
      [manager, [visible, ownBudget]],
      [admon, [visible, ownBudget, other]],
      [admin, [visible, ownBudget, other, orphan, legacy]],
    ] as const) {
      const response = await app.inject({
        method: "GET",
        url: "/api/presupuestos?limit=100",
        headers: { cookie: cookie(actor) },
      });
      expect(response.statusCode, response.body).toBe(200);
      const ids = response
        .json()
        .filter((row: any) => row.folio.startsWith(tag))
        .map((row: any) => row.id)
        .sort();
      expect(ids).toEqual([...expected].sort());
      expect(ids).not.toContain(cross);
    }

    for (const [actor, id] of [
      [manager, visible],
      [admon, other],
      [admin, legacy],
      [admin, orphan],
    ] as const) {
      const allowed = await app.inject({
        method: "GET",
        url: `/api/presupuestos/${id}`,
        headers: { cookie: cookie(actor) },
      });
      expect(allowed.statusCode, allowed.body).toBe(200);
    }

    for (const [actor, id] of [
      [manager, other],
      [manager, cross],
      [manager, orphan],
      [manager, legacy],
      [admon, legacy],
      [admin, cross],
    ] as const) {
      const denied = await app.inject({
        method: "GET",
        url: `/api/presupuestos/${id}`,
        headers: { cookie: cookie(actor) },
      });
      expect(denied.statusCode, denied.body).toBe(404);
    }
  });

  it("detalle no expande contactos/companies fuera de su autorización legada", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { admin, manager, descendant, otherTenantId } = await createFixture();
    const crossContactId = await createContact(otherTenantId, "quote-cross");
    const sameContactId = await createContact(admin.tenantId, "quote-same");
    const companyId = await createCompany("quote-company");
    const budgetId = await createBudget(descendant, "relations");
    await pool.query(
      "UPDATE presupuestos SET contacto_id = $1, empresa_id = $2 WHERE id = $3",
      [crossContactId, companyId, budgetId],
    );

    const managerView = await app.inject({
      method: "GET",
      url: `/api/presupuestos/${budgetId}`,
      headers: { cookie: cookie(manager) },
    });
    expect(managerView.statusCode, managerView.body).toBe(200);
    expect(managerView.json().contacto).toBeNull();
    expect(managerView.json().empresa).toBeNull();

    const adminView = await app.inject({
      method: "GET",
      url: `/api/presupuestos/${budgetId}`,
      headers: { cookie: cookie(admin) },
    });
    expect(adminView.statusCode, adminView.body).toBe(200);
    expect(adminView.json().contacto).toBeNull();
    expect(adminView.json().empresa?.id).toBe(companyId);

    await pool.query("UPDATE presupuestos SET contacto_id = $1 WHERE id = $2", [
      sameContactId,
      budgetId,
    ]);
    const sameTenant = await app.inject({
      method: "GET",
      url: `/api/presupuestos/${budgetId}`,
      headers: { cookie: cookie(admin) },
    });
    expect(sameTenant.statusCode, sameTenant.body).toBe(200);
    expect(sameTenant.json().contacto?.id).toBe(sameContactId);
  });

  it("create valida la oportunidad destino y reserva legado sin padre a Admin", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      admin,
      admon,
      manager,
      descendant,
      otherBranch,
      crossTenant,
      unassigned,
    } = await createFixture();
    await attachOpportunityCompany(
      descendant,
      manager.tenantId,
      manager.id,
      "quote-create-company",
    );

    const allowed = await postBudget(manager, descendant);
    expect(allowed.statusCode, allowed.body).toBe(201);
    expect(allowed.json().oportunidadId).toBe(descendant);

    for (const [actor, opportunityId, expected] of [
      [manager, otherBranch, 404],
      [manager, crossTenant, 404],
      [manager, unassigned, 404],
      [manager, null, 400],
      [admon, descendant, 403],
      [admin, crossTenant, 404],
    ] as const) {
      const denied = await postBudget(actor, opportunityId);
      expect(denied.statusCode, denied.body).toBe(expected);
    }

    const unresolvedParent = await postBudget(admin, unassigned);
    expect(unresolvedParent.statusCode, unresolvedParent.body).toBe(409);
    expect(unresolvedParent.json().code).toBe("PARENT_RELATION_CONFLICT");
    const missingParent = await postBudget(admin, null);
    expect(missingParent.statusCode, missingParent.body).toBe(400);
    expect(missingParent.json().code).toBe("OPPORTUNITY_REQUIRED");
  });

  it("update exige cotización actual y oportunidad destino dentro de alcance", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      admin,
      admon,
      manager,
      descendant,
      otherBranch,
      crossTenant,
      unassigned,
    } = await createFixture();
    const visible = await createBudget(descendant, "visible");
    const other = await createBudget(otherBranch, "other");
    const cross = await createBudget(crossTenant, "cross");
    const orphan = await createBudget(unassigned, "orphan");
    const legacy = await createBudget(null, "legacy");
    await attachOpportunityCompany(
      descendant,
      manager.tenantId,
      manager.id,
      "quote-update-company",
    );

    const updated = await app.inject({
      method: "PUT",
      url: `/api/presupuestos/${visible}`,
      headers: { cookie: cookie(manager) },
      payload: { notas: `${tag}-updated` },
    });
    expect(updated.statusCode, updated.body).toBe(200);

    for (const [actor, id, opportunityId, expected] of [
      [manager, other, undefined, 404],
      [manager, cross, undefined, 404],
      [manager, orphan, undefined, 404],
      [manager, legacy, undefined, 404],
      [admon, visible, undefined, 403],
      [manager, visible, otherBranch, 400],
      [manager, visible, crossTenant, 400],
      [manager, visible, unassigned, 400],
      [manager, visible, null, 400],
      [admin, cross, undefined, 404],
      [admin, visible, crossTenant, 400],
    ] as const) {
      const denied = await app.inject({
        method: "PUT",
        url: `/api/presupuestos/${id}`,
        headers: { cookie: cookie(actor) },
        payload:
          opportunityId === undefined
            ? { notas: `${tag}-forbidden` }
            : { oportunidadId: opportunityId },
      });
      expect(denied.statusCode, denied.body).toBe(expected);
    }

    const allowedLegacy = await app.inject({
      method: "PUT",
      url: `/api/presupuestos/${legacy}`,
      headers: { cookie: cookie(admin) },
      payload: { notas: `${tag}-admin-legacy` },
    });
    expect(allowedLegacy.statusCode, allowedLegacy.body).toBe(200);
    const adminUnlink = await app.inject({
      method: "PUT",
      url: `/api/presupuestos/${visible}`,
      headers: { cookie: cookie(admin) },
      payload: { oportunidadId: null },
    });
    expect(adminUnlink.statusCode, adminUnlink.body).toBe(400);
    expect(adminUnlink.json().code).toBe("RELATION_CONFLICT");
  });

  it("delete queda restringido a Admin y al mismo padre visible", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      admin,
      admon,
      manager,
      sales,
      descendant,
      otherBranch,
      crossTenant,
      unassigned,
    } = await createFixture();
    const visible = await createBudget(descendant, "visible");
    const other = await createBudget(otherBranch, "other");
    const cross = await createBudget(crossTenant, "cross");
    const orphan = await createBudget(unassigned, "orphan");
    const legacy = await createBudget(null, "legacy");

    for (const actor of [manager, sales, admon]) {
      const denied = await app.inject({
        method: "DELETE",
        url: `/api/presupuestos/${visible}`,
        headers: { cookie: cookie(actor) },
      });
      expect(denied.statusCode, denied.body).toBe(403);
    }
    expect(
      (await pool.query("SELECT 1 FROM presupuestos WHERE id = $1", [visible]))
        .rowCount,
    ).toBe(1);

    const crossDelete = await app.inject({
      method: "DELETE",
      url: `/api/presupuestos/${cross}`,
      headers: { cookie: cookie(admin) },
    });
    expect(crossDelete.statusCode, crossDelete.body).toBe(404);

    for (const id of [other, orphan, legacy]) {
      const deleted = await app.inject({
        method: "DELETE",
        url: `/api/presupuestos/${id}`,
        headers: { cookie: cookie(admin) },
      });
      expect(deleted.statusCode, deleted.body).toBe(200);
      expect(
        (await pool.query("SELECT 1 FROM presupuestos WHERE id = $1", [id]))
          .rowCount,
      ).toBe(0);
    }
  });
});

describe("T005B1 archivos", () => {
  it("list exige una entidad padre visible, incluido legado Admin-only", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      admin,
      admon,
      manager,
      sales,
      descendant,
      otherBranch,
      crossTenant,
      unassigned,
      otherTenantId,
    } = await createFixture();
    await createFile("oportunidad", descendant, sales.id, "visible");
    await createFile("oportunidad", otherBranch, sales.id, "other");
    await createFile("oportunidad", crossTenant, sales.id, "cross");
    await createFile("oportunidad", unassigned, sales.id, "unassigned");
    const contactId = await createContact(manager.tenantId, "contact");
    const crossContactId = await createContact(otherTenantId, "cross-contact");
    const companyId = await createCompany("company");
    await createFile("contacto", contactId, admin.id, "contact");
    await createFile("contacto", crossContactId, admin.id, "cross-contact");
    await createFile("empresa", companyId, admin.id, "company");

    for (const [actor, entityId, expected] of [
      [manager, descendant, 200],
      [manager, otherBranch, 404],
      [manager, crossTenant, 404],
      [manager, unassigned, 404],
      [admon, otherBranch, 200],
      [admon, unassigned, 404],
      [admin, unassigned, 200],
      [admin, crossTenant, 404],
    ] as const) {
      const response = await app.inject({
        method: "GET",
        url: `/api/archivos?entityType=oportunidad&entityId=${entityId}`,
        headers: { cookie: cookie(actor) },
      });
      expect(response.statusCode, response.body).toBe(expected);
      if (expected === 200) expect(response.json()).toHaveLength(1);
    }

    for (const [actor, entityType, entityId, expected] of [
      [admin, "contacto", contactId, 200],
      [admin, "contacto", crossContactId, 404],
      [admin, "empresa", companyId, 200],
      [manager, "contacto", contactId, 404],
      [admon, "contacto", contactId, 404],
      [admon, "empresa", companyId, 404],
    ] as const) {
      const response = await app.inject({
        method: "GET",
        url: `/api/archivos?entityType=${entityType}&entityId=${entityId}`,
        headers: { cookie: cookie(actor) },
      });
      expect(response.statusCode, response.body).toBe(expected);
    }
  });

  it("upload valida rol y padre antes de escribir en storage", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      admin,
      admon,
      manager,
      descendant,
      otherBranch,
      crossTenant,
      unassigned,
    } = await createFixture();
    const contactId = await createContact(manager.tenantId, "contact-upload");
    const companyId = await createCompany("company-upload");

    const allowed = await uploadFile(
      manager,
      "oportunidad",
      descendant,
      "allowed",
    );
    expect(allowed.statusCode, allowed.body).toBe(201);
    expect(allowed.json().entityId).toBe(descendant);

    for (const [actor, entityType, entityId, expected] of [
      [manager, "oportunidad", otherBranch, 404],
      [manager, "oportunidad", crossTenant, 404],
      [manager, "oportunidad", unassigned, 404],
      [admon, "oportunidad", descendant, 403],
      [manager, "contacto", contactId, 404],
      [admin, "oportunidad", crossTenant, 404],
    ] as const) {
      const denied = await uploadFile(actor, entityType, entityId, "denied");
      expect(denied.statusCode, denied.body).toBe(expected);
    }

    for (const [entityType, entityId] of [
      ["oportunidad", unassigned],
      ["contacto", contactId],
      ["empresa", companyId],
    ] as const) {
      const legacy = await uploadFile(admin, entityType, entityId, "admin");
      expect(legacy.statusCode, legacy.body).toBe(201);
    }
    expect(storageMocks.putObject).toHaveBeenCalledTimes(4);
  });

  it("delete exige Admin y padre visible antes de borrar storage", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      admin,
      admon,
      manager,
      sales,
      descendant,
      otherBranch,
      crossTenant,
      unassigned,
    } = await createFixture();
    const visible = await createFile(
      "oportunidad",
      descendant,
      manager.id,
      "visible",
    );
    const other = await createFile(
      "oportunidad",
      otherBranch,
      manager.id,
      "other",
    );
    const cross = await createFile(
      "oportunidad",
      crossTenant,
      admin.id,
      "cross",
    );
    const orphan = await createFile(
      "oportunidad",
      unassigned,
      admin.id,
      "orphan",
    );

    for (const actor of [manager, sales, admon]) {
      const denied = await app.inject({
        method: "DELETE",
        url: `/api/archivos/${visible}`,
        headers: { cookie: cookie(actor) },
      });
      expect(denied.statusCode, denied.body).toBe(403);
    }
    expect(
      (await pool.query("SELECT 1 FROM archivos WHERE id = $1", [visible]))
        .rowCount,
    ).toBe(1);
    expect(storageMocks.removeObject).not.toHaveBeenCalled();

    const crossDelete = await app.inject({
      method: "DELETE",
      url: `/api/archivos/${cross}`,
      headers: { cookie: cookie(admin) },
    });
    expect(crossDelete.statusCode, crossDelete.body).toBe(404);
    expect(storageMocks.removeObject).not.toHaveBeenCalled();

    for (const id of [other, orphan]) {
      const deleted = await app.inject({
        method: "DELETE",
        url: `/api/archivos/${id}`,
        headers: { cookie: cookie(admin) },
      });
      expect(deleted.statusCode, deleted.body).toBe(200);
      expect(
        (await pool.query("SELECT 1 FROM archivos WHERE id = $1", [id]))
          .rowCount,
      ).toBe(0);
    }
    expect(storageMocks.removeObject).toHaveBeenCalledTimes(2);
  });

  it("download usa exactamente el alcance del padre y no el uploader", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      admin,
      admon,
      manager,
      sales,
      otherSales,
      descendant,
      otherBranch,
      crossTenant,
      unassigned,
    } = await createFixture();
    const visible = await createFile(
      "oportunidad",
      descendant,
      otherSales.id,
      "visible",
    );
    const other = await createFile(
      "oportunidad",
      otherBranch,
      manager.id,
      "other",
    );
    const cross = await createFile(
      "oportunidad",
      crossTenant,
      admin.id,
      "cross",
    );
    const orphan = await createFile(
      "oportunidad",
      unassigned,
      sales.id,
      "unassigned",
    );

    for (const [actor, id, expected] of [
      [manager, visible, 200],
      [manager, other, 404],
      [admon, other, 200],
      [admon, orphan, 404],
      [admin, orphan, 200],
      [admin, cross, 404],
    ] as const) {
      const response = await app.inject({
        method: "GET",
        url: `/api/archivos/${id}/download`,
        headers: { cookie: cookie(actor) },
      });
      expect(response.statusCode, response.body).toBe(expected);
      if (expected === 200)
        expect(response.headers["content-length"]).toBe("4");
    }
    expect(storageMocks.statObject).toHaveBeenCalledTimes(3);
    expect(storageMocks.getObject).toHaveBeenCalledTimes(3);
  });
});

describe("T005B1 importación de contactos", () => {
  it("aplica obligatorios por fila y nunca deduplica/actualiza un email de otro tenant", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { admin, manager, otherTenantId } = await createFixture();
    const crossContactId = await createContact(otherTenantId, "shared");
    const sharedEmail = `${tag}-shared@test.local`;

    const denied = await importContacts(
      manager,
      `nombre,email\n${tag}-denied,${tag}-denied@test.local`,
    );
    expect(denied.statusCode, denied.body).toBe(200);
    expect(denied.json()).toMatchObject({ created: 0, totalErrors: 1 });
    const company = await app.inject({
      method: "POST",
      url: "/api/companies",
      headers: { cookie: cookie(admin) },
      payload: { nombre: `${tag}-import-company` },
    });
    expect(company.statusCode, company.body).toBe(201);

    const response = await importContacts(
      admin,
      [
        "nombre,cargo,empresaId,email,telefono",
        `${tag}-must-not-cross,CTO,${company.json().id},${sharedEmail},+525512345678`,
      ].join("\n"),
    );
    expect(response.statusCode, response.body).toBe(200);
    const created = response.json().created as number;
    expect(response.json().updated).toBe(0);
    expect(created + response.json().totalErrors).toBe(1);
    expect(
      (
        await pool.query("SELECT nombre FROM contactos WHERE id = $1", [
          crossContactId,
        ])
      ).rows[0].nombre,
    ).toBe(`${tag}-shared`);
    expect(
      (
        await pool.query(
          "SELECT 1 FROM contactos WHERE email = $1 AND tenant_id = $2",
          [sharedEmail, admin.tenantId],
        )
      ).rowCount,
    ).toBe(created);
  });
});

describe("T005B1 comentarios y actividades", () => {
  it("comentar reutiliza el alcance del padre y no concede edición a Admon", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      admin,
      admon,
      manager,
      sales,
      otherSales,
      descendant,
      otherBranch,
      crossTenant,
      unassigned,
    } = await createFixture();
    const visibleTask = await createTask(sales.id, manager.id, "visible-task");
    const otherTask = await createTask(otherSales.id, manager.id, "other-task");
    const visibleBudget = await createBudget(descendant, "visible-budget");
    const otherBudget = await createBudget(otherBranch, "other-budget");
    const legacyBudget = await createBudget(null, "legacy-budget");
    const comment = (
      actor: Actor,
      entityType: string,
      entityId: string,
      label: string,
    ) =>
      app.inject({
        method: "POST",
        url: "/api/activities",
        headers: { cookie: cookie(actor) },
        payload: {
          titulo: `${tag}-${label}`,
          descripcion: "comentario",
          entityType,
          entityId,
        },
      });

    for (const [actor, entityType, entityId, label] of [
      [manager, "oportunidad", descendant, "opp-visible"],
      [admon, "oportunidad", otherBranch, "opp-admon"],
      [manager, "tarea", visibleTask, "task-visible"],
      [admon, "tarea", otherTask, "task-admon"],
      [manager, "presupuesto", visibleBudget, "budget-visible"],
      [admon, "presupuesto", otherBudget, "budget-admon"],
      [admin, "presupuesto", legacyBudget, "budget-legacy"],
    ] as const) {
      const allowed = await comment(actor, entityType, entityId, label);
      expect(allowed.statusCode, allowed.body).toBe(201);
      expect(allowed.json().entityType).toBe(entityType);
      expect(allowed.json().entityId).toBe(entityId);
      expect(allowed.json().userId).toBe(actor.id);
    }
    expect(
      (
        await pool.query("SELECT nombre FROM oportunidades WHERE id = $1", [
          otherBranch,
        ])
      ).rows[0].nombre,
    ).toBe(`${tag}-other-branch`);

    for (const [actor, entityType, entityId] of [
      [manager, "oportunidad", otherBranch],
      [manager, "oportunidad", crossTenant],
      [manager, "oportunidad", unassigned],
      [sales, "oportunidad", otherBranch],
      [admon, "oportunidad", unassigned],
      [admin, "oportunidad", crossTenant],
      [manager, "tarea", otherTask],
      [manager, "presupuesto", otherBudget],
      [manager, "presupuesto", legacyBudget],
    ] as const) {
      const denied = await comment(actor, entityType, entityId, "denied");
      expect(denied.statusCode, denied.body).toBe(404);
    }
  });

  it("list aplica el alcance de cada entidad y protege notas personales", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      admin,
      admon,
      manager,
      sales,
      otherSales,
      cross,
      descendant,
      otherBranch,
      crossTenant,
      unassigned,
    } = await createFixture();
    const visible = await createActivity(
      "oportunidad",
      descendant,
      sales.id,
      "visible",
    );
    const other = await createActivity(
      "oportunidad",
      otherBranch,
      otherSales.id,
      "other",
    );
    await createActivity("oportunidad", crossTenant, cross.id, "cross");
    const orphan = await createActivity(
      "oportunidad",
      unassigned,
      admin.id,
      "orphan",
    );
    const managerNote = await createActivity(
      "nota",
      manager.id,
      manager.id,
      "manager-note",
    );
    const otherNote = await createActivity(
      "nota",
      otherSales.id,
      otherSales.id,
      "other-note",
    );
    const admonNote = await createActivity(
      "nota",
      admon.id,
      admon.id,
      "admon-note",
    );
    await createActivity("nota", cross.id, cross.id, "cross-note");

    for (const [actor, expected] of [
      [manager, [visible, managerNote]],
      [admon, [visible, other, admonNote]],
      [admin, [visible, other, orphan, managerNote, otherNote, admonNote]],
    ] as const) {
      const response = await app.inject({
        method: "GET",
        url: "/api/activities?limit=100",
        headers: { cookie: cookie(actor) },
      });
      expect(response.statusCode, response.body).toBe(200);
      const rows = response.json().data;
      const ids = rows
        .filter((row: any) => row.titulo.startsWith(tag))
        .map((row: any) => row.id)
        .sort();
      expect(ids).toEqual([...expected].sort());
      expect(response.json().total).toBe(rows.length);
    }

    const filtered = await app.inject({
      method: "GET",
      url: `/api/activities?entityType=oportunidad&entityId=${otherBranch}`,
      headers: { cookie: cookie(manager) },
    });
    expect(filtered.statusCode, filtered.body).toBe(200);
    expect(filtered.json()).toEqual({ data: [], total: 0 });
  });

  it("Admon comenta contactos y empresas visibles; Gerencial/Ventas quedan limitados a su alcance", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { admin, admon, manager, sales, otherSales } = await createFixture();
    const contactId = randomUUID();
    const companyId = randomUUID();
    await withLegacyCommercialRows(pool, async (client) => {
      await client.query(
        `INSERT INTO contactos(id, tenant_id, propietario_id, nombre, email)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          contactId,
          admin.tenantId,
          sales.id,
          `${tag}-owned-contact`,
          `${tag}-owned-contact@test.local`,
        ],
      );
      await client.query(
        `INSERT INTO companies(id, tenant_id, propietario_id, nombre)
         VALUES ($1, $2, $3, $4)`,
        [companyId, admin.tenantId, otherSales.id, `${tag}-owned-company`],
      );
    });
    const comment = (actor: Actor, entityType: string, entityId: string) =>
      app.inject({
        method: "POST",
        url: "/api/activities",
        headers: { cookie: cookie(actor) },
        payload: {
          titulo: "Comentario",
          descripcion: `${tag}-scoped-comment`,
          entityType,
          entityId,
        },
      });

    for (const [actor, entityType, entityId] of [
      [admon, "contacto", contactId],
      [admon, "empresa", companyId],
      [manager, "contacto", contactId],
      [sales, "contacto", contactId],
      [admin, "empresa", companyId],
    ] as const) {
      const response = await comment(actor, entityType, entityId);
      expect(response.statusCode, response.body).toBe(201);
      expect(response.json().userId).toBe(actor.id);
    }
    for (const [actor, entityType, entityId] of [
      [manager, "empresa", companyId],
      [sales, "empresa", companyId],
    ] as const) {
      const response = await comment(actor, entityType, entityId);
      expect(response.statusCode, response.body).toBe(404);
    }

    const list = await app.inject({
      method: "GET",
      url: `/api/activities?entityType=contacto&entityId=${contactId}`,
      headers: { cookie: cookie(admon) },
    });
    expect(list.statusCode, list.body).toBe(200);
    const tagged = list
      .json()
      .data.filter((row: any) => row.descripcion === `${tag}-scoped-comment`);
    expect(tagged).toHaveLength(3);
    expect(
      tagged.find((row: any) => row.userId === admon.id)?.autorNombre,
    ).toBe(admon.name);
    expect(tagged.every((row: any) => row.entityId === contactId)).toBe(true);
  });

  it("contactos/companies sin owner sólo admiten comentarios Admin y OFF conserva el comportamiento legado", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      admin,
      admon,
      manager,
      sales,
      otherSales,
      otherBranch,
      otherTenantId,
    } = await createFixture();
    const contactId = await createContact(admin.tenantId, "comment-contact");
    const crossContactId = await createContact(otherTenantId, "comment-cross");
    const companyId = await createCompany("comment-company");
    const comment = (actor: Actor, entityType: string, entityId: string) =>
      app.inject({
        method: "POST",
        url: "/api/activities",
        headers: { cookie: cookie(actor) },
        payload: {
          titulo: `${tag}-legacy-comment`,
          entityType,
          entityId,
        },
      });

    for (const [entityType, entityId] of [
      ["contacto", contactId],
      ["empresa", companyId],
    ] as const) {
      const allowed = await comment(admin, entityType, entityId);
      expect(allowed.statusCode, allowed.body).toBe(201);
      for (const actor of [manager, admon]) {
        const denied = await comment(actor, entityType, entityId);
        expect(denied.statusCode, denied.body).toBe(404);
      }
    }
    const cross = await comment(admin, "contacto", crossContactId);
    expect(cross.statusCode, cross.body).toBe(404);

    process.env.AUTH_SCOPE_V2 = "false";
    const task = await app.inject({
      method: "POST",
      url: "/api/tareas",
      headers: { cookie: cookie(sales) },
      payload: { titulo: `${tag}-off-task`, asignadoId: otherSales.id },
    });
    expect(task.statusCode, task.body).toBe(201);
    expect(task.json().asignadoId).toBe(otherSales.id);

    await attachOpportunityCompany(
      otherBranch,
      manager.tenantId,
      manager.id,
      "off-quote-company",
    );
    const budget = await postBudget(manager, otherBranch);
    expect(budget.statusCode, budget.body).toBe(201);
    const file = await createFile(
      "oportunidad",
      otherBranch,
      manager.id,
      "off-file",
    );
    const files = await app.inject({
      method: "GET",
      url: `/api/archivos?entityType=oportunidad&entityId=${otherBranch}`,
      headers: { cookie: cookie(manager) },
    });
    expect(files.statusCode, files.body).toBe(200);
    expect(files.json().map((row: any) => row.id)).toContain(file);

    const note = await comment(manager, "oportunidad", otherBranch);
    expect(note.statusCode, note.body).toBe(201);
    expect(note.json().entityType).toBe("nota");
    expect(note.json().entityId).toBe(manager.id);

    const importCompany = await app.inject({
      method: "POST",
      url: "/api/companies",
      headers: { cookie: cookie(manager) },
      payload: { nombre: `${tag}-off-import-company` },
    });
    expect(importCompany.statusCode, importCompany.body).toBe(201);
    const imported = await importContacts(
      manager,
      [
        "nombre,cargo,empresaId,email,telefono",
        `${tag}-off-import,CTO,${importCompany.json().id},${tag}-off-import@test.local,+525512345678`,
      ].join("\n"),
    );
    expect(imported.statusCode, imported.body).toBe(200);
    expect(imported.json().created).toBe(1);
  });
});
