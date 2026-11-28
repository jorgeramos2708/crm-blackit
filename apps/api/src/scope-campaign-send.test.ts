import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pool } from "./test/setup.js";
import { withLegacyCommercialRows } from "./test/commercialFixtures.js";
import { redis } from "./services/redis.js";
import { registerOperationalResource } from "./services/operationalScope.js";
import { sendCampaignEmail } from "./services/campaigns.js";
import { sendEmail } from "./services/email.js";

vi.mock("./services/email.js", () => ({
  sendEmail: vi.fn().mockResolvedValue(undefined),
}));

const tag = `t005b2c-${randomUUID().slice(0, 8)}`;
const store = new Map<string, string>();
let tenantId: string;
let otherTenantId: string;
let adminId: string;
let managerId: string;
let crossAdminId: string;
let contacts: Record<string, string>;
let adminCampaignId: string;
let managerCampaignId: string;
let listId: string;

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
  crossAdminId = randomUUID();
  await pool.query(
    "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, 'T005B2 campaign', $2), ($3, 'T005B2 other', $4)",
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
    [crossAdminId, otherTenantId, "admin", "cross"],
  ] as const) {
    await pool.query(
      "INSERT INTO users(id, email, password_hash, name, role, tenant_id) VALUES ($1, $2, 'not-used', $3, $4, $5)",
      [id, `${tag}-${label}@test.local`, label, role, tenant],
    );
  }
  contacts = {};
  for (const [label, tenant] of [
    ["confirmed", tenantId],
    ["canceled", tenantId],
    ["pending", tenantId],
    ["none", tenantId],
    ["cross", otherTenantId],
  ] as const) {
    const id = randomUUID();
    contacts[label] = id;
    await withLegacyCommercialRows(pool, async (client) => {
      await client.query(
        "INSERT INTO contactos(id, tenant_id, nombre, email) VALUES ($1, $2, $3, $4)",
        [id, tenant, label, `${tag}-${label}@test.local`],
      );
    });
    if (label !== "none") {
      await pool.query(
        "INSERT INTO email_subscriptions(id, tenant_id, contacto_id, token, estado) VALUES ($1, $2, $3, $4, $5)",
        [
          randomUUID(),
          tenant,
          id,
          `${tag}-${label}`,
          label === "confirmed" || label === "cross"
            ? "confirmado"
            : label === "canceled"
              ? "cancelado"
              : "pendiente",
        ],
      );
    }
  }
  const adminTemplateId = await createCampaign(adminId, tenantId, "admin");
  adminCampaignId = adminTemplateId;
  managerCampaignId = await createCampaign(managerId, tenantId, "manager");
  listId = randomUUID();
  await pool.query("INSERT INTO contact_lists(id, nombre) VALUES ($1, $2)", [
    listId,
    `${tag}-list`,
  ]);
  await registerOperationalResource("contact-list", listId, {
    id: adminId,
    role: "admin",
    tenantId,
  });
  for (const id of [contacts.confirmed, contacts.canceled, contacts.cross]) {
    await pool.query(
      "INSERT INTO contact_list_members(id, list_id, contacto_id) VALUES ($1, $2, $3)",
      [randomUUID(), listId, id],
    );
  }
});

afterEach(async () => {
  await pool.query("DELETE FROM contact_list_members WHERE list_id = $1", [
    listId,
  ]);
  await pool.query("DELETE FROM contact_lists WHERE id = $1", [listId]);
  await pool.query("DELETE FROM email_subscriptions WHERE token LIKE $1", [
    `${tag}-%`,
  ]);
  await pool.query("DELETE FROM email_tracking WHERE metadata->>'tag' = $1", [
    tag,
  ]);
  await pool.query("DELETE FROM activities WHERE titulo LIKE $1", [`%${tag}%`]);
  await pool.query("DELETE FROM email_campaigns WHERE nombre LIKE $1", [
    `${tag}-%`,
  ]);
  await pool.query("DELETE FROM email_templates WHERE nombre LIKE $1", [
    `${tag}-%`,
  ]);
  await pool.query("DELETE FROM contactos WHERE email LIKE $1", [
    `${tag}-%@test.local`,
  ]);
  await pool.query("DELETE FROM users WHERE email LIKE $1", [
    `${tag}-%@test.local`,
  ]);
  await pool.query("DELETE FROM tenants WHERE id = ANY($1::uuid[])", [
    [tenantId, otherTenantId],
  ]);
  vi.clearAllMocks();
  process.env.AUTH_SCOPE_V2 = "false";
});

