import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pool } from "./test/setup.js";
import { withLegacyCommercialRows } from "./test/commercialFixtures.js";
import { redis } from "./services/redis.js";
import { registerOperationalResource } from "./services/operationalScope.js";
import {
  executeAction,
  processAutomatizaciones,
} from "./services/automatizaciones.js";
import { scheduleAction } from "./services/queues.js";
import { sendEmail } from "./services/email.js";

vi.mock("./services/queues.js", () => ({
  scheduleAction: vi.fn().mockResolvedValue("action-job"),
  scheduleSequenceStep: vi.fn().mockResolvedValue("sequence-job"),
}));
vi.mock("./services/email.js", () => ({
  sendEmail: vi.fn().mockResolvedValue(undefined),
}));

const tag = `t005b2a-${randomUUID().slice(0, 8)}`;
const store = new Map<string, string>();
let tenantId: string;
let otherTenantId: string;
let adminId: string;
let managerId: string;
let otherId: string;
let crossId: string;
let pipelineId: string;
let stageId: string;
let otherPipelineStageId: string;
let automationId: string;
let templateId: string;
let ownOppId: string;
let otherOppId: string;
let crossOppId: string;
let unassignedOppId: string;
let contactId: string;
let crossContactId: string;

beforeEach(async () => {
  process.env.AUTH_SCOPE_V2 = "true";
  store.clear();
  (redis.get as any).mockImplementation(
    async (key: string) => store.get(key) ?? null,
  );
  (redis.set as any).mockImplementation(async (key: string, value: string) => {
    store.set(key, value);
    return "OK";
  });
  (redis.del as any).mockImplementation(async (key: string) =>
    store.delete(key) ? 1 : 0,
  );
  tenantId = randomUUID();
  otherTenantId = randomUUID();
  adminId = randomUUID();
  managerId = randomUUID();
  otherId = randomUUID();
  crossId = randomUUID();
  pipelineId = randomUUID();
  stageId = randomUUID();
  otherPipelineStageId = randomUUID();
  automationId = randomUUID();
  templateId = randomUUID();
  ownOppId = randomUUID();
  otherOppId = randomUUID();
  crossOppId = randomUUID();
  unassignedOppId = randomUUID();
  contactId = randomUUID();
  crossContactId = randomUUID();
  await pool.query(
    "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, 'T005B2 automations', $2), ($3, 'T005B2 other', $4)",
    [
      tenantId,
      `${tag}-a-${tenantId.slice(0, 6)}`,
      otherTenantId,
      `${tag}-b-${otherTenantId.slice(0, 6)}`,
    ],
  );
  for (const [id, tenant, role, label] of [
    [adminId, tenantId, "admin", "admin"],
    [managerId, tenantId, "gerencial", "manager"],
    [otherId, tenantId, "ventas", "other"],
    [crossId, otherTenantId, "ventas", "cross"],
  ] as const) {
    await pool.query(
      "INSERT INTO users(id, email, password_hash, name, role, tenant_id) VALUES ($1, $2, 'not-used', $3, $4, $5)",
      [id, `${tag}-${label}@test.local`, label, role, tenant],
    );
  }
  await pool.query("INSERT INTO pipelines(id, nombre) VALUES ($1, $2)", [
    pipelineId,
    `${tag}-pipeline`,
  ]);
  await pool.query(
    "INSERT INTO pipeline_stages(id, pipeline_id, nombre, orden) VALUES ($1, $2, 'Nuevo', 1), ($3, $2, 'Otra', 2)",
    [stageId, pipelineId, otherPipelineStageId],
  );
  for (const [id, owner, label] of [
    [ownOppId, managerId, "own"],
    [otherOppId, otherId, "other"],
    [crossOppId, crossId, "cross"],
    [unassignedOppId, null, "unassigned"],
  ] as const) {
    await withLegacyCommercialRows(pool, async (client) => {
      await client.query(
        "INSERT INTO oportunidades(id, nombre, pipeline_id, stage_id, propietario_id, importe) VALUES ($1, $2, $3, $4, $5, 100)",
        [id, `${tag}-${label}`, pipelineId, stageId, owner],
      );
    });
  }
  await withLegacyCommercialRows(pool, async (client) => {
    await client.query(
      "INSERT INTO contactos(id, tenant_id, nombre, email) VALUES ($1, $2, 'Contact', $3), ($4, $5, 'Cross', $6)",
      [
        contactId,
        tenantId,
        `${tag}-contact@test.local`,
        crossContactId,
        otherTenantId,
        `${tag}-cross@test.local`,
      ],
    );
  });
  await pool.query(
    "INSERT INTO email_subscriptions(id, tenant_id, contacto_id, token, estado) VALUES ($1, $2, $3, $4, 'cancelado')",
    [randomUUID(), tenantId, contactId, `${tag}-contact`],
  );
  await pool.query(
    "INSERT INTO email_templates(id, nombre, asunto, contenido_html) VALUES ($1, $2, 'Auto', 'Hola')",
    [templateId, `${tag}-template`],
  );
  await registerOperationalResource("email-template", templateId, {
    id: adminId,
    role: "admin",
    tenantId,
  });
  await createAutomation([
    { tipo: "create_task", titulo: `${tag}-task`, asignadoA: managerId },
    { tipo: "notify", mensaje: `${tag}-delayed`, delay: 30 },
  ]);
});

