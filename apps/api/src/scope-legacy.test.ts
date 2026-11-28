import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { pool } from "./test/setup.js";
import { withLegacyCommercialRows } from "./test/commercialFixtures.js";
import { registerAuthRoutes } from "./routes/index.js";
import { generateToken } from "./services/auth.js";

const tag = `t005l-${randomUUID().slice(0, 8)}`;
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
    secret: "t005-legacy-test-secret-with-enough-entropy",
    parseOptions: {},
  });
  await registerAuthRoutes(app);
  await app.ready();
}, 120_000);

afterEach(async () => {
  process.env.AUTH_SCOPE_V2 = "false";
  await pool.query("DELETE FROM activities WHERE titulo LIKE $1", [`${tag}-%`]);
  await pool.query(
    `DELETE FROM contact_companies
     WHERE contact_id IN (SELECT id FROM contactos WHERE nombre LIKE $1)
        OR company_id IN (SELECT id FROM companies WHERE nombre LIKE $1)`,
    [`${tag}-%`],
  );
  await pool.query("DELETE FROM contactos WHERE nombre LIKE $1", [`${tag}-%`]);
  await pool.query("DELETE FROM companies WHERE nombre LIKE $1", [`${tag}-%`]);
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
    "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, 'T005 legacy', $2)",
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

async function createLegacyFixture() {
  const tenantId = await createTenant("a");
  const otherTenantId = await createTenant("b");
  const admin = await createUser(tenantId, "admin", "admin");
  const manager = await createUser(tenantId, "gerencial", "manager");
  const sales = await createUser(tenantId, "ventas", "sales", manager.id);
  const admon = await createUser(tenantId, "admon", "admon");
  const contactId = await createContact(tenantId, "contact-a");
  const crossContactId = await createContact(otherTenantId, "contact-b");
  const companyId = await createCompany("company");
  return {
    tenantId,
    otherTenantId,
    admin,
    manager,
    sales,
    admon,
    contactId,
    crossContactId,
    companyId,
  };
}

describe("T005A contactos y companies legado sin owner", () => {
  it("solo Admin lista contactos de su tenant; otros roles reciben vacío", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { admin, manager, sales, admon } = await createLegacyFixture();

    for (const [actor, total] of [
      [admin, 1],
      [manager, 0],
      [sales, 0],
      [admon, 0],
    ] as const) {
      const response = await app.inject({
        method: "GET",
        url: `/api/contactos?limit=100&q=${tag}`,
        headers: { cookie: cookie(actor) },
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().total).toBe(total);
    }
  });

  it("detalle y export de legado quedan cerrados para no-Admin y contactos no cruza tenant", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { admin, manager, sales, admon, companyId } =
      await createLegacyFixture();

    const company = await app.inject({
      method: "GET",
      url: `/api/companies/${companyId}`,
      headers: { cookie: cookie(admin) },
    });
    expect(company.statusCode, company.body).toBe(200);

    for (const actor of [manager, sales, admon]) {
      const list = await app.inject({
        method: "GET",
        url: `/api/companies?limit=100&q=${tag}`,
        headers: { cookie: cookie(actor) },
      });
      expect(list.statusCode, list.body).toBe(200);
      expect(list.json().total).toBe(0);

      const detail = await app.inject({
        method: "GET",
        url: `/api/companies/${companyId}`,
        headers: { cookie: cookie(actor) },
      });
      expect(detail.statusCode, detail.body).toBe(404);

      for (const path of ["/api/contactos/export", "/api/companies/export"]) {
        const exported = await app.inject({
          method: "GET",
          url: path,
          headers: { cookie: cookie(actor) },
        });
        expect(exported.statusCode, exported.body).toBe(
          actor.role === "gerencial" ? 200 : 403,
        );
        expect(exported.body).not.toContain(tag);
      }
    }

    const contactsCsv = await app.inject({
      method: "GET",
      url: "/api/contactos/export",
      headers: { cookie: cookie(admin) },
    });
    expect(contactsCsv.statusCode, contactsCsv.body).toBe(200);
    expect(contactsCsv.body).toContain(`${tag}-contact-a`);
    expect(contactsCsv.body).not.toContain(`${tag}-contact-b`);
  });

  it("mutaciones de legado son Admin-only y contactos mantiene tenant en delete/bulk", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      admin,
      manager,
      sales,
      admon,
      contactId,
      crossContactId,
      companyId,
    } = await createLegacyFixture();

    for (const actor of [manager, sales, admon]) {
      const updated = await app.inject({
        method: "PUT",
        url: `/api/contactos/${contactId}`,
        headers: { cookie: cookie(actor) },
        payload: { nombre: `${tag}-denied-update` },
      });
      expect(updated.statusCode, updated.body).toBe(
        actor.role === "admon" ? 403 : 404,
      );

      const bulk = await app.inject({
        method: "POST",
        url: "/api/contactos/bulk",
        headers: { cookie: cookie(actor) },
        payload: { ids: [contactId], action: "delete", payload: {} },
      });
      expect(bulk.statusCode, bulk.body).toBe(403);
    }

    const companyCreated = await app.inject({
      method: "POST",
      url: "/api/companies",
      headers: { cookie: cookie(admin) },
      payload: { nombre: `${tag}-admin-create-company` },
    });
    expect(companyCreated.statusCode, companyCreated.body).toBe(201);
    const contactCreated = await app.inject({
      method: "POST",
      url: "/api/contactos",
      headers: { cookie: cookie(admin) },
      payload: {
        nombre: `${tag}-admin-create-contact`,
        cargo: "CTO",
        empresaId: companyCreated.json().id,
        email: `${tag}-admin-create-contact@test.local`,
        telefono: "+525512345678",
      },
    });
    expect(contactCreated.statusCode, contactCreated.body).toBe(201);

    const crossUpdate = await app.inject({
      method: "PUT",
      url: `/api/contactos/${crossContactId}`,
      headers: { cookie: cookie(admin) },
      payload: { nombre: `${tag}-cross-update` },
    });
    expect(crossUpdate.statusCode, crossUpdate.body).toBe(404);

    const crossDelete = await app.inject({
      method: "DELETE",
      url: `/api/contactos/${crossContactId}`,
      headers: { cookie: cookie(admin) },
    });
    expect(crossDelete.statusCode, crossDelete.body).toBe(404);
    expect(
      (
        await pool.query("SELECT 1 FROM contactos WHERE id = $1", [
          crossContactId,
        ])
      ).rowCount,
    ).toBe(1);

    const crossBulk = await app.inject({
      method: "POST",
      url: "/api/contactos/bulk",
      headers: { cookie: cookie(admin) },
      payload: { ids: [crossContactId], action: "delete", payload: {} },
    });
    expect(crossBulk.statusCode, crossBulk.body).toBe(200);
    expect(crossBulk.json().succeeded).toEqual([]);
    expect(crossBulk.json().failed).toHaveLength(1);

    const companyDelete = await app.inject({
      method: "DELETE",
      url: `/api/companies/${companyId}`,
      headers: { cookie: cookie(admin) },
    });
    expect(companyDelete.statusCode, companyDelete.body).toBe(200);
  });

  it("subrecursos de contacto bloquean accesos y mutaciones cross-tenant", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { admin, contactId, crossContactId, companyId } =
      await createLegacyFixture();
    for (const contactoId of [contactId, crossContactId]) {
      await pool.query(
        "INSERT INTO contact_companies(contact_id, company_id) VALUES ($1, $2)",
        [contactoId, companyId],
      );
    }
    await pool.query(
      `INSERT INTO activities(tipo, titulo, entity_type, entity_id, user_id)
       VALUES ('nota', $1, 'contacto', $2, $3)`,
      [`${tag}-cross-timeline`, crossContactId, admin.id],
    );

    for (const path of [
      `/api/contactos/${crossContactId}/timeline`,
      `/api/contactos/${crossContactId}/companies`,
    ]) {
      const denied = await app.inject({
        method: "GET",
        url: path,
        headers: { cookie: cookie(admin) },
      });
      expect(denied.statusCode, denied.body).toBe(404);
    }

    const company = await app.inject({
      method: "GET",
      url: `/api/companies/${companyId}`,
      headers: { cookie: cookie(admin) },
    });
    expect(company.statusCode, company.body).toBe(200);
    expect(company.json().contactos.map((row: any) => row.id)).toEqual([
      contactId,
    ]);

    for (const method of ["POST", "DELETE"] as const) {
      const denied = await app.inject({
        method,
        url:
          method === "POST"
            ? `/api/companies/${companyId}/contacts`
            : `/api/companies/${companyId}/contacts/${crossContactId}`,
        headers: { cookie: cookie(admin) },
        ...(method === "POST"
          ? { payload: { contactoId: crossContactId } }
          : {}),
      });
      expect(denied.statusCode, denied.body).toBe(404);
    }
    expect(
      (
        await pool.query(
          "SELECT 1 FROM contact_companies WHERE contact_id = $1 AND company_id = $2",
          [crossContactId, companyId],
        )
      ).rowCount,
    ).toBe(1);
  });

  it("AUTH_SCOPE_V2=false conserva acceso legado a contactos y companies", async () => {
    process.env.AUTH_SCOPE_V2 = "false";
    const { manager, companyId } = await createLegacyFixture();

    const list = await app.inject({
      method: "GET",
      url: `/api/contactos?limit=100&q=${tag}`,
      headers: { cookie: cookie(manager) },
    });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json().total).toBe(2);

    const detail = await app.inject({
      method: "GET",
      url: `/api/companies/${companyId}`,
      headers: { cookie: cookie(manager) },
    });
    expect(detail.statusCode, detail.body).toBe(200);

    const exported = await app.inject({
      method: "GET",
      url: "/api/contactos/export",
      headers: { cookie: cookie(manager) },
    });
    expect(exported.statusCode, exported.body).toBe(200);
    expect(exported.body).toContain(`${tag}-contact-a`);
    expect(exported.body).toContain(`${tag}-contact-b`);

    const companyCreated = await app.inject({
      method: "POST",
      url: "/api/companies",
      headers: { cookie: cookie(manager) },
      payload: { nombre: `${tag}-legacy-create-company` },
    });
    expect(companyCreated.statusCode, companyCreated.body).toBe(201);
    const contactCreated = await app.inject({
      method: "POST",
      url: "/api/contactos",
      headers: { cookie: cookie(manager) },
      payload: {
        nombre: `${tag}-legacy-create-contact`,
        cargo: "CTO",
        empresaId: companyCreated.json().id,
        email: `${tag}-legacy-create-contact@test.local`,
        telefono: "+525512345678",
      },
    });
    expect(contactCreated.statusCode, contactCreated.body).toBe(201);
  });
});
