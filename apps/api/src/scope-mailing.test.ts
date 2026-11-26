import { randomUUID } from "node:crypto";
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
import { redis } from "./services/redis.js";

vi.mock("./services/queues.js", () => ({
  scheduleCampaignSend: vi.fn(),
  scheduleTaskDueReminder: vi.fn().mockResolvedValue(undefined),
  cancelJob: vi.fn().mockResolvedValue(undefined),
  getCampaignQueue: vi.fn().mockReturnValue({}),
  getTaskQueue: vi.fn().mockReturnValue({}),
  scheduleAction: vi.fn().mockResolvedValue(undefined),
}));

const tag = `t005b2m-${randomUUID().slice(0, 8)}`;
const resourceIds = new Set<string>();
let app: FastifyInstance;
const redisStore = new Map<string, string>();

beforeEach(() => {
  redisStore.clear();
  (redis.get as any).mockImplementation(
    async (key: string) => redisStore.get(key) ?? null,
  );
  (redis.set as any).mockImplementation(async (key: string, value: string) => {
    redisStore.set(key, value);
    return "OK";
  });
  (redis.del as any).mockImplementation(async (...keys: string[]) => {
    let deleted = 0;
    for (const key of keys) deleted += redisStore.delete(key) ? 1 : 0;
    return deleted;
  });
});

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
    secret: "t005b2-mailing-test-secret-with-enough-entropy",
    parseOptions: {},
  });
  await registerAuthRoutes(app);
  await app.ready();
}, 120_000);

afterEach(async () => {
  process.env.AUTH_SCOPE_V2 = "false";
  await pool.query(
    "DELETE FROM contact_list_members WHERE contacto_id IN (SELECT id FROM contactos WHERE email LIKE $1)",
    [`${tag}-%@test.local`],
  );
  await pool.query(
    "DELETE FROM email_subscriptions WHERE contacto_id IN (SELECT id FROM contactos WHERE email LIKE $1)",
    [`${tag}-%@test.local`],
  );
  await pool.query(
    "DELETE FROM email_tracking WHERE campaign_id IN (SELECT id FROM email_campaigns WHERE nombre LIKE $1)",
    [`${tag}-%`],
  );
  await pool.query("DELETE FROM contactos WHERE email LIKE $1", [
    `${tag}-%@test.local`,
  ]);
  await pool.query("DELETE FROM email_campaigns WHERE nombre LIKE $1", [
    `${tag}-%`,
  ]);
  await pool.query("DELETE FROM email_templates WHERE nombre LIKE $1", [
    `${tag}-%`,
  ]);
  await pool.query("DELETE FROM contact_lists WHERE nombre LIKE $1", [
    `${tag}-%`,
  ]);
  await pool.query("DELETE FROM automatizaciones WHERE nombre LIKE $1", [
    `${tag}-%`,
  ]);
  await pool.query(
    "DELETE FROM permisos WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)",
    [`${tag}-%@test.local`],
  );
  await pool.query("UPDATE users SET manager_id = NULL WHERE email LIKE $1", [
    `${tag}-%@test.local`,
  ]);
  await pool.query("DELETE FROM users WHERE email LIKE $1", [
    `${tag}-%@test.local`,
  ]);
  await pool.query("DELETE FROM tenants WHERE subdominio LIKE $1", [
    `${tag}-%`,
  ]);
  for (const id of resourceIds) {
    for (const kind of [
      "email-campaign",
      "email-template",
      "contact-list",
      "automatizacion",
      "email-sequence",
      "email-enrollment",
    ]) {
      await redis.del(`auth-scope:resource:${kind}:${id}`);
    }
  }
  resourceIds.clear();
});

afterAll(async () => {
  await app.close();
});

function cookie(actor: Actor) {
  return `token=${generateToken({ id: actor.id, email: actor.email, name: actor.name, role: actor.role, v: 0 })}`;
}

async function tenant(label: string) {
  const id = randomUUID();
  await pool.query(
    "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, 'T005B2 mailing', $2)",
    [id, `${tag}-${label}-${id.slice(0, 6)}`],
  );
  return id;
}

async function user(
  tenantId: string,
  role: string,
  label: string,
  managerId: string | null = null,
): Promise<Actor> {
  const actor = {
    id: randomUUID(),
    email: `${tag}-${label}@test.local`,
    name: label,
    role,
    tenantId,
  };
  await pool.query(
    `INSERT INTO users(id, email, password_hash, name, role, tenant_id, manager_id)
     VALUES ($1, $2, 'not-used', $3, $4, $5, $6)`,
    [actor.id, actor.email, actor.name, role, tenantId, managerId],
  );
  return actor;
}