afterEach(async () => {
  await pool.query("DELETE FROM activities WHERE titulo LIKE $1", [`%${tag}%`]);
  await pool.query("DELETE FROM tareas WHERE titulo LIKE $1", [`${tag}-%`]);
  await pool.query("DELETE FROM automatizaciones WHERE id = $1", [
    automationId,
  ]);
  await pool.query("DELETE FROM email_templates WHERE id = $1", [templateId]);
  await pool.query("DELETE FROM email_subscriptions WHERE token LIKE $1", [
    `${tag}-%`,
  ]);
  await pool.query("DELETE FROM contactos WHERE id = ANY($1::uuid[])", [
    [contactId, crossContactId],
  ]);
  await pool.query("DELETE FROM presupuestos WHERE folio LIKE $1", [
    `${tag}-%`,
  ]);
  await pool.query("DELETE FROM oportunidades WHERE nombre LIKE $1", [
    `${tag}-%`,
  ]);
  await pool.query("DELETE FROM pipelines WHERE id = $1", [pipelineId]);
  await pool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [
    [adminId, managerId, otherId, crossId],
  ]);
  await pool.query("DELETE FROM tenants WHERE id = ANY($1::uuid[])", [
    [tenantId, otherTenantId],
  ]);
  vi.clearAllMocks();
  process.env.AUTH_SCOPE_V2 = "false";
});

async function createAutomation(actions: any[]) {
  await pool.query(
    "INSERT INTO automatizaciones(id, nombre, evento, condiciones, acciones, activo) VALUES ($1, $2, 'oportunidad_creada', '[]', $3, true)",
    [automationId, `${tag}-automation`, JSON.stringify(actions)],
  );
  await registerOperationalResource("automatizacion", automationId, {
    id: adminId,
    role: "admin",
    tenantId,
  });
}

