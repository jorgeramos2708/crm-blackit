import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { pool } from "./test/setup.js";
import { registerAuthRoutes } from "./routes/index.js";
import { generateToken } from "./services/auth.js";
import {
  evaluateCondition,
  executeAction,
} from "./services/automatizaciones.js";

const tag = `t010-${randomUUID().slice(0, 8)}`;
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
    secret: "t010-pipeline-test-secret-with-enough-entropy",
    parseOptions: {},
  });
  await registerAuthRoutes(app);
  await app.ready();
}, 120_000);

afterEach(async () => {
  process.env.AUTH_SCOPE_V2 = "false";
  await pool.query(
    "DELETE FROM activities WHERE titulo LIKE $1 OR user_id IN (SELECT id FROM users WHERE email LIKE $2)",
    [`${tag}-%`, `${tag}-%@test.local`],
  );
  await pool.query("DELETE FROM oportunidades WHERE nombre LIKE $1", [
    `${tag}-%`,
  ]);
  await pool.query("DELETE FROM companies WHERE nombre LIKE $1", [`${tag}-%`]);
  await pool.query(
    `DELETE FROM activities
     WHERE metadata->>'source' = 'pipeline_transition'
       AND (
         metadata->>'oldStageId' IN (SELECT id::text FROM pipeline_stages WHERE pipeline_id IN (SELECT id FROM pipelines WHERE nombre LIKE $1))
         OR metadata->>'newStageId' IN (SELECT id::text FROM pipeline_stages WHERE pipeline_id IN (SELECT id FROM pipelines WHERE nombre LIKE $1))
       )`,
    [`${tag}-%`],
  );
  await pool
    .query(
      "DELETE FROM pipeline_stage_migration_map WHERE pipeline_id IN (SELECT id FROM pipelines WHERE nombre LIKE $1)",
      [`${tag}-%`],
    )
    .catch(() => {});
  await pool.query(
    "DELETE FROM pipeline_stages WHERE pipeline_id IN (SELECT id FROM pipelines WHERE nombre LIKE $1)",
    [`${tag}-%`],
  );
  await pool.query("DELETE FROM pipelines WHERE nombre LIKE $1", [`${tag}-%`]);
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

function cookie(actor: Actor): string {
  return `token=${generateToken({
    id: actor.id,
    email: actor.email,
    name: actor.name,
    role: actor.role,
    v: 0,
  })}`;
}

async function createActor(role = "admin", label = role): Promise<Actor> {
  const tenantId = randomUUID();
  const actor: Actor = {
    id: randomUUID(),
    email: `${tag}-${label}-${randomUUID().slice(0, 6)}@test.local`,
    name: label,
    role,
    tenantId,
  };
  await pool.query(
    "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, 'T010', $2)",
    [tenantId, `${tag}-${label}-${tenantId.slice(0, 6)}`],
  );
  await pool.query(
    `INSERT INTO users(id, email, password_hash, name, role, tenant_id)
     VALUES ($1, $2, 'unused', $3, $4, $5)`,
    [actor.id, actor.email, actor.name, role, tenantId],
  );
  return actor;
}

async function createPipeline(label = "pipeline"): Promise<string> {
  const id = randomUUID();
  await pool.query("INSERT INTO pipelines(id, nombre) VALUES ($1, $2)", [
    id,
    `${tag}-${label}`,
  ]);
  return id;
}

async function createStage(
  pipelineId: string,
  input: {
    key: string;
    nombre?: string;
    outcome?: "open" | "won" | "lost";
    orden: number;
    esInicial?: boolean;
    probabilidad?: number;
    activo?: boolean;
  },
): Promise<string> {
  const id = randomUUID();
  const outcome = input.outcome ?? "open";
  await pool.query(
    `INSERT INTO pipeline_stages(
       id, pipeline_id, nombre, key, outcome, orden, es_inicial, es_final,
       probabilidad, activo
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      id,
      pipelineId,
      input.nombre ?? input.key,
      input.key,
      outcome,
      input.orden,
      input.esInicial ?? false,
      outcome !== "open",
      input.probabilidad ??
        (outcome === "won" ? 100 : outcome === "lost" ? 0 : 50),
      input.activo ?? true,
    ],
  );
  return id;
}

async function createCompany(actor: Actor, label = "company"): Promise<string> {
  const id = randomUUID();
  await pool.query(
    "INSERT INTO companies(id, tenant_id, propietario_id, nombre) VALUES ($1, $2, $3, $4)",
    [
      id,
      actor.tenantId,
      actor.id,
      `${tag}-${label}-${randomUUID().slice(0, 6)}`,
    ],
  );
  return id;
}

async function createOpportunity(
  actor: Actor,
  pipelineId: string,
  stageId: string,
  label = "opportunity",
): Promise<string> {
  const id = randomUUID();
  const companyId = await createCompany(actor, label);
  await pool.query(
    `INSERT INTO oportunidades(
       id, nombre, pipeline_id, stage_id, empresa_id, propietario_id,
       importe, importe_manual, estado_cierre, es_principal
     ) VALUES ($1, $2, $3, $4, $5, $6, 100, 100, 'abierto', true)`,
    [id, `${tag}-${label}`, pipelineId, stageId, companyId, actor.id],
  );
  return id;
}

describe("T010 pipeline stages CRUD y transiciones", () => {
  it("crea y renombra sin cambiar key/outcome, rechaza duplicados y limita roles", async () => {
    process.env.AUTH_SCOPE_V2 = "false";
    const admin = await createActor("admin");
    const pipelineId = await createPipeline("crud");
    const renamedPipeline = await app.inject({
      method: "PUT",
      url: `/api/pipelines/${pipelineId}`,
      headers: { cookie: cookie(admin) },
      payload: { nombre: `${tag}-crud-renombrado`, descripcion: "T010" },
    });
    expect(renamedPipeline.statusCode, renamedPipeline.body).toBe(200);
    expect(renamedPipeline.json()).toMatchObject({
      id: pipelineId,
      nombre: `${tag}-crud-renombrado`,
      descripcion: "T010",
    });
    await createStage(pipelineId, {
      key: "nuevo",
      nombre: "Nuevo",
      orden: 1,
      esInicial: true,
    });

    const created = await app.inject({
      method: "POST",
      url: "/api/pipeline-stages",
      headers: { cookie: cookie(admin) },
      payload: {
        pipelineId,
        nombre: "Seguimiento",
        key: "seguimiento",
        outcome: "open",
        orden: 2,
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json()).toMatchObject({
      key: "seguimiento",
      outcome: "open",
      activo: true,
      esFinal: false,
    });
    const stageId = created.json().id;

    const immutable = await app.inject({
      method: "PUT",
      url: `/api/pipeline-stages/${stageId}`,
      headers: { cookie: cookie(admin) },
      payload: { key: "otra_key", outcome: "won" },
    });
    expect(immutable.statusCode, immutable.body).toBe(400);
    expect(immutable.json().code).toBe("IMMUTABLE_KEY");

    const renamed = await app.inject({
      method: "PUT",
      url: `/api/pipeline-stages/${stageId}`,
      headers: { cookie: cookie(admin) },
      payload: { nombre: "Seguimiento renovado", color: "#112233" },
    });
    expect(renamed.statusCode, renamed.body).toBe(200);
    expect(renamed.json()).toMatchObject({
      nombre: "Seguimiento renovado",
      key: "seguimiento",
      outcome: "open",
      color: "#112233",
    });

    for (const [payload, code] of [
      [
        { pipelineId, nombre: "Otra", key: "seguimiento", orden: 3 },
        "STAGE_KEY_CONFLICT",
      ],
      [
        { pipelineId, nombre: "Otra", key: "otra", orden: 2 },
        "STAGE_ORDER_CONFLICT",
      ],
    ] as const) {
      const duplicate = await app.inject({
        method: "POST",
        url: "/api/pipeline-stages",
        headers: { cookie: cookie(admin) },
        payload,
      });
      expect(duplicate.statusCode, duplicate.body).toBe(409);
      expect(duplicate.json().code).toBe(code);
    }

    for (const role of ["gerencial", "ventas", "admon"]) {
      const actor = await createActor(role, `forbidden-${role}`);
      const denied = await app.inject({
        method: "POST",
        url: "/api/pipeline-stages",
        headers: { cookie: cookie(actor) },
        payload: { pipelineId, nombre: "No", key: `no_${role}`, orden: 4 },
      });
      expect(denied.statusCode, denied.body).toBe(403);
    }
    const superadmin = await createActor("superadmin", "super");
    const allowed = await app.inject({
      method: "POST",
      url: "/api/pipeline-stages",
      headers: { cookie: cookie(superadmin) },
      payload: {
        pipelineId,
        nombre: "Admin extra",
        key: "admin_extra",
        orden: 5,
      },
    });
    expect(allowed.statusCode, allowed.body).toBe(201);
  });

  it("reordena atómicamente sin cambiar identidad y rechaza etapas cruzadas", async () => {
    const admin = await createActor("admin", "reorder");
    const pipelineId = await createPipeline("reorder");
    const otherPipelineId = await createPipeline("reorder-other");
    const first = await createStage(pipelineId, {
      key: "nuevo",
      orden: 1,
      esInicial: true,
    });
    const second = await createStage(pipelineId, { key: "todo", orden: 2 });
    const third = await createStage(pipelineId, {
      key: "cierre",
      outcome: "won",
      orden: 3,
    });
    const cross = await createStage(otherPipelineId, {
      key: "nuevo",
      orden: 1,
      esInicial: true,
    });

    const response = await app.inject({
      method: "PUT",
      url: `/api/pipelines/${pipelineId}/stages/reorder`,
      headers: { cookie: cookie(admin) },
      payload: { stageIds: [third, first, second] },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().map((row: any) => row.id)).toEqual([
      third,
      first,
      second,
    ]);
    expect(response.json().map((row: any) => row.orden)).toEqual([1, 2, 3]);
    expect(response.json().map((row: any) => row.key)).toEqual([
      "cierre",
      "nuevo",
      "todo",
    ]);
    expect(response.json()[0]).toMatchObject({ outcome: "won", esFinal: true });

    for (const stageIds of [
      [first, first, second],
      [first, second, cross],
    ]) {
      const denied = await app.inject({
        method: "PUT",
        url: `/api/pipelines/${pipelineId}/stages/reorder`,
        headers: { cookie: cookie(admin) },
        payload: { stageIds },
      });
      expect(denied.statusCode, denied.body).toBe(400);
    }
    expect(
      (
        await pool.query(
          "SELECT id, orden FROM pipeline_stages WHERE pipeline_id = $1 ORDER BY orden",
          [pipelineId],
        )
      ).rows.map((row) => row.id),
    ).toEqual([third, first, second]);
  });

  it("desactiva o borra en uso sólo con reasignación transaccional", async () => {
    const admin = await createActor("admin", "usage");
    const pipelineId = await createPipeline("usage");
    const nuevo = await createStage(pipelineId, {
      key: "nuevo",
      orden: 1,
      esInicial: true,
    });
    const contactado = await createStage(pipelineId, {
      key: "contactado",
      orden: 2,
    });
    const opportunityId = await createOpportunity(
      admin,
      pipelineId,
      contactado,
      "in-use",
    );

    for (const method of ["PUT", "DELETE"] as const) {
      const denied = await app.inject({
        method,
        url: `/api/pipeline-stages/${contactado}`,
        headers: { cookie: cookie(admin) },
        payload: method === "PUT" ? { activo: false } : {},
      });
      expect(denied.statusCode, denied.body).toBe(409);
      expect(denied.json().code).toBe("STAGE_IN_USE");
      expect(
        (
          await pool.query("SELECT stage_id FROM oportunidades WHERE id = $1", [
            opportunityId,
          ])
        ).rows[0].stage_id,
      ).toBe(contactado);
    }

    const deactivated = await app.inject({
      method: "PUT",
      url: `/api/pipeline-stages/${contactado}`,
      headers: { cookie: cookie(admin) },
      payload: { activo: false, reassignStageId: nuevo },
    });
    expect(deactivated.statusCode, deactivated.body).toBe(200);
    expect(deactivated.json()).toMatchObject({
      activo: false,
      key: "contactado",
    });
    expect(
      (
        await pool.query("SELECT stage_id FROM oportunidades WHERE id = $1", [
          opportunityId,
        ])
      ).rows[0].stage_id,
    ).toBe(nuevo);

    const caido = await createStage(pipelineId, {
      key: "caido",
      outcome: "lost",
      orden: 3,
    });
    const secondOpportunity = await createOpportunity(
      admin,
      pipelineId,
      caido,
      "delete-in-use",
    );
    const removed = await app.inject({
      method: "DELETE",
      url: `/api/pipeline-stages/${caido}`,
      headers: { cookie: cookie(admin) },
      payload: { reassignStageId: nuevo },
    });
    expect(removed.statusCode, removed.body).toBe(200);
    expect(
      (
        await pool.query(
          "SELECT stage_id, estado_cierre, probabilidad, cerrado_en, completado_en FROM oportunidades WHERE id = $1",
          [secondOpportunity],
        )
      ).rows[0],
    ).toMatchObject({
      stage_id: nuevo,
      estado_cierre: "abierto",
      probabilidad: 50,
      cerrado_en: null,
      completado_en: null,
    });
    expect(
      (await pool.query("SELECT 1 FROM pipeline_stages WHERE id = $1", [caido]))
        .rowCount,
    ).toBe(0);
  });

  it("sincroniza outcome, estadoCierre, probabilidad y timestamps con flag OFF e idempotencia", async () => {
    process.env.AUTH_SCOPE_V2 = "false";
    const admin = await createActor("admin", "transition");
    const pipelineId = await createPipeline("transition");
    const otherPipelineId = await createPipeline("transition-other");
    const nuevo = await createStage(pipelineId, {
      key: "nuevo",
      orden: 1,
      esInicial: true,
    });
    const cierre = await createStage(pipelineId, {
      key: "cierre",
      outcome: "won",
      orden: 2,
    });
    const caido = await createStage(pipelineId, {
      key: "caido",
      outcome: "lost",
      orden: 3,
    });
    const cross = await createStage(otherPipelineId, {
      key: "cierre",
      outcome: "won",
      orden: 1,
      esInicial: true,
    });
    const inactive = await createStage(pipelineId, {
      key: "inactiva",
      orden: 4,
      activo: false,
    });
    const opportunityId = await createOpportunity(
      admin,
      pipelineId,
      nuevo,
      "transition",
    );

    const won = await app.inject({
      method: "PUT",
      url: `/api/oportunidades/${opportunityId}`,
      headers: { cookie: cookie(admin) },
      payload: { stageId: cierre, motivoGanado: `${tag}-won` },
    });
    expect(won.statusCode, won.body).toBe(200);
    expect(won.json()).toMatchObject({
      stageId: cierre,
      estadoCierre: "ganado",
      probabilidad: 100,
      esPrincipal: false,
      motivoGanado: `${tag}-won`,
      motivoPerdido: null,
    });
    expect(won.json().cerradoEn).toBeTruthy();
    expect(won.json().completadoEn).toBeTruthy();

    const retry = await app.inject({
      method: "PUT",
      url: `/api/oportunidades/${opportunityId}`,
      headers: { cookie: cookie(admin) },
      payload: { stageId: cierre },
    });
    expect(retry.statusCode, retry.body).toBe(200);
    expect(retry.json().cerradoEn).toBe(won.json().cerradoEn);
    expect(retry.json().completadoEn).toBe(won.json().completadoEn);

    const lost = await app.inject({
      method: "PUT",
      url: `/api/oportunidades/${opportunityId}`,
      headers: { cookie: cookie(admin) },
      payload: { stageId: caido, motivoPerdido: `${tag}-lost` },
    });
    expect(lost.statusCode, lost.body).toBe(200);
    expect(lost.json()).toMatchObject({
      estadoCierre: "perdido",
      probabilidad: 0,
      motivoGanado: null,
      motivoPerdido: `${tag}-lost`,
    });

    const reopened = await app.inject({
      method: "PUT",
      url: `/api/oportunidades/${opportunityId}`,
      headers: { cookie: cookie(admin) },
      payload: { stageId: nuevo },
    });
    expect(reopened.statusCode, reopened.body).toBe(200);
    expect(reopened.json()).toMatchObject({
      estadoCierre: "abierto",
      probabilidad: 50,
      cerradoEn: null,
      completadoEn: null,
      motivoGanado: null,
      motivoPerdido: null,
      // Al reabrir sin otra principal abierta de la misma empresa,
      // recupera la principalidad.
      esPrincipal: true,
    });

    for (const [stageId, code] of [
      [cross, "STAGE_PIPELINE_CONFLICT"],
      [inactive, "STAGE_INACTIVE"],
    ] as const) {
      const denied = await app.inject({
        method: "PUT",
        url: `/api/oportunidades/${opportunityId}`,
        headers: { cookie: cookie(admin) },
        payload: { stageId },
      });
      expect(denied.statusCode, denied.body).toBe(400);
      expect(denied.json().code).toBe(code);
      expect(
        (
          await pool.query("SELECT stage_id FROM oportunidades WHERE id = $1", [
            opportunityId,
          ])
        ).rows[0].stage_id,
      ).toBe(nuevo);
    }
  });

  it("rechaza una alta sin etapa si el pipeline no tiene Nuevo activo", async () => {
    process.env.AUTH_SCOPE_V2 = "false";
    const admin = await createActor("admin", "missing-nuevo");
    const pipelineId = await createPipeline("missing-nuevo");
    await createStage(pipelineId, {
      key: "contactado",
      nombre: "Contactado",
      orden: 1,
      esInicial: true,
    });
    const companyId = await createCompany(admin, "missing-nuevo");
    const response = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(admin) },
      payload: {
        nombre: `${tag}-missing-nuevo`,
        empresaId: companyId,
        pipelineId,
        importe: 100,
      },
    });
    expect(response.statusCode, response.body).toBe(400);
    expect(response.json().code).toBe("STAGE_REQUIRED");
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS count FROM oportunidades WHERE nombre = $1",
          [`${tag}-missing-nuevo`],
        )
      ).rows[0].count,
    ).toBe(0);
  });

  it("transiciona Cliente como ganado y Seguimiento como postventa abierta", async () => {
    process.env.AUTH_SCOPE_V2 = "false";
    const admin = await createActor("admin", "customer-followup");
    const pipelineId = await createPipeline("customer-followup");
    const nuevo = await createStage(pipelineId, {
      key: "nuevo",
      nombre: "Nuevo",
      orden: 1,
      esInicial: true,
    });
    const cierre = await createStage(pipelineId, {
      key: "cierre",
      nombre: "Cierre",
      outcome: "won",
      orden: 2,
    });
    const cliente = await createStage(pipelineId, {
      key: "cliente",
      nombre: "Cliente",
      outcome: "won",
      orden: 3,
    });
    const seguimiento = await createStage(pipelineId, {
      key: "seguimiento",
      nombre: "Seguimiento",
      outcome: "open",
      orden: 4,
      probabilidad: 100,
    });
    const opportunityId = await createOpportunity(
      admin,
      pipelineId,
      nuevo,
      "customer-followup",
    );

    const closed = await app.inject({
      method: "PUT",
      url: `/api/oportunidades/${opportunityId}`,
      headers: { cookie: cookie(admin) },
      payload: { stageId: cierre, motivoGanado: `${tag}-cliente` },
    });
    expect(closed.statusCode, closed.body).toBe(200);

    const customer = await app.inject({
      method: "PUT",
      url: `/api/oportunidades/${opportunityId}`,
      headers: { cookie: cookie(admin) },
      payload: { stageId: cliente },
    });
    expect(customer.statusCode, customer.body).toBe(200);
    expect(customer.json()).toMatchObject({
      stageId: cliente,
      estadoCierre: "ganado",
      probabilidad: 100,
      esPrincipal: false,
      motivoGanado: `${tag}-cliente`,
    });

    const followup = await app.inject({
      method: "PUT",
      url: `/api/oportunidades/${opportunityId}`,
      headers: { cookie: cookie(admin) },
      payload: { stageId: seguimiento },
    });
    expect(followup.statusCode, followup.body).toBe(200);
    expect(followup.json()).toMatchObject({
      stageId: seguimiento,
      estadoCierre: "abierto",
      probabilidad: 100,
      // Lógica correcta: al pasar a etapa open sin otra principal de la
      // misma empresa, la oportunidad recupera la principalidad.
      esPrincipal: true,
      cerradoEn: null,
      completadoEn: null,
      motivoGanado: null,
      motivoPerdido: null,
    });
  });

  it("asigna Nuevo por defecto y conserva una etapa explícita al crear", async () => {
    process.env.AUTH_SCOPE_V2 = "false";
    const admin = await createActor("admin", "default-stage");
    const pipelineId = await createPipeline("default-stage");
    const nuevo = await createStage(pipelineId, {
      key: "nuevo",
      nombre: "Nuevo",
      orden: 1,
      esInicial: true,
    });
    const contactado = await createStage(pipelineId, {
      key: "contactado",
      nombre: "Contactado",
      orden: 2,
    });
    const companyId = await createCompany(admin, "default-stage");

    const automatic = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(admin) },
      payload: {
        nombre: `${tag}-automatic`,
        empresaId: companyId,
        pipelineId,
        esPrincipal: false,
        importe: 100,
      },
    });
    expect(automatic.statusCode, automatic.body).toBe(201);
    expect(automatic.json()).toMatchObject({ pipelineId, stageId: nuevo });

    const explicit = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(admin) },
      payload: {
        nombre: `${tag}-explicit`,
        empresaId: companyId,
        stageId: contactado,
        esPrincipal: false,
        importe: 100,
      },
    });
    expect(explicit.statusCode, explicit.body).toBe(201);
    expect(explicit.json()).toMatchObject({
      pipelineId,
      stageId: contactado,
    });

    const withoutStage = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(admin) },
      payload: {
        nombre: `${tag}-global-default`,
        empresaId: companyId,
        esPrincipal: false,
        importe: 100,
      },
    });
    expect(withoutStage.statusCode, withoutStage.body).toBe(201);
    const defaultRow = await pool.query(
      `SELECT s.key, s.outcome, s.es_inicial
       FROM oportunidades AS o
       JOIN pipeline_stages AS s ON s.id = o.stage_id
       WHERE o.id = $1`,
      [withoutStage.json().id],
    );
    expect(defaultRow.rows[0]).toEqual({
      key: "nuevo",
      outcome: "open",
      es_inicial: true,
    });
  });

  it("usa la misma transición en automatizaciones y condiciones por outcome sin nombre", async () => {
    process.env.AUTH_SCOPE_V2 = "false";
    const admin = await createActor("admin", "automation");
    const pipelineId = await createPipeline("automation");
    const nuevo = await createStage(pipelineId, {
      key: "nuevo",
      orden: 1,
      esInicial: true,
    });
    const cierre = await createStage(pipelineId, {
      key: "cierre",
      nombre: "Nombre libre renombrado",
      outcome: "won",
      orden: 2,
    });
    const opportunityId = await createOpportunity(
      admin,
      pipelineId,
      nuevo,
      "automation",
    );

    expect(
      evaluateCondition(
        { campo: "stage.outcome", operador: "equals", valor: "won" },
        { evento: "stage_changed", stage: { key: "cierre", outcome: "won" } },
      ),
    ).toBe(true);
    await executeAction(
      { tipo: "move_stage", stageId: cierre },
      {
        evento: "stage_changed",
        oportunidadId: opportunityId,
        userId: admin.id,
        tenantId: admin.tenantId,
      },
    );
    expect(
      (
        await pool.query(
          "SELECT estado_cierre, probabilidad FROM oportunidades WHERE id = $1",
          [opportunityId],
        )
      ).rows[0],
    ).toEqual({
      estado_cierre: "ganado",
      probabilidad: 100,
    });
  });
});
