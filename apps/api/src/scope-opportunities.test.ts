import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { pool } from "./test/setup.js";
import { withLegacyCommercialRows } from "./test/commercialFixtures.js";
import { registerAuthRoutes } from "./routes/index.js";
import { generateToken } from "./services/auth.js";

const tag = `t005o-${randomUUID().slice(0, 8)}`;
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
    secret: "t005-test-secret-with-enough-entropy",
    parseOptions: {},
  });
  await registerAuthRoutes(app);
  await app.ready();
}, 120_000);

afterEach(async () => {
  process.env.AUTH_SCOPE_V2 = "false";
  await pool.query("DELETE FROM activities WHERE titulo LIKE $1", [`${tag}-%`]);
  await pool.query("DELETE FROM oportunidades WHERE nombre LIKE $1", [
    `${tag}-%`,
  ]);
  await pool.query("DELETE FROM companies WHERE nombre LIKE $1", [`${tag}-%`]);
  await pool.query("DELETE FROM pipelines WHERE nombre LIKE $1", [`${tag}-%`]);
  await pool.query(
    "DELETE FROM equipo_miembros WHERE equipo_id IN (SELECT id FROM equipos WHERE nombre LIKE $1)",
    [`${tag}-%`],
  );
  await pool.query("DELETE FROM equipos WHERE nombre LIKE $1", [`${tag}-%`]);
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
    "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, 'T005', $2)",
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

async function createCompanyForOwner(
  owner: Actor,
  label: string,
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    "INSERT INTO companies(id, tenant_id, propietario_id, nombre) VALUES ($1, $2, $3, $4)",
    [id, owner.tenantId, owner.id, `${tag}-${label}`],
  );
  return id;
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

async function addToLegacyTeam(
  label: string,
  actorIds: string[],
): Promise<void> {
  const teamId = randomUUID();
  await pool.query("INSERT INTO equipos(id, nombre) VALUES ($1, $2)", [
    teamId,
    `${tag}-${label}`,
  ]);
  for (const actorId of actorIds) {
    await pool.query(
      "INSERT INTO equipo_miembros(equipo_id, user_id) VALUES ($1, $2)",
      [teamId, actorId],
    );
  }
}

async function createVisibilityFixture() {
  const tenantId = await createTenant("a");
  const otherTenantId = await createTenant("b");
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
  const otherManagerOpp = await createOpportunity(
    pipeline,
    otherManager.id,
    "other-manager",
  );
  const otherSalesOpp = await createOpportunity(
    pipeline,
    otherSales.id,
    "other-sales",
  );
  const crossTenantOpp = await createOpportunity(
    pipeline,
    cross.id,
    "cross-tenant",
  );
  const unassigned = await createOpportunity(pipeline, null, "unassigned");
  return {
    tenantId,
    otherTenantId,
    manager,
    sales,
    otherManager,
    otherSales,
    cross,
    pipeline,
    own,
    descendant,
    otherManagerOpp,
    otherSalesOpp,
    crossTenantOpp,
    unassigned,
  };
}

describe("T005A oportunidades con AUTH_SCOPE_V2", () => {
  it("Gerencial lista solo su propio subárbol y no registros cross-branch, cross-tenant o sin owner", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { manager, own, descendant } = await createVisibilityFixture();

    const response = await app.inject({
      method: "GET",
      url: "/api/oportunidades?limit=100&alcance=equipo",
      headers: { cookie: cookie(manager) },
    });

    expect(response.statusCode, response.body).toBe(200);
    const body = response.json();
    expect(body.total).toBe(2);
    expect(body.data.map((row: any) => row.id).sort()).toEqual(
      [own, descendant].sort(),
    );
  });

  it("Ventas lista solo lo propio aunque alcance=equipo incluya otras ramas y tenants", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { sales, otherSales, cross, descendant } =
      await createVisibilityFixture();
    await addToLegacyTeam("legacy-team", [sales.id, otherSales.id, cross.id]);

    const response = await app.inject({
      method: "GET",
      url: "/api/oportunidades?limit=100&alcance=equipo",
      headers: { cookie: cookie(sales) },
    });

    expect(response.statusCode, response.body).toBe(200);
    const body = response.json();
    expect(body.total).toBe(1);
    expect(body.data.map((row: any) => row.id)).toEqual([descendant]);
  });

  it("detalle permite la rama propia y oculta cross-branch, cross-tenant y unassigned", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      manager,
      sales,
      own,
      descendant,
      otherSalesOpp,
      crossTenantOpp,
      unassigned,
    } = await createVisibilityFixture();

    const allowed = await app.inject({
      method: "GET",
      url: `/api/oportunidades/${descendant}`,
      headers: { cookie: cookie(manager) },
    });
    expect(allowed.statusCode, allowed.body).toBe(200);

    for (const [actor, id] of [
      [manager, otherSalesOpp],
      [manager, crossTenantOpp],
      [manager, unassigned],
      [sales, own],
      [sales, otherSalesOpp],
    ] as const) {
      const denied = await app.inject({
        method: "GET",
        url: `/api/oportunidades/${id}`,
        headers: { cookie: cookie(actor) },
      });
      expect(denied.statusCode, denied.body).toBe(404);
    }
  });

  it("Admin y Admon comparten tenant, pero solo Admin accede a unassigned", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { tenantId, unassigned, crossTenantOpp } =
      await createVisibilityFixture();
    const admin = await createUser(tenantId, "admin", "admin");
    const admon = await createUser(tenantId, "admon", "admon");

    for (const [actor, total] of [
      [admin, 5],
      [admon, 4],
    ] as const) {
      const response = await app.inject({
        method: "GET",
        url: `/api/oportunidades?limit=100&q=${tag}`,
        headers: { cookie: cookie(actor) },
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().total).toBe(total);
    }

    const legacy = await app.inject({
      method: "GET",
      url: `/api/oportunidades/${unassigned}`,
      headers: { cookie: cookie(admin) },
    });
    expect(legacy.statusCode, legacy.body).toBe(200);

    for (const [actor, id] of [
      [admon, unassigned],
      [admin, crossTenantOpp],
      [admon, crossTenantOpp],
    ] as const) {
      const denied = await app.inject({
        method: "GET",
        url: `/api/oportunidades/${id}`,
        headers: { cookie: cookie(actor) },
      });
      expect(denied.statusCode, denied.body).toBe(404);
    }
  });

  it("export aplica exactamente el alcance de Gerencial y Ventas", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { manager, sales } = await createVisibilityFixture();

    for (const [actor, visible, hidden] of [
      [
        manager,
        ["manager", "descendant"],
        ["other-manager", "other-sales", "cross-tenant", "unassigned"],
      ],
      [
        sales,
        ["descendant"],
        [
          "manager",
          "other-manager",
          "other-sales",
          "cross-tenant",
          "unassigned",
        ],
      ],
    ] as const) {
      const response = await app.inject({
        method: "GET",
        url: "/api/oportunidades/export?alcance=equipo",
        headers: { cookie: cookie(actor) },
      });
      expect(response.statusCode, response.body).toBe(200);
      for (const label of visible) {
        expect(response.body).toContain(`${tag}-${label}`);
      }
      for (const label of hidden) {
        expect(response.body).not.toContain(`${tag}-${label}`);
      }
    }
  });

  it("create valida asignación por rama y Ventas siempre queda como propietario", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { tenantId, manager, sales, otherSales, cross, pipeline } =
      await createVisibilityFixture();
    const admon = await createUser(tenantId, "admon", "admon-create");
    const managerCompany = await createCompanyForOwner(
      manager,
      "create-manager-company",
    );
    const salesCompany = await createCompanyForOwner(
      sales,
      "create-sales-company",
    );

    const assigned = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(manager) },
      payload: {
        nombre: `${tag}-created-descendant`,
        pipelineId: pipeline.pipelineId,
        stageId: pipeline.stageId,
        propietarioId: sales.id,
        empresaId: managerCompany,
      },
    });
    expect(assigned.statusCode, assigned.body).toBe(201);
    expect(assigned.json().propietarioId).toBe(sales.id);

    for (const ownerId of [otherSales.id, cross.id]) {
      const denied = await app.inject({
        method: "POST",
        url: "/api/oportunidades",
        headers: { cookie: cookie(manager) },
        payload: {
          nombre: `${tag}-create-denied-${ownerId}`,
          pipelineId: pipeline.pipelineId,
          stageId: pipeline.stageId,
          propietarioId: ownerId,
          empresaId: managerCompany,
        },
      });
      expect(denied.statusCode, denied.body).toBe(403);
    }

    const own = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(sales) },
      payload: {
        nombre: `${tag}-created-sales`,
        pipelineId: pipeline.pipelineId,
        stageId: pipeline.stageId,
        propietarioId: otherSales.id,
        empresaId: salesCompany,
      },
    });
    expect(own.statusCode, own.body).toBe(201);
    expect(own.json().propietarioId).toBe(sales.id);

    const readOnly = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(admon) },
      payload: {
        nombre: `${tag}-created-admon`,
        pipelineId: pipeline.pipelineId,
        stageId: pipeline.stageId,
        empresaId: managerCompany,
      },
    });
    expect(readOnly.statusCode, readOnly.body).toBe(403);
  });

  it("update exige recurso y nuevo owner dentro de alcance, sin escrituras Admon", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      tenantId,
      manager,
      sales,
      otherSales,
      cross,
      descendant,
      otherSalesOpp,
      crossTenantOpp,
    } = await createVisibilityFixture();
    const admin = await createUser(tenantId, "admin", "admin-update");
    const admon = await createUser(tenantId, "admon", "admon-update");

    const updated = await app.inject({
      method: "PUT",
      url: `/api/oportunidades/${descendant}`,
      headers: { cookie: cookie(manager) },
      payload: { nombre: `${tag}-updated-descendant` },
    });
    expect(updated.statusCode, updated.body).toBe(200);

    for (const [actor, id, ownerId, expected] of [
      [manager, descendant, otherSales.id, 403],
      [sales, descendant, otherSales.id, 403],
      [manager, otherSalesOpp, undefined, 404],
      [sales, otherSalesOpp, undefined, 404],
      [admon, descendant, undefined, 403],
      [admin, crossTenantOpp, undefined, 404],
      [admin, otherSalesOpp, cross.id, 403],
    ] as const) {
      const response = await app.inject({
        method: "PUT",
        url: `/api/oportunidades/${id}`,
        headers: { cookie: cookie(actor) },
        payload:
          ownerId === undefined
            ? { nombre: `${tag}-forbidden-update` }
            : { propietarioId: ownerId },
      });
      expect(response.statusCode, response.body).toBe(expected);
    }

    const assignedByAdmin = await app.inject({
      method: "PUT",
      url: `/api/oportunidades/${otherSalesOpp}`,
      headers: { cookie: cookie(admin) },
      payload: { propietarioId: sales.id },
    });
    expect(assignedByAdmin.statusCode, assignedByAdmin.body).toBe(200);
    expect(assignedByAdmin.json().propietarioId).toBe(sales.id);
  });

  it("delete queda restringido a Admin y nunca cruza tenant", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      tenantId,
      manager,
      sales,
      descendant,
      otherSalesOpp,
      crossTenantOpp,
      unassigned,
    } = await createVisibilityFixture();
    const admin = await createUser(tenantId, "admin", "admin-delete");
    const admon = await createUser(tenantId, "admon", "admon-delete");

    for (const actor of [manager, sales, admon]) {
      const denied = await app.inject({
        method: "DELETE",
        url: `/api/oportunidades/${descendant}`,
        headers: { cookie: cookie(actor) },
      });
      expect(denied.statusCode, denied.body).toBe(403);
    }
    expect(
      (
        await pool.query("SELECT 1 FROM oportunidades WHERE id = $1", [
          descendant,
        ])
      ).rowCount,
    ).toBe(1);

    const cross = await app.inject({
      method: "DELETE",
      url: `/api/oportunidades/${crossTenantOpp}`,
      headers: { cookie: cookie(admin) },
    });
    expect(cross.statusCode, cross.body).toBe(404);

    for (const id of [otherSalesOpp, unassigned]) {
      const deleted = await app.inject({
        method: "DELETE",
        url: `/api/oportunidades/${id}`,
        headers: { cookie: cookie(admin) },
      });
      expect(deleted.statusCode, deleted.body).toBe(200);
      expect(
        (await pool.query("SELECT 1 FROM oportunidades WHERE id = $1", [id]))
          .rowCount,
      ).toBe(0);
    }
  });

  it("bulk limita cada ID al subárbol y respeta las capacidades por rol", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      tenantId,
      manager,
      sales,
      otherSales,
      descendant,
      otherSalesOpp,
      crossTenantOpp,
      unassigned,
      pipeline,
    } = await createVisibilityFixture();
    const admin = await createUser(tenantId, "admin", "admin-bulk");
    const admon = await createUser(tenantId, "admon", "admon-bulk");
    const nextStage = randomUUID();
    await pool.query(
      "INSERT INTO pipeline_stages(id, pipeline_id, nombre, orden) VALUES ($1, $2, 'Contactado', 2)",
      [nextStage, pipeline.pipelineId],
    );

    const changed = await app.inject({
      method: "POST",
      url: "/api/oportunidades/bulk",
      headers: { cookie: cookie(manager) },
      payload: {
        ids: [descendant, otherSalesOpp, crossTenantOpp, unassigned],
        action: "change_stage",
        payload: { stageId: nextStage },
      },
    });
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json().succeeded).toEqual([descendant]);
    expect(
      changed
        .json()
        .failed.map((row: any) => row.id)
        .sort(),
    ).toEqual([otherSalesOpp, crossTenantOpp, unassigned].sort());

    const invalidAssign = await app.inject({
      method: "POST",
      url: "/api/oportunidades/bulk",
      headers: { cookie: cookie(manager) },
      payload: {
        ids: [descendant],
        action: "assign",
        payload: { propietarioId: otherSales.id },
      },
    });
    expect(invalidAssign.json().succeeded).toEqual([]);
    expect(invalidAssign.json().failed).toHaveLength(1);

    const validAssign = await app.inject({
      method: "POST",
      url: "/api/oportunidades/bulk",
      headers: { cookie: cookie(manager) },
      payload: {
        ids: [descendant],
        action: "assign",
        payload: { propietarioId: manager.id },
      },
    });
    expect(validAssign.json().succeeded).toEqual([descendant]);

    for (const actor of [sales, admon]) {
      const denied = await app.inject({
        method: "POST",
        url: "/api/oportunidades/bulk",
        headers: { cookie: cookie(actor) },
        payload: {
          ids: [descendant],
          action: "change_stage",
          payload: { stageId: nextStage },
        },
      });
      expect(denied.statusCode, denied.body).toBe(403);
    }

    const managerDelete = await app.inject({
      method: "POST",
      url: "/api/oportunidades/bulk",
      headers: { cookie: cookie(manager) },
      payload: { ids: [descendant], action: "delete", payload: {} },
    });
    expect(managerDelete.statusCode, managerDelete.body).toBe(403);

    const adminDelete = await app.inject({
      method: "POST",
      url: "/api/oportunidades/bulk",
      headers: { cookie: cookie(admin) },
      payload: {
        ids: [otherSalesOpp, crossTenantOpp],
        action: "delete",
        payload: {},
      },
    });
    expect(adminDelete.statusCode, adminDelete.body).toBe(200);
    expect(adminDelete.json().succeeded).toEqual([otherSalesOpp]);
    expect(adminDelete.json().failed.map((row: any) => row.id)).toEqual([
      crossTenantOpp,
    ]);
  });

  it("timeline revalida la oportunidad visible y conserva compatibilidad OFF", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { tenantId, manager, otherSales, otherSalesOpp } =
      await createVisibilityFixture();
    const admin = await createUser(tenantId, "admin", "admin-timeline");
    await pool.query(
      `INSERT INTO activities(tipo, titulo, descripcion, entity_type, entity_id, user_id)
       VALUES ('nota', $1, 'secreto', 'oportunidad', $2, $3)`,
      [`${tag}-timeline`, otherSalesOpp, otherSales.id],
    );

    const denied = await app.inject({
      method: "GET",
      url: `/api/oportunidades/${otherSalesOpp}/timeline`,
      headers: { cookie: cookie(manager) },
    });
    expect(denied.statusCode, denied.body).toBe(404);

    const allowed = await app.inject({
      method: "GET",
      url: `/api/oportunidades/${otherSalesOpp}/timeline`,
      headers: { cookie: cookie(admin) },
    });
    expect(allowed.statusCode, allowed.body).toBe(200);
    expect(allowed.json()).toHaveLength(1);

    process.env.AUTH_SCOPE_V2 = "false";
    const legacy = await app.inject({
      method: "GET",
      url: `/api/oportunidades/${otherSalesOpp}/timeline`,
      headers: { cookie: cookie(manager) },
    });
    expect(legacy.statusCode, legacy.body).toBe(200);
    expect(legacy.json()).toHaveLength(1);
  });

  it("querystring mio y equipo solo reduce el alcance resuelto en servidor", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { tenantId, manager, own, pipeline } =
      await createVisibilityFixture();
    const admin = await createUser(tenantId, "admin", "admin-scope-query");
    const adminOwn = await createOpportunity(pipeline, admin.id, "admin-own");

    const ownOnly = await app.inject({
      method: "GET",
      url: "/api/oportunidades?limit=100&alcance=mio",
      headers: { cookie: cookie(manager) },
    });
    expect(ownOnly.statusCode, ownOnly.body).toBe(200);
    expect(ownOnly.json().total).toBe(1);
    expect(ownOnly.json().data.map((row: any) => row.id)).toEqual([own]);

    const adminTeam = await app.inject({
      method: "GET",
      url: "/api/oportunidades?limit=100&alcance=equipo",
      headers: { cookie: cookie(admin) },
    });
    expect(adminTeam.statusCode, adminTeam.body).toBe(200);
    expect(adminTeam.json().total).toBe(1);
    expect(adminTeam.json().data.map((row: any) => row.id)).toEqual([adminOwn]);
  });

  it("filtra por propietarioId sin ampliar el alcance resuelto en servidor", async () => {
    process.env.AUTH_SCOPE_V2 = "false";
    const { manager, sales, otherSales, own, descendant } =
      await createVisibilityFixture();

    const legacy = await app.inject({
      method: "GET",
      url: `/api/oportunidades?limit=100&q=${tag}&propietarioId=${manager.id}`,
      headers: { cookie: cookie(manager) },
    });
    expect(legacy.statusCode, legacy.body).toBe(200);
    expect(legacy.json().total).toBe(1);
    expect(legacy.json().data.map((row: any) => row.id)).toEqual([own]);

    const legacyOther = await app.inject({
      method: "GET",
      url: `/api/oportunidades?limit=100&q=${tag}&propietarioId=${sales.id}`,
      headers: { cookie: cookie(manager) },
    });
    expect(legacyOther.json().data.map((row: any) => row.id)).toEqual([
      descendant,
    ]);

    process.env.AUTH_SCOPE_V2 = "true";
    const scoped = await app.inject({
      method: "GET",
      url: `/api/oportunidades?limit=100&q=${tag}&propietarioId=${sales.id}`,
      headers: { cookie: cookie(manager) },
    });
    expect(scoped.statusCode, scoped.body).toBe(200);
    expect(scoped.json().data.map((row: any) => row.id)).toEqual([descendant]);

    const outside = await app.inject({
      method: "GET",
      url: `/api/oportunidades?limit=100&q=${tag}&propietarioId=${otherSales.id}`,
      headers: { cookie: cookie(manager) },
    });
    expect(outside.statusCode, outside.body).toBe(200);
    expect(outside.json().data).toEqual([]);
  });

  it("AUTH_SCOPE_V2=false conserva list/detail/export/create legados", async () => {
    process.env.AUTH_SCOPE_V2 = "false";
    const { manager, sales, otherSalesOpp, pipeline } =
      await createVisibilityFixture();

    const list = await app.inject({
      method: "GET",
      url: `/api/oportunidades?limit=100&q=${tag}`,
      headers: { cookie: cookie(manager) },
    });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json().total).toBe(6);

    const detail = await app.inject({
      method: "GET",
      url: `/api/oportunidades/${otherSalesOpp}`,
      headers: { cookie: cookie(manager) },
    });
    expect(detail.statusCode, detail.body).toBe(200);

    const exported = await app.inject({
      method: "GET",
      url: "/api/oportunidades/export?alcance=equipo",
      headers: { cookie: cookie(manager) },
    });
    expect(exported.statusCode, exported.body).toBe(200);
    for (const label of ["other-sales", "cross-tenant", "unassigned"]) {
      expect(exported.body).toContain(`${tag}-${label}`);
    }

    const managerCompany = await createCompanyForOwner(
      manager,
      "legacy-create-company",
    );
    const created = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(manager) },
      payload: {
        nombre: `${tag}-legacy-create`,
        pipelineId: pipeline.pipelineId,
        stageId: pipeline.stageId,
        propietarioId: sales.id,
        empresaId: managerCompany,
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json().propietarioId).toBe(manager.id);
  });
});