async function createContact(tenantId: string, label: string) {
  const id = randomUUID();
  await withLegacyCommercialRows(pool, async (client) => {
    await client.query(
      "INSERT INTO contactos(id, tenant_id, nombre, email) VALUES ($1, $2, $3, $4)",
      [id, tenantId, label, `${tag}-${label}@test.local`],
    );
  });
  return id;
}

async function createResources(actor: Actor, label: string) {
  const template = await app.inject({
    method: "POST",
    url: "/api/email-templates",
    headers: { cookie: cookie(actor) },
    payload: {
      nombre: `${tag}-${label}-template`,
      asunto: "Asunto",
      contenidoHtml: "Hola {{nombre}}",
    },
  });
  expect(template.statusCode, template.body).toBe(201);
  const templateId = template.json().id;
  const campaign = await app.inject({
    method: "POST",
    url: "/api/email-campaigns",
    headers: { cookie: cookie(actor) },
    payload: {
      nombre: `${tag}-${label}-campaign`,
      templateId,
      remitenteNombre: "CRM",
      remitenteEmail: "crm@example.test",
      asunto: "Asunto",
    },
  });
  expect(campaign.statusCode, campaign.body).toBe(201);
  const list = await app.inject({
    method: "POST",
    url: "/api/contact-lists",
    headers: { cookie: cookie(actor) },
    payload: { nombre: `${tag}-${label}-list`, descripcion: "test" },
  });
  expect(list.statusCode, list.body).toBe(201);
  for (const id of [templateId, campaign.json().id, list.json().id])
    resourceIds.add(id);
  return { templateId, campaignId: campaign.json().id, listId: list.json().id };
}

async function fixture() {
  const tenantId = await tenant("a");
  const otherTenantId = await tenant("b");
  const admin = await user(tenantId, "admin", "admin");
  const manager = await user(tenantId, "gerencial", "manager");
  const child = await user(tenantId, "gerencial", "child", manager.id);
  const other = await user(tenantId, "gerencial", "other");
  const sales = await user(tenantId, "ventas", "sales", manager.id);
  const admon = await user(tenantId, "admon", "admon");
  const crossAdmin = await user(otherTenantId, "admin", "cross-admin");
  return {
    tenantId,
    otherTenantId,
    admin,
    manager,
    child,
    other,
    sales,
    admon,
    crossAdmin,
  };
}