describe("T005B2 automatizaciones y acciones diferidas", () => {
  it("requiere que trigger y dueño vean el target; unassigned sólo funciona con trigger Admin", async () => {
    for (const opportunityId of [
      ownOppId,
      otherOppId,
      crossOppId,
      unassignedOppId,
    ]) {
      await processAutomatizaciones({
        evento: "oportunidad_creada",
        oportunidadId: opportunityId,
        userId: managerId,
        tenantId,
      });
    }
    let tasks = await pool.query(
      "SELECT entity_id FROM tareas WHERE titulo = $1",
      [`${tag}-task`],
    );
    expect(tasks.rows.map((row) => row.entity_id)).toEqual([ownOppId]);
    expect(scheduleAction).toHaveBeenCalledTimes(1);

    await processAutomatizaciones({
      evento: "oportunidad_creada",
      oportunidadId: unassignedOppId,
      userId: adminId,
      tenantId,
    });
    tasks = await pool.query(
      "SELECT entity_id FROM tareas WHERE titulo = $1 ORDER BY created_at",
      [`${tag}-task`],
    );
    expect(tasks.rows.map((row) => row.entity_id)).toEqual([
      ownOppId,
      unassignedOppId,
    ]);
    expect(scheduleAction).toHaveBeenCalledTimes(2);
    for (const call of vi.mocked(scheduleAction).mock.calls) {
      expect(call[1]).toMatchObject({
        userId: expect.any(String),
        tenantId,
        automatizacionId: automationId,
      });
    }
  });

  it("revalida antes del side effect, bloquea cambios de owner y conserva OFF", async () => {
    const context = {
      evento: "oportunidad_creada",
      oportunidadId: ownOppId,
      userId: adminId,
      tenantId,
      automatizacionId: automationId,
    };
    await executeAction(
      { tipo: "update_field", campo: "importe", valor: 500 },
      context,
    );
    let value = await pool.query(
      "SELECT importe FROM oportunidades WHERE id = $1",
      [ownOppId],
    );
    expect(value.rows[0].importe).toBe(500);

    await expect(
      executeAction(
        {
          tipo: "create_task",
          titulo: `${tag}-cross-task`,
          asignadoA: crossId,
        },
        context,
      ),
    ).rejects.toThrow("WORKER_UNAUTHORIZED");
    const crossTask = await pool.query(
      "SELECT 1 FROM tareas WHERE titulo = $1",
      [`${tag}-cross-task`],
    );
    expect(crossTask.rowCount).toBe(0);

    await expect(
      executeAction(
        { tipo: "update_field", campo: "propietarioId", valor: crossId },
        context,
      ),
    ).rejects.toThrow("WORKER_UNAUTHORIZED");
    await pool.query("UPDATE users SET activo = false WHERE id = $1", [
      adminId,
    ]);
    await expect(
      executeAction(
        { tipo: "update_field", campo: "importe", valor: 900 },
        context,
      ),
    ).rejects.toThrow("WORKER_UNAUTHORIZED");
    value = await pool.query(
      "SELECT importe, propietario_id FROM oportunidades WHERE id = $1",
      [ownOppId],
    );
    expect(value.rows[0].importe).toBe(500);
    expect(value.rows[0].propietario_id).toBe(managerId);

    process.env.AUTH_SCOPE_V2 = "false";
    await executeAction(
      { tipo: "update_field", campo: "importe", valor: 700 },
      { evento: "oportunidad_creada", oportunidadId: ownOppId },
    );
    value = await pool.query(
      "SELECT importe, importe_manual FROM oportunidades WHERE id = $1",
      [ownOppId],
    );
    expect(value.rows[0]).toMatchObject({ importe: 700, importe_manual: 700 });

    await pool.query(
      `INSERT INTO presupuestos(folio, oportunidad_id, total, estado, es_vigente)
       VALUES ($1, $2, 100, 'aceptado', true)`,
      [`${tag}-current-quote`, ownOppId],
    );
    await pool.query("UPDATE oportunidades SET importe = 100 WHERE id = $1", [
      ownOppId,
    ]);
    await expect(
      executeAction(
        { tipo: "update_field", campo: "importe", valor: 50 },
        { evento: "oportunidad_creada", oportunidadId: ownOppId },
      ),
    ).rejects.toThrow("VALUE_MANAGED_BY_QUOTE");
    value = await pool.query(
      "SELECT importe, importe_manual FROM oportunidades WHERE id = $1",
      [ownOppId],
    );
    expect(value.rows[0]).toMatchObject({ importe: 100, importe_manual: 700 });
  });

  it("no envía a contacto cross-tenant ni a una suscripción cancelada", async () => {
    await pool.query(
      "UPDATE oportunidades SET contacto_id = $2 WHERE id = $1",
      [ownOppId, crossContactId],
    );
    const context = {
      evento: "oportunidad_creada",
      oportunidadId: ownOppId,
      userId: adminId,
      tenantId,
      automatizacionId: automationId,
    };
    await executeAction(
      { tipo: "send_email", template: templateId, destinatario: "contacto" },
      context,
    );
    expect(sendEmail).not.toHaveBeenCalled();

    await pool.query(
      "UPDATE oportunidades SET contacto_id = $2 WHERE id = $1",
      [ownOppId, contactId],
    );
    await executeAction(
      { tipo: "send_email", template: templateId, destinatario: "contacto" },
      context,
    );
    expect(sendEmail).not.toHaveBeenCalled();

    await pool.query(
      "UPDATE email_subscriptions SET estado = 'confirmado' WHERE contacto_id = $1",
      [contactId],
    );
    await executeAction(
      { tipo: "send_email", template: templateId, destinatario: "contacto" },
      context,
    );
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });
});