async function createCampaign(
  actorId: string,
  actorTenantId: string,
  label: string,
) {
  const templateId = randomUUID();
  const campaignId = randomUUID();
  await pool.query(
    "INSERT INTO email_templates(id, nombre, asunto, contenido_html) VALUES ($1, $2, 'Asunto', 'Hola {{nombre}}')",
    [templateId, `${tag}-${label}-template`],
  );
  await pool.query(
    "INSERT INTO email_campaigns(id, nombre, template_id, remitente_nombre, remitente_email, asunto) VALUES ($1, $2, $3, 'CRM', 'crm@example.test', 'Asunto')",
    [campaignId, `${tag}-${label}-campaign`, templateId],
  );
  await registerOperationalResource("email-template", templateId, {
    id: actorId,
    role: actorId === managerId ? "gerencial" : "admin",
    tenantId: actorTenantId,
  });
  await registerOperationalResource("email-campaign", campaignId, {
    id: actorId,
    role: actorId === managerId ? "gerencial" : "admin",
    tenantId: actorTenantId,
  });
  return campaignId;
}

describe("T005B2 envío de campañas", () => {
  it("envía solo a confirmados del tenant/lista y nunca a contactos sin owner para Gerencial", async () => {
    const result = await sendCampaignEmail(adminCampaignId, {
      actorId: adminId,
      tenantId,
      listaId: listId,
    });
    expect(result).toMatchObject({ sent: 1 });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendEmail).mock.calls[0][0].to).toBe(
      `${tag}-confirmed@test.local`,
    );
    const recipients = vi
      .mocked(sendEmail)
      .mock.calls.map((call) => call[0].to);
    expect(recipients).not.toContain(`${tag}-canceled@test.local`);
    expect(recipients).not.toContain(`${tag}-cross@test.local`);

    vi.clearAllMocks();
    const managerResult = await sendCampaignEmail(managerCampaignId, {
      actorId: managerId,
      tenantId,
    });
    expect(managerResult.sent).toBe(0);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("falla cerrado si el actor se desactiva o pierde el rol operativo", async () => {
    await pool.query("UPDATE users SET activo = false WHERE id = $1", [
      adminId,
    ]);
    await expect(
      sendCampaignEmail(adminCampaignId, { actorId: adminId, tenantId }),
    ).rejects.toThrow("WORKER_UNAUTHORIZED");
    expect(sendEmail).not.toHaveBeenCalled();
    const status = await pool.query(
      "SELECT estado FROM email_campaigns WHERE id = $1",
      [adminCampaignId],
    );
    expect(status.rows[0].estado).not.toBe("enviada");

    await pool.query("UPDATE users SET role = 'ventas' WHERE id = $1", [
      managerId,
    ]);
    await expect(
      sendCampaignEmail(managerCampaignId, { actorId: managerId, tenantId }),
    ).rejects.toThrow("WORKER_UNAUTHORIZED");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("usa owners reales y no duplica destinatarios con dos workers o reintento", async () => {
    await withLegacyCommercialRows(pool, async (client) => {
      await client.query(
        "UPDATE contactos SET propietario_id = $1 WHERE id = $2",
        [managerId, contacts.confirmed],
      );
    });
    const options = { actorId: managerId, tenantId };
    const results = await Promise.all([
      sendCampaignEmail(managerCampaignId, options),
      sendCampaignEmail(managerCampaignId, options),
    ]);
    expect(results[0].sent + results[1].sent).toBe(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);

    await pool.query(
      "INSERT INTO email_tracking(id, campaign_id, contacto_id, tipo, metadata) VALUES ($1, $2, $3, 'sent', '{}'::jsonb)",
      [randomUUID(), managerCampaignId, contacts.confirmed],
    );
    await pool.query(
      "UPDATE email_campaigns SET estado = 'borrador' WHERE id = $1",
      [managerCampaignId],
    );
    await sendCampaignEmail(managerCampaignId, options);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("mantiene el comportamiento legacy con flag OFF y sin contexto nuevo", async () => {
    process.env.AUTH_SCOPE_V2 = "false";
    const expected = await pool.query(
      "SELECT count(*)::int AS count FROM contactos WHERE email IS NOT NULL",
    );
    const result = await sendCampaignEmail(adminCampaignId);
    expect(result.sent).toBe(expected.rows[0].count);
    expect(sendEmail).toHaveBeenCalledTimes(expected.rows[0].count);
  });
});