describe("T005B2 mailing y listas con AUTH_SCOPE_V2", () => {
  it("limita recursos a actor+subárbol/tenant, cierra legacy y no amplifica Ventas/Admon", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { admin, manager, child, other, sales, admon, crossAdmin } =
      await fixture();
    const own = await createResources(manager, "manager");
    const descendants = await createResources(child, "child");
    await createResources(other, "other");
    const cross = await createResources(crossAdmin, "cross");

    const legacyTemplateId = randomUUID();
    await pool.query(
      "INSERT INTO email_templates(id, nombre, asunto, contenido_html) VALUES ($1, $2, 'Legacy', 'Legacy')",
      [legacyTemplateId, `${tag}-legacy-template`],
    );
    resourceIds.add(legacyTemplateId);

    const managerList = await app.inject({
      method: "GET",
      url: "/api/email-campaigns",
      headers: { cookie: cookie(manager) },
    });
    expect(managerList.statusCode, managerList.body).toBe(200);
    const managerIds = managerList.json().map((row: any) => row.id);
    expect(managerIds).toContain(own.campaignId);
    expect(managerIds).toContain(descendants.campaignId);
    expect(managerIds).not.toContain(cross.campaignId);
    expect(managerIds.some((id: string) => id === legacyTemplateId)).toBe(
      false,
    );
    expect(
      managerList
        .json()
        .some((row: any) => row.nombre.includes("other-campaign")),
    ).toBe(false);

    const adminList = await app.inject({
      method: "GET",
      url: "/api/email-campaigns",
      headers: { cookie: cookie(admin) },
    });
    expect(
      adminList.json().some((row: any) => row.id === cross.campaignId),
    ).toBe(false);
    expect(
      adminList.json().some((row: any) => row.nombre.includes("legacy")),
    ).toBe(false);

    for (const actor of [sales, admon]) {
      await pool.query(
        "INSERT INTO permisos(user_id, modulo, r, w, x) VALUES ($1, 'campañas', true, true, true)",
        [actor.id],
      );
      const denied = await app.inject({
        method: "GET",
        url: "/api/email-campaigns",
        headers: { cookie: cookie(actor) },
      });
      expect(denied.statusCode, denied.body).toBe(403);
    }

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/email-templates/${own.templateId}`,
      headers: { cookie: cookie(manager) },
    });
    expect(deleted.statusCode, deleted.body).toBe(403);
    const crossWrite = await app.inject({
      method: "PUT",
      url: `/api/email-campaigns/${cross.campaignId}`,
      headers: { cookie: cookie(manager) },
      payload: { asunto: "no" },
    });
    expect(crossWrite.statusCode, crossWrite.body).toBe(404);

    process.env.AUTH_SCOPE_V2 = "false";
    const off = await app.inject({
      method: "GET",
      url: "/api/email-templates",
      headers: { cookie: cookie(admin) },
    });
    expect(off.statusCode, off.body).toBe(200);
    expect(off.json().some((row: any) => row.id === legacyTemplateId)).toBe(
      true,
    );
  });

  it("no permite a Gerencial capturar contactos sin owner y Admin sí queda limitado al tenant", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { tenantId, otherTenantId, admin, manager } = await fixture();
    const own = await createResources(manager, "manager");
    const adminList = await createResources(admin, "admin");
    const contactId = await createContact(tenantId, "contact");
    const crossContactId = await createContact(otherTenantId, "cross-contact");

    const managerMember = await app.inject({
      method: "POST",
      url: `/api/contact-lists/${own.listId}/members`,
      headers: { cookie: cookie(manager) },
      payload: { contactoId: contactId },
    });
    expect([403, 404], managerMember.body).toContain(managerMember.statusCode);
    const managerMembers = await app.inject({
      method: "GET",
      url: `/api/contact-lists/${own.listId}/members`,
      headers: { cookie: cookie(manager) },
    });
    expect(managerMembers.statusCode, managerMembers.body).toBe(200);
    expect(managerMembers.json()).toEqual([]);

    const adminMember = await app.inject({
      method: "POST",
      url: `/api/contact-lists/${adminList.listId}/members`,
      headers: { cookie: cookie(admin) },
      payload: { contactoId: contactId },
    });
    expect(adminMember.statusCode, adminMember.body).toBe(201);
    const crossMember = await app.inject({
      method: "POST",
      url: `/api/contact-lists/${adminList.listId}/members`,
      headers: { cookie: cookie(admin) },
      payload: { contactoId: crossContactId },
    });
    expect([403, 404], crossMember.body).toContain(crossMember.statusCode);
    const persisted = await pool.query(
      "SELECT 1 FROM contact_list_members WHERE list_id = $1 AND contacto_id = $2",
      [adminList.listId, crossContactId],
    );
    expect(persisted.rowCount).toBe(0);
  });

  it("desactiva reporte y tracking sin alcance bajo V2 y conserva OFF", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { admin, manager, crossAdmin } = await fixture();
    await createResources(manager, "manager");
    const cross = await createResources(crossAdmin, "cross");
    await pool.query(
      "INSERT INTO email_tracking(id, campaign_id, tipo) VALUES ($1, $2, 'sent')",
      [randomUUID(), cross.campaignId],
    );

    const report = await app.inject({
      method: "GET",
      url: "/api/reportes/campanas",
      headers: { cookie: cookie(manager) },
    });
    expect(report.statusCode, report.body).toBe(200);
    expect(report.json().campanas).toEqual([]);
    const tracking = await app.inject({
      method: "GET",
      url: `/api/email-tracking?campaignId=${cross.campaignId}`,
      headers: { cookie: cookie(manager) },
    });
    expect(tracking.statusCode, tracking.body).toBe(200);
    expect(tracking.json()).toEqual([]);
    const stats = await app.inject({
      method: "GET",
      url: `/api/email-tracking/stats/${cross.campaignId}`,
      headers: { cookie: cookie(manager) },
    });
    expect(stats.statusCode, stats.body).toBe(404);

    process.env.AUTH_SCOPE_V2 = "false";
    const offReport = await app.inject({
      method: "GET",
      url: "/api/reportes/campanas",
      headers: { cookie: cookie(admin) },
    });
    expect(
      offReport.json().campanas.some((row: any) => row.id === cross.campaignId),
    ).toBe(true);
    const offTracking = await app.inject({
      method: "GET",
      url: `/api/email-tracking?campaignId=${cross.campaignId}`,
      headers: { cookie: cookie(admin) },
    });
    expect(offTracking.json()).toHaveLength(1);
  });
});
