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
import { withLegacyCommercialRows } from "./test/commercialFixtures.js";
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

const tag = `t005b2r-${randomUUID().slice(0, 8)}`;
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
    secret: "t005b2-reports-test-secret-with-enough-entropy",
    parseOptions: {},
  });
  await registerAuthRoutes(app);
  await app.ready();
}, 120_000);

afterEach(async () => {
  process.env.AUTH_SCOPE_V2 = "false";
  await pool.query("DELETE FROM activities WHERE titulo LIKE $1", [`${tag}-%`]);
  await pool.query("DELETE FROM tareas WHERE titulo LIKE $1", [`${tag}-%`]);
  await pool.query("DELETE FROM oportunidades WHERE nombre LIKE $1", [
    `${tag}-%`,
  ]);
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
    "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, 'T005B2 reports', $2)",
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
  importe: number,
): Promise<string> {
  const id = randomUUID();
  await withLegacyCommercialRows(pool, async (client) => {
    await client.query(
      `INSERT INTO oportunidades(id, nombre, pipeline_id, stage_id, propietario_id, importe)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        id,
        `${tag}-${label}`,
        pipeline.pipelineId,
        pipeline.stageId,
        ownerId,
        importe,
      ],
    );
  });
  return id;
}

async function createFixture() {
  const tenantId = await createTenant("a");
  const otherTenantId = await createTenant("b");
  const admin = await createUser(tenantId, "admin", "admin");
  const manager = await createUser(tenantId, "gerencial", "manager");
  const sales = await createUser(tenantId, "ventas", "sales", manager.id);
  const other = await createUser(tenantId, "ventas", "other");
  const otherTenant = await createUser(otherTenantId, "ventas", "cross");
  const admon = await createUser(tenantId, "admon", "admon");
  const pipeline = await createPipeline();
  const opportunityIds = {
    manager: await createOpportunity(pipeline, manager.id, "manager", 100),
    sales: await createOpportunity(pipeline, sales.id, "sales", 200),
    other: await createOpportunity(pipeline, other.id, "other", 800),
    cross: await createOpportunity(pipeline, otherTenant.id, "cross", 1600),
    unassigned: await createOpportunity(pipeline, null, "unassigned", 400),
  };
  return {
    tenantId,
    admin,
    manager,
    sales,
    other,
    otherTenant,
    admon,
    pipeline,
    opportunityIds,
  };
}

async function createTask(
  ownerId: string | null,
  label: string,
): Promise<void> {
  await pool.query(
    `INSERT INTO tareas(id, titulo, asignado_id, estado, prioridad)
     VALUES ($1, $2, $3, $4, 'media')`,
    [randomUUID(), `${tag}-${label}`, ownerId, tag],
  );
}

async function createActivity(
  opportunityId: string,
  authorId: string | null,
  label: string,
): Promise<void> {
  await pool.query(
    `INSERT INTO activities(id, tipo, titulo, entity_type, entity_id, user_id)
     VALUES ($1, 'nota', $2, 'oportunidad', $3, $4)`,
    [randomUUID(), `${tag}-${label}`, opportunityId, authorId],
  );
}

describe("T005B2 reportes operativos con AUTH_SCOPE_V2", () => {
  it("embudo reconcilia IDs e importes con el listado por rol y excluye cross-tenant", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { admin, manager, sales, admon, pipeline } = await createFixture();

    for (const [actor, total, valorTotal] of [
      [manager, 2, 300],
      [sales, 1, 200],
      [admon, 3, 1100],
      [admin, 4, 1500],
    ] as const) {
      const listed = await app.inject({
        method: "GET",
        url: `/api/oportunidades?limit=100&q=${tag}`,
        headers: { cookie: cookie(actor) },
      });
      expect(listed.statusCode, listed.body).toBe(200);
      const listBody = listed.json();
      expect(listBody.total).toBe(total);
      expect(
        listBody.data.reduce(
          (sum: number, row: any) => sum + (row.importe || 0),
          0,
        ),
      ).toBe(valorTotal);

      const response = await app.inject({
        method: "GET",
        url: `/api/reportes/embudo?pipelineId=${pipeline.pipelineId}`,
        headers: { cookie: cookie(actor) },
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().total).toBe(total);
      expect(response.json().valorTotal).toBe(valorTotal);
      expect(response.json().etapas[0].count).toBe(total);
      expect(response.body).not.toContain("1600");

      const scheduledEquivalent = await app.inject({
        method: "GET",
        url: `/api/reportes/funnel?pipelineId=${pipeline.pipelineId}&period=30d`,
        headers: { cookie: cookie(actor) },
      });
      expect(scheduledEquivalent.statusCode, scheduledEquivalent.body).toBe(
        200,
      );
      expect(scheduledEquivalent.json().summary?.totalEntered).toBe(total);
      expect(
        scheduledEquivalent
          .json()
          .stages.reduce((sum: number, row: any) => sum + row.entered, 0),
      ).toBe(total);
    }
  });

  it("mensual, vendedores, tareas y actividad usan la misma jerarquía sin unassigned indebido", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      admin,
      manager,
      sales,
      other,
      otherTenant,
      admon,
      opportunityIds,
      pipeline,
    } = await createFixture();
    for (const [owner, label] of [
      [manager, "manager"],
      [sales, "sales"],
      [other, "other"],
      [otherTenant, "cross"],
    ] as const) {
      await createTask(owner.id, label);
      await createActivity(opportunityIds[label], owner.id, label);
    }
    await createTask(null, "unassigned");
    await createActivity(opportunityIds.unassigned, null, "unassigned");

    for (const [actor, visible, assigned] of [
      [manager, 2, 2],
      [sales, 1, 1],
      [admon, 3, 3],
      [admin, 4, 3],
    ] as const) {
      const headers = { cookie: cookie(actor) };
      const mensual = await app.inject({
        method: "GET",
        url: `/api/reportes/mensual?meses=1&pipelineId=${pipeline.pipelineId}`,
        headers,
      });
      expect(mensual.statusCode, mensual.body).toBe(200);
      const currentMonth = new Date().toISOString().slice(0, 7);
      expect(
        mensual.json().serie.find((row: any) => row.mes === currentMonth)
          ?.count,
      ).toBe(visible);

      const vendedores = await app.inject({
        method: "GET",
        url: `/api/reportes/vendedores?pipelineId=${pipeline.pipelineId}`,
        headers,
      });
      expect(vendedores.statusCode, vendedores.body).toBe(200);
      expect(
        vendedores
          .json()
          .vendedores.reduce((sum: number, row: any) => sum + row.count, 0),
      ).toBe(assigned);
      expect(vendedores.body).not.toContain(otherTenant.id);

      const tareas = await app.inject({
        method: "GET",
        url: "/api/reportes/tareas",
        headers,
      });
      expect(tareas.statusCode, tareas.body).toBe(200);
      expect(
        tareas.json().porEstado.find((row: any) => row.estado === tag)?.count,
      ).toBe(visible);

      const actividad = await app.inject({
        method: "GET",
        url: "/api/reportes/actividad",
        headers,
      });
      expect(actividad.statusCode, actividad.body).toBe(200);
      const tagged = actividad
        .json()
        .recientes.filter((row: any) => row.titulo.startsWith(tag));
      expect(tagged).toHaveLength(visible);
      expect(
        tagged.some((row: any) => row.entityId === opportunityIds.cross),
      ).toBe(false);
    }
  });

  it("T012 aplica propietario a pantalla, exports y catálogo sin ampliar alcance", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      admin,
      manager,
      sales,
      other,
      admon,
      otherTenant,
      pipeline,
      opportunityIds,
    } = await createFixture();
    const filters = `pipelineId=${pipeline.pipelineId}&period=all&alcance=mio&propietarioId=${sales.id}`;
    const screen = await app.inject({
      method: "GET",
      url: `/api/reportes/embudo?${filters}`,
      headers: { cookie: cookie(manager) },
    });
    expect(screen.statusCode, screen.body).toBe(200);
    expect(screen.json().total).toBe(1);
    expect(screen.json().valorTotal).toBe(200);
    expect(screen.json().oportunidades.map((row: any) => row.id)).toEqual([
      opportunityIds.sales,
    ]);

    const scheduledEquivalent = await app.inject({
      method: "GET",
      url: `/api/reportes/funnel?${filters}`,
      headers: { cookie: cookie(manager) },
    });
    expect(scheduledEquivalent.statusCode, scheduledEquivalent.body).toBe(200);
    expect(scheduledEquivalent.json().summary.totalEntered).toBe(1);
    expect(scheduledEquivalent.json().summary.totalValue).toBe(200);
    expect(
      scheduledEquivalent.json().opportunities.map((row: any) => row.id),
    ).toEqual([opportunityIds.sales]);

    const csv = await app.inject({
      method: "GET",
      url: `/api/reportes/embudo/export?${filters}&format=csv`,
      headers: { cookie: cookie(manager) },
    });
    expect(csv.statusCode, csv.body).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.body).toContain(opportunityIds.sales);
    expect(csv.body).toContain("200");
    expect(csv.body).not.toContain(opportunityIds.other);

    const pdf = await app.inject({
      method: "GET",
      url: `/api/reportes/embudo/export?${filters}&format=pdf`,
      headers: { cookie: cookie(manager) },
    });
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers["content-type"]).toContain("application/pdf");
    expect(pdf.rawPayload.subarray(0, 4).toString()).toBe("%PDF");

    const opportunityCsv = await app.inject({
      method: "GET",
      url: `/api/oportunidades/export?q=${tag}-sales&pipelineId=${pipeline.pipelineId}&stageId=${pipeline.stageId}&alcance=mio&propietarioId=${sales.id}`,
      headers: { cookie: cookie(manager) },
    });
    expect(opportunityCsv.statusCode, opportunityCsv.body).toBe(200);
    expect(opportunityCsv.body).toContain(opportunityIds.sales);
    expect(opportunityCsv.body).not.toContain(`${tag}-manager`);
    expect(opportunityCsv.body).not.toContain(`${tag}-other`);

    const denied = await app.inject({
      method: "GET",
      url: `/api/reportes/embudo?pipelineId=${pipeline.pipelineId}&alcance=grupo&propietarioId=${other.id}`,
      headers: { cookie: cookie(sales) },
    });
    expect(denied.statusCode, denied.body).toBe(200);
    expect(denied.json().total).toBe(0);
    expect(denied.json().oportunidades).toEqual([]);

    const admonIndividual = await app.inject({
      method: "GET",
      url: `/api/reportes/embudo?pipelineId=${pipeline.pipelineId}&alcance=mio&propietarioId=${other.id}`,
      headers: { cookie: cookie(admon) },
    });
    expect(admonIndividual.json().total).toBe(1);
    expect(admonIndividual.json().valorTotal).toBe(800);

    for (const [actor, expected, excluded] of [
      [manager, [manager.id, sales.id], [other.id, otherTenant.id]],
      [sales, [sales.id], [manager.id, other.id]],
      [
        admon,
        [admin.id, manager.id, sales.id, other.id, admon.id],
        [otherTenant.id],
      ],
    ] as const) {
      const owners = await app.inject({
        method: "GET",
        url: "/api/reportes/propietarios",
        headers: { cookie: cookie(actor) },
      });
      expect(owners.statusCode, owners.body).toBe(200);
      const ids = owners.json().map((row: any) => row.id);
      for (const id of expected) expect(ids).toContain(id);
      for (const id of excluded) expect(ids).not.toContain(id);
    }
  });
});
