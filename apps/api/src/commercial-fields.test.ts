import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { pool } from "./test/setup.js";
import { withLegacyCommercialRows } from "./test/commercialFixtures.js";
import { registerAuthRoutes } from "./routes/index.js";
import { generateToken } from "./services/auth.js";

const tag = `t007-${randomUUID().slice(0, 8)}`;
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
    secret: "t007-commercial-test-secret-with-enough-entropy",
    parseOptions: {},
  });
  await app.register(import("@fastify/multipart"));
  await registerAuthRoutes(app);
  await app.ready();
}, 120_000);

afterEach(async () => {
  process.env.AUTH_SCOPE_V2 = "false";
  await pool.query(
    "DELETE FROM commercial_backfill_conflicts WHERE details->>'tag' = $1",
    [tag],
  );
  await pool.query(
    `DELETE FROM email_subscriptions
     WHERE contacto_id IN (SELECT id FROM contactos WHERE nombre LIKE $1)`,
    [`${tag}-%`],
  );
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
    "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, 'T007', $2)",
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

async function createCompany(
  tenantId: string,
  ownerId: string,
  label: string,
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    "INSERT INTO companies(id, tenant_id, propietario_id, nombre) VALUES ($1, $2, $3, $4)",
    [id, tenantId, ownerId, `${tag}-${label}`],
  );
  return id;
}

async function createOwnedContact(
  tenantId: string,
  ownerId: string,
  companyId: string,
  label: string,
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO contactos(
       id, tenant_id, empresa_id, propietario_id, nombre, cargo, email, telefono
     ) VALUES ($1, $2, $3, $4, $5, 'Owner', $6, '+525500000000')`,
    [
      id,
      tenantId,
      companyId,
      ownerId,
      `${tag}-${label}`,
      `${tag}-${label}@test.local`,
    ],
  );
  await pool.query(
    "INSERT INTO contact_companies(contact_id, company_id) VALUES ($1, $2)",
    [id, companyId],
  );
  return id;
}

async function createLegacyContact(
  tenantId: string,
  label: string,
): Promise<string> {
  const id = randomUUID();
  await withLegacyCommercialRows(pool, async (client) => {
    await client.query(
      `INSERT INTO contactos(id, tenant_id, nombre, cargo, email, telefono)
       VALUES ($1, $2, $3, 'Legacy', $4, '+525500000000')`,
      [id, tenantId, `${tag}-${label}`, `${tag}-${label}@test.local`],
    );
  });
  return id;
}

async function createLegacyCompany(label: string): Promise<string> {
  const id = randomUUID();
  await withLegacyCommercialRows(pool, async (client) => {
    await client.query("INSERT INTO companies(id, nombre) VALUES ($1, $2)", [
      id,
      `${tag}-${label}`,
    ]);
  });
  return id;
}

function validContact(companyId: string, label = "valid") {
  return {
    nombre: `${tag}-${label}`,
    cargo: "CTO",
    empresaId: companyId,
    email: `${tag}-${label}@test.local`,
    telefono: "+52 55 1234 5678",
  };
}

async function importContacts(actor: Actor, csv: string) {
  const boundary = `----t007-${randomUUID()}`;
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

async function createScopeFixture() {
  const tenantId = await createTenant("scope");
  const otherTenantId = await createTenant("scope-other");
  const admin = await createUser(tenantId, "admin", "admin-scope");
  const manager = await createUser(tenantId, "gerencial", "manager-scope");
  const sales = await createUser(tenantId, "ventas", "sales-scope", manager.id);
  const otherManager = await createUser(
    tenantId,
    "gerencial",
    "other-manager-scope",
  );
  const otherSales = await createUser(
    tenantId,
    "ventas",
    "other-sales-scope",
    otherManager.id,
  );
  const admon = await createUser(tenantId, "admon", "admon-scope");
  const cross = await createUser(otherTenantId, "ventas", "cross-scope");
  const companyOwn = await createCompany(tenantId, sales.id, "company-own");
  const companyOther = await createCompany(
    tenantId,
    otherSales.id,
    "company-other",
  );
  const companyLegacy = await createLegacyCompany("company-legacy");
  const companyCross = await createCompany(
    otherTenantId,
    cross.id,
    "company-cross",
  );
  const contactOwn = await createOwnedContact(
    tenantId,
    sales.id,
    companyOwn,
    "contact-own",
  );
  const contactOther = await createOwnedContact(
    tenantId,
    otherSales.id,
    companyOther,
    "contact-other",
  );
  const contactLegacy = await createLegacyContact(tenantId, "contact-legacy");
  const contactCross = await createOwnedContact(
    otherTenantId,
    cross.id,
    companyCross,
    "contact-cross",
  );
  return {
    tenantId,
    otherTenantId,
    admin,
    manager,
    sales,
    otherManager,
    otherSales,
    admon,
    cross,
    companyOwn,
    companyOther,
    companyLegacy,
    companyCross,
    contactOwn,
    contactOther,
    contactLegacy,
    contactCross,
  };
}

describe("T007 altas comerciales con validación de servidor", () => {
  it("rechaza por API cualquier contacto nuevo sin nombre, cargo, empresaId, email o teléfono", async () => {
    const tenantId = await createTenant("required");
    const admin = await createUser(tenantId, "admin", "admin-required");
    const companyId = await createCompany(tenantId, admin.id, "required");

    for (const field of [
      "nombre",
      "cargo",
      "empresaId",
      "email",
      "telefono",
    ] as const) {
      const payload: Record<string, unknown> = validContact(
        companyId,
        `missing-${field}`,
      );
      delete payload[field];
      const response = await app.inject({
        method: "POST",
        url: "/api/contactos",
        headers: { cookie: cookie(admin) },
        payload,
      });
      expect(response.statusCode, `${field}: ${response.body}`).toBe(400);
    }

    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS count FROM contactos WHERE nombre LIKE $1",
          [`${tag}-missing-%`],
        )
      ).rows[0].count,
    ).toBe(0);
  });

  it("rechaza empresa nueva sin nombre, sin aceptar tenantId del cliente", async () => {
    const tenantId = await createTenant("company-required");
    const otherTenantId = await createTenant("company-other");
    const admin = await createUser(tenantId, "admin", "admin-company-required");

    for (const nombre of [undefined, "", "   "]) {
      const response = await app.inject({
        method: "POST",
        url: "/api/companies",
        headers: { cookie: cookie(admin) },
        payload: { nombre, tenantId: otherTenantId },
      });
      expect(response.statusCode, response.body).toBe(400);
    }
  });

  it("asigna tenant/owner del actor y persiste complementarios, email/teléfono normalizados y N:M", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const tenantId = await createTenant("defaults");
    const otherTenantId = await createTenant("defaults-other");
    const admin = await createUser(tenantId, "admin", "admin-defaults");

    const company = await app.inject({
      method: "POST",
      url: "/api/companies",
      headers: { cookie: cookie(admin) },
      payload: {
        nombre: `${tag}-company-defaults`,
        tenantId: otherTenantId,
        razonSocial: "BlackIT SA de CV",
        direccion: "Av. Principal 123",
        ciudad: "Monterrey",
        estado: "NL",
        vertical: "PyMe",
        giro: "Tecnología y Desarrollo",
        origen: "Referidor",
        condicionesCompra: "30 días",
      },
    });
    expect(company.statusCode, company.body).toBe(201);
    expect(company.json()).toMatchObject({
      tenantId,
      propietarioId: admin.id,
      razonSocial: "BlackIT SA de CV",
      direccion: "Av. Principal 123",
      ciudad: "Monterrey",
      estado: "NL",
      vertical: "PyMe",
      giro: "Tecnología y Desarrollo",
      origen: "Referidor",
      condicionesCompra: "30 días",
    });

    const contact = await app.inject({
      method: "POST",
      url: "/api/contactos",
      headers: { cookie: cookie(admin) },
      payload: {
        ...validContact(company.json().id, "contact-defaults"),
        email: `  T007-DEFAULTS@Test.Local  `,
        telefono: " +52 (55) 1234-5678 ",
        rol: "Director de TI",
        ubicacion: "Monterrey, NL",
        tipo: "tomador_decision",
        empresa: "Texto legado conservado",
      },
    });
    expect(contact.statusCode, contact.body).toBe(201);
    expect(contact.json()).toMatchObject({
      tenantId,
      empresaId: company.json().id,
      propietarioId: admin.id,
      email: "t007-defaults@test.local",
      telefono: "+525512345678",
      rol: "Director de TI",
      ubicacion: "Monterrey, NL",
      tipo: "tomador_decision",
      empresa: "Texto legado conservado",
    });
    expect(
      (
        await pool.query(
          "SELECT 1 FROM contact_companies WHERE contact_id = $1 AND company_id = $2",
          [contact.json().id, company.json().id],
        )
      ).rowCount,
    ).toBe(1);
  });

  it("valida catálogos por HTTP y preserva valores históricos sin cambios", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const tenantId = await createTenant("catalogs");
    const admin = await createUser(tenantId, "admin", "admin-catalogs");

    const invalid = await app.inject({
      method: "POST",
      url: "/api/companies",
      headers: { cookie: cookie(admin) },
      payload: { nombre: `${tag}-catalog-invalid`, vertical: "Otra" },
    });
    expect(invalid.statusCode, invalid.body).toBe(400);
    expect(invalid.json()).toMatchObject({
      code: "CATALOG_VALUE_INVALID",
      field: "vertical",
    });
    const malformed = await app.inject({
      method: "POST",
      url: "/api/companies",
      headers: { cookie: cookie(admin) },
      payload: { nombre: `${tag}-catalog-array`, vertical: ["OT"] },
    });
    expect(malformed.statusCode, malformed.body).toBe(400);
    expect(malformed.json()).toMatchObject({
      code: "CATALOG_VALUE_INVALID",
      field: "vertical",
    });

    const created = await app.inject({
      method: "POST",
      url: "/api/companies",
      headers: { cookie: cookie(admin) },
      payload: {
        nombre: `${tag}-catalog-valid`,
        vertical: "PyMe",
        giro: "SOCAP",
        origen: "Partner",
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const companyId = created.json().id;
    await pool.query(
      "UPDATE companies SET vertical = 'Vertical histórica', giro = 'Giro histórico', origen = 'Referido histórico' WHERE id = $1",
      [companyId],
    );

    const preserved = await app.inject({
      method: "PUT",
      url: `/api/companies/${companyId}`,
      headers: { cookie: cookie(admin) },
      payload: {
        vertical: "Vertical histórica",
        giro: "Giro histórico",
        origen: "Referido histórico",
        condicionesCompra: "45 días",
      },
    });
    expect(preserved.statusCode, preserved.body).toBe(200);
    expect(preserved.json()).toMatchObject({
      vertical: "Vertical histórica",
      giro: "Giro histórico",
      origen: "Referido histórico",
      condicionesCompra: "45 días",
    });

    const changed = await app.inject({
      method: "PUT",
      url: `/api/companies/${companyId}`,
      headers: { cookie: cookie(admin) },
      payload: { giro: "Giro histórico editado" },
    });
    expect(changed.statusCode, changed.body).toBe(400);
    expect(changed.json()).toMatchObject({
      code: "CATALOG_VALUE_INVALID",
      field: "giro",
    });
    expect(
      (
        await pool.query("SELECT giro FROM companies WHERE id = $1", [
          companyId,
        ])
      ).rows[0].giro,
    ).toBe("Giro histórico");
  });

  it("resuelve owner por rol y rechaza empresa, owner o tipo fuera de alcance", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const tenantId = await createTenant("roles");
    const otherTenantId = await createTenant("roles-other");
    const admin = await createUser(tenantId, "admin", "admin-roles");
    const manager = await createUser(tenantId, "gerencial", "manager-roles");
    const sales = await createUser(
      tenantId,
      "ventas",
      "sales-roles",
      manager.id,
    );
    const otherManager = await createUser(
      tenantId,
      "gerencial",
      "other-manager",
    );
    const otherSales = await createUser(
      tenantId,
      "ventas",
      "other-sales",
      otherManager.id,
    );
    const cross = await createUser(otherTenantId, "ventas", "cross-roles");
    const admon = await createUser(tenantId, "admon", "admon-roles");
    const companyId = await createCompany(tenantId, sales.id, "roles");
    const crossCompanyId = await createCompany(
      otherTenantId,
      cross.id,
      "cross",
    );

    const assigned = await app.inject({
      method: "POST",
      url: "/api/contactos",
      headers: { cookie: cookie(manager) },
      payload: {
        ...validContact(companyId, "assigned"),
        propietarioId: sales.id,
      },
    });
    expect(assigned.statusCode, assigned.body).toBe(201);
    expect(assigned.json().propietarioId).toBe(sales.id);

    for (const ownerId of [otherSales.id, cross.id, null]) {
      const denied = await app.inject({
        method: "POST",
        url: "/api/contactos",
        headers: { cookie: cookie(manager) },
        payload: {
          ...validContact(companyId, `owner-denied-${String(ownerId)}`),
          propietarioId: ownerId,
        },
      });
      expect(denied.statusCode, denied.body).toBe(403);
    }

    const own = await app.inject({
      method: "POST",
      url: "/api/contactos",
      headers: { cookie: cookie(sales) },
      payload: {
        ...validContact(companyId, "sales-own"),
        propietarioId: otherSales.id,
      },
    });
    expect(own.statusCode, own.body).toBe(201);
    expect(own.json().propietarioId).toBe(sales.id);

    const readOnly = await app.inject({
      method: "POST",
      url: "/api/contactos",
      headers: { cookie: cookie(admon) },
      payload: validContact(companyId, "admon-denied"),
    });
    expect(readOnly.statusCode, readOnly.body).toBe(403);

    const crossCompany = await app.inject({
      method: "POST",
      url: "/api/contactos",
      headers: { cookie: cookie(admin) },
      payload: validContact(crossCompanyId, "cross-company"),
    });
    expect(crossCompany.statusCode, crossCompany.body).toBe(404);

    const invalidType = await app.inject({
      method: "POST",
      url: "/api/contactos",
      headers: { cookie: cookie(admin) },
      payload: { ...validContact(companyId, "invalid-type"), tipo: "socio" },
    });
    expect(invalidType.statusCode, invalidType.body).toBe(400);
  });

  it("bajo V2 lista, detalle y export usan owner/tenant reales y dejan legado sólo a Admin", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      admin,
      manager,
      sales,
      admon,
      companyOwn,
      companyOther,
      companyLegacy,
      contactOwn,
      contactOther,
      contactLegacy,
      contactCross,
    } = await createScopeFixture();

    for (const [actor, contactTotal, companyTotal] of [
      [manager, 1, 1],
      [sales, 1, 1],
      [admin, 3, 3],
      [admon, 2, 2],
    ] as const) {
      for (const [path, total] of [
        ["/api/contactos", contactTotal],
        ["/api/companies", companyTotal],
      ] as const) {
        const response = await app.inject({
          method: "GET",
          url: `${path}?limit=100&q=${tag}`,
          headers: { cookie: cookie(actor) },
        });
        expect(response.statusCode, response.body).toBe(200);
        expect(response.json().total).toBe(total);
      }
    }

    const ownDetail = await app.inject({
      method: "GET",
      url: `/api/companies/${companyOwn}`,
      headers: { cookie: cookie(manager) },
    });
    expect(ownDetail.statusCode, ownDetail.body).toBe(200);
    expect(ownDetail.json().contactos.map((row: any) => row.id)).toContain(
      contactOwn,
    );
    for (const [actor, id] of [
      [manager, companyOther],
      [manager, companyLegacy],
      [admon, companyLegacy],
    ] as const) {
      const denied = await app.inject({
        method: "GET",
        url: `/api/companies/${id}`,
        headers: { cookie: cookie(actor) },
      });
      expect(denied.statusCode, denied.body).toBe(404);
    }
    const legacyDetail = await app.inject({
      method: "GET",
      url: `/api/companies/${companyLegacy}`,
      headers: { cookie: cookie(admin) },
    });
    expect(legacyDetail.statusCode, legacyDetail.body).toBe(200);

    for (const path of ["/api/contactos/export", "/api/companies/export"]) {
      const exported = await app.inject({
        method: "GET",
        url: path,
        headers: { cookie: cookie(manager) },
      });
      expect(exported.statusCode, exported.body).toBe(200);
      expect(exported.body).toContain(
        path.includes("contactos")
          ? `${tag}-contact-own`
          : `${tag}-company-own`,
      );
      for (const hidden of [
        "contact-other",
        "contact-legacy",
        "contact-cross",
        "company-other",
        "company-legacy",
        "company-cross",
      ]) {
        expect(exported.body).not.toContain(`${tag}-${hidden}`);
      }
    }
    const adminCsv = await app.inject({
      method: "GET",
      url: "/api/contactos/export",
      headers: { cookie: cookie(admin) },
    });
    expect(adminCsv.body).toContain(`${tag}-contact-legacy`);
    expect(adminCsv.body).toContain(sales.id);
    expect(adminCsv.body).not.toContain(`${tag}-contact-cross`);
    expect(contactOther).not.toBe(contactLegacy);
  });

  it("mutaciones y bulk respetan owner, jerarquía, tenant y legado sin fail-open", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const {
      tenantId,
      admin,
      manager,
      sales,
      otherSales,
      admon,
      companyOwn,
      companyOther,
      companyLegacy,
      companyCross,
      contactOwn,
      contactOther,
      contactLegacy,
      contactCross,
    } = await createScopeFixture();

    const updated = await app.inject({
      method: "PUT",
      url: `/api/contactos/${contactOwn}`,
      headers: { cookie: cookie(manager) },
      payload: { cargo: "CISO" },
    });
    expect(updated.statusCode, updated.body).toBe(200);
    for (const [actor, id, expected] of [
      [manager, contactOther, 404],
      [admon, contactOwn, 403],
      [manager, contactLegacy, 404],
      [admin, contactCross, 404],
    ] as const) {
      const denied = await app.inject({
        method: "PUT",
        url: `/api/contactos/${id}`,
        headers: { cookie: cookie(actor) },
        payload: { cargo: "No autorizado" },
      });
      expect(denied.statusCode, denied.body).toBe(expected);
    }
    const salesReassign = await app.inject({
      method: "PUT",
      url: `/api/contactos/${contactOwn}`,
      headers: { cookie: cookie(sales) },
      payload: { propietarioId: manager.id },
    });
    expect(salesReassign.statusCode, salesReassign.body).toBe(403);
    const managerReassign = await app.inject({
      method: "PUT",
      url: `/api/contactos/${contactOwn}`,
      headers: { cookie: cookie(manager) },
      payload: { propietarioId: otherSales.id },
    });
    expect(managerReassign.statusCode, managerReassign.body).toBe(403);
    const assignLegacy = await app.inject({
      method: "PUT",
      url: `/api/contactos/${contactLegacy}`,
      headers: { cookie: cookie(admin) },
      payload: { propietarioId: sales.id, empresaId: companyOwn },
    });
    expect(assignLegacy.statusCode, assignLegacy.body).toBe(200);
    const visibleAfterAssign = await app.inject({
      method: "GET",
      url: `/api/contactos/${contactLegacy}/timeline`,
      headers: { cookie: cookie(manager) },
    });
    expect(visibleAfterAssign.statusCode, visibleAfterAssign.body).toBe(200);

    const companyUpdate = await app.inject({
      method: "PUT",
      url: `/api/companies/${companyOwn}`,
      headers: { cookie: cookie(manager) },
      payload: { ciudad: "CDMX" },
    });
    expect(companyUpdate.statusCode, companyUpdate.body).toBe(200);
    for (const [actor, id] of [
      [manager, companyOther],
      [manager, companyLegacy],
      [admin, companyCross],
    ] as const) {
      const denied = await app.inject({
        method: "PUT",
        url: `/api/companies/${id}`,
        headers: { cookie: cookie(actor) },
        payload: { ciudad: "No autorizado" },
      });
      expect(denied.statusCode, denied.body).toBe(404);
    }
    const assignCompanyLegacy = await app.inject({
      method: "PUT",
      url: `/api/companies/${companyLegacy}`,
      headers: { cookie: cookie(admin) },
      payload: { tenantId: "spoofed", propietarioId: sales.id },
    });
    expect(assignCompanyLegacy.statusCode, assignCompanyLegacy.body).toBe(200);
    expect(assignCompanyLegacy.json().tenantId).toBe(tenantId);
    const companyVisibleAfterAssign = await app.inject({
      method: "GET",
      url: `/api/companies/${companyLegacy}`,
      headers: { cookie: cookie(manager) },
    });
    expect(
      companyVisibleAfterAssign.statusCode,
      companyVisibleAfterAssign.body,
    ).toBe(200);

    for (const actor of [manager, sales, admon]) {
      const denied = await app.inject({
        method: "DELETE",
        url: `/api/contactos/${contactOwn}`,
        headers: { cookie: cookie(actor) },
      });
      expect(denied.statusCode, denied.body).toBe(403);
    }
    const bulkDelete = await app.inject({
      method: "POST",
      url: "/api/contactos/bulk",
      headers: { cookie: cookie(manager) },
      payload: { ids: [contactOwn], action: "delete", payload: {} },
    });
    expect(bulkDelete.statusCode, bulkDelete.body).toBe(403);
    const crossBulk = await app.inject({
      method: "POST",
      url: "/api/contactos/bulk",
      headers: { cookie: cookie(admin) },
      payload: { ids: [contactCross], action: "delete", payload: {} },
    });
    expect(crossBulk.statusCode, crossBulk.body).toBe(200);
    expect(crossBulk.json().succeeded).toEqual([]);
    expect(crossBulk.json().failed).toHaveLength(1);
    const crossCompanyDelete = await app.inject({
      method: "DELETE",
      url: `/api/companies/${companyCross}`,
      headers: { cookie: cookie(admin) },
    });
    expect(crossCompanyDelete.statusCode, crossCompanyDelete.body).toBe(404);
    expect(
      (
        await pool.query(
          "SELECT 1 FROM contact_companies WHERE contact_id = $1 AND company_id = $2",
          [contactCross, companyCross],
        )
      ).rowCount,
    ).toBe(1);
  });

  it("no permite vaciar obligatorios ni owner al actualizar registros asignados", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const tenantId = await createTenant("update-required");
    const admin = await createUser(tenantId, "admin", "admin-update-required");
    const companyId = await createCompany(
      tenantId,
      admin.id,
      "update-required",
    );
    const contactId = await createOwnedContact(
      tenantId,
      admin.id,
      companyId,
      "update-required",
    );

    for (const [url, payload] of [
      [`/api/contactos/${contactId}`, { cargo: null }],
      [`/api/contactos/${contactId}`, { propietarioId: null }],
      [`/api/companies/${companyId}`, { propietarioId: null }],
    ] as const) {
      const response = await app.inject({
        method: "PUT",
        url,
        headers: { cookie: cookie(admin) },
        payload,
      });
      expect(response.statusCode, response.body).toBe(400);
    }
  });

  it("el alta manual desde suscripciones usa el mismo contrato comercial", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const tenantId = await createTenant("subscription-create");
    const admin = await createUser(
      tenantId,
      "admin",
      "admin-subscription-create",
    );
    const companyId = await createCompany(
      tenantId,
      admin.id,
      "subscription-create",
    );
    const email = `${tag}-subscription-create@test.local`;

    const incomplete = await app.inject({
      method: "POST",
      url: "/api/email-subscriptions",
      headers: { cookie: cookie(admin) },
      payload: { nombre: `${tag}-subscription-create`, email },
    });
    expect(incomplete.statusCode, incomplete.body).toBe(400);

    const created = await app.inject({
      method: "POST",
      url: "/api/email-subscriptions",
      headers: { cookie: cookie(admin) },
      payload: {
        ...validContact(companyId, "subscription-create"),
        telefono: "+525512345678",
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const result = await pool.query(
      `SELECT empresa_id, propietario_id FROM contactos WHERE email = $1`,
      [email],
    );
    expect(result.rows[0]).toEqual({
      empresa_id: companyId,
      propietario_id: admin.id,
    });
  });

  it("import aplica los mismos obligatorios, owner default y empresa relacional", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const tenantId = await createTenant("import");
    const admin = await createUser(tenantId, "admin", "admin-import");
    const companyId = await createCompany(tenantId, admin.id, "import");

    const missing = await importContacts(
      admin,
      `nombre,email\n${tag}-import-missing,${tag}-import-missing@test.local`,
    );
    expect(missing.statusCode, missing.body).toBe(200);
    expect(missing.json()).toMatchObject({ created: 0, totalErrors: 1 });
    expect(
      (
        await pool.query("SELECT 1 FROM contactos WHERE nombre = $1", [
          `${tag}-import-missing`,
        ])
      ).rowCount,
    ).toBe(0);

    const valid = await importContacts(
      admin,
      [
        "nombre,cargo,empresaId,email,telefono,rol,ubicacion,tipo",
        `${tag}-import-valid,CEO,${companyId},${tag}-import-valid@test.local,+52 55 0000 0000,Fundador,CDMX,dueno`,
      ].join("\n"),
    );
    expect(valid.statusCode, valid.body).toBe(200);
    expect(valid.json()).toMatchObject({ created: 1, totalErrors: 0 });
    const stored = await pool.query(
      `SELECT id, empresa_id, propietario_id, telefono, rol, ubicacion, tipo
       FROM contactos WHERE nombre = $1`,
      [`${tag}-import-valid`],
    );
    expect(stored.rows[0]).toMatchObject({
      empresa_id: companyId,
      propietario_id: admin.id,
      telefono: "+525500000000",
      rol: "Fundador",
      ubicacion: "CDMX",
      tipo: "dueno",
    });
    expect(
      (
        await pool.query(
          "SELECT 1 FROM contact_companies WHERE contact_id = $1 AND company_id = $2",
          [stored.rows[0].id, companyId],
        )
      ).rowCount,
    ).toBe(1);
  });

  it("bandeja de conflictos es Admin-only y aísla tenants", async () => {
    const tenantId = await createTenant("review");
    const otherTenantId = await createTenant("review-other");
    const admin = await createUser(tenantId, "admin", "admin-review");
    const superadmin = await createUser(tenantId, "superadmin", "super-review");
    const manager = await createUser(tenantId, "gerencial", "manager-review");
    for (const [id, tenant, status] of [
      [randomUUID(), tenantId, "pending"],
      [randomUUID(), tenantId, "resolved"],
      [randomUUID(), otherTenantId, "pending"],
    ] as const) {
      await pool.query(
        `INSERT INTO commercial_backfill_conflicts(
           migration_version, entity_type, entity_id, conflict_type, tenant_id, status, details
         ) VALUES ('003', 'contacto', $1, 'company_ambiguous', $2, $3, $4::jsonb)`,
        [id, tenant, status, JSON.stringify({ tag })],
      );
    }

    for (const [actor, expectedTotal] of [
      [admin, 1],
      [superadmin, 2],
    ] as const) {
      const response = await app.inject({
        method: "GET",
        url: "/api/commercial-backfill/conflicts?status=pending",
        headers: { cookie: cookie(actor) },
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().total).toBe(expectedTotal);
      expect(
        response.json().data.every((row: any) => row.status === "pending"),
      ).toBe(true);
      if (actor.role === "admin") {
        expect(response.json().data[0].tenantId).toBe(tenantId);
      } else {
        expect(
          response
            .json()
            .data.map((row: any) => row.tenantId)
            .sort(),
        ).toEqual([otherTenantId, tenantId].sort());
      }
    }
    const denied = await app.inject({
      method: "GET",
      url: "/api/commercial-backfill/conflicts",
      headers: { cookie: cookie(manager) },
    });
    expect(denied.statusCode, denied.body).toBe(403);
  });

  it("OFF conserva lectura legada y crea con owner del actor sin aceptar reasignación", async () => {
    process.env.AUTH_SCOPE_V2 = "false";
    const { manager, otherSales, companyOwn, companyLegacy, contactCross } =
      await createScopeFixture();

    for (const path of ["/api/contactos", "/api/companies"]) {
      const response = await app.inject({
        method: "GET",
        url: `${path}?limit=100&q=${tag}`,
        headers: { cookie: cookie(manager) },
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().total).toBe(4);
    }
    const legacyDetail = await app.inject({
      method: "GET",
      url: `/api/companies/${companyLegacy}`,
      headers: { cookie: cookie(manager) },
    });
    expect(legacyDetail.statusCode, legacyDetail.body).toBe(200);
    const exported = await app.inject({
      method: "GET",
      url: "/api/contactos/export",
      headers: { cookie: cookie(manager) },
    });
    expect(exported.body).toContain(`${tag}-contact-cross`);
    expect(contactCross).toBeDefined();

    const created = await app.inject({
      method: "POST",
      url: "/api/contactos",
      headers: { cookie: cookie(manager) },
      payload: {
        ...validContact(companyOwn, "off-create"),
        propietarioId: otherSales.id,
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json().propietarioId).toBe(manager.id);
  });
});

describe("catálogos comerciales editables (giro)", () => {
  it("admin agrega giro, se usa en una empresa y ocultarlo conserva el valor", async () => {
    const tenantId = await createTenant("catalogos");
    const admin = await createUser(tenantId, "admin", "admin-catalogos");
    const vendedor = await createUser(tenantId, "ventas", "vendedor-catalogos");

    // GET inicial: base incluye Automotriz y no hay personalizados
    const before = await app.inject({
      method: "GET",
      url: "/api/catalogs/giro",
      headers: { cookie: cookie(admin) },
    });
    expect(before.statusCode, before.body).toBe(200);
    expect(before.json().values).toContain("Automotriz");
    expect(before.json().custom).toEqual([]);
    expect(before.json().hidden).toEqual([]);

    // Agregar giro personalizado (admin) — se hace trim
    const added = await app.inject({
      method: "POST",
      url: "/api/catalogs/giro",
      headers: { cookie: cookie(admin) },
      payload: { value: "  Aeroespacial " },
    });
    expect(added.statusCode, added.body).toBe(200);
    expect(added.json().values).toContain("Aeroespacial");
    const customId = added.json().custom[0].id;

    // Duplicado: idempotente
    const duplicated = await app.inject({
      method: "POST",
      url: "/api/catalogs/giro",
      headers: { cookie: cookie(admin) },
      payload: { value: "Aeroespacial" },
    });
    expect(duplicated.statusCode, duplicated.body).toBe(200);
    expect(duplicated.json().custom).toHaveLength(1);

    // Un vendedor no puede administrar el catálogo
    const forbidden = await app.inject({
      method: "POST",
      url: "/api/catalogs/giro",
      headers: { cookie: cookie(vendedor) },
      payload: { value: "Textil" },
    });
    expect(forbidden.statusCode, forbidden.body).toBe(403);

    // La empresa acepta el giro personalizado
    const companyId = await createCompany(tenantId, admin.id, "emp-catalogo");
    const accepted = await app.inject({
      method: "PUT",
      url: `/api/companies/${companyId}`,
      headers: { cookie: cookie(admin) },
      payload: { giro: "Aeroespacial" },
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    expect(accepted.json().giro).toBe("Aeroespacial");

    // Un giro que no está en el catálogo se rechaza
    const rejected = await app.inject({
      method: "PUT",
      url: `/api/companies/${companyId}`,
      headers: { cookie: cookie(admin) },
      payload: { giro: "Giro Inexistente" },
    });
    expect(rejected.statusCode, rejected.body).toBe(400);
    expect(rejected.json().code).toBe("CATALOG_VALUE_INVALID");

    // Ocultar el giro (DELETE lógico): la empresa conserva su valor guardado
    const removed = await app.inject({
      method: "DELETE",
      url: `/api/catalogs/giro/${customId}`,
      headers: { cookie: cookie(admin) },
    });
    expect(removed.statusCode, removed.body).toBe(200);
    expect(removed.json().custom).toEqual([]);
    expect(removed.json().hidden.map((h: any) => h.value)).toContain(
      "Aeroespacial",
    );
    const [row] = (
      await pool.query("SELECT giro FROM companies WHERE id = $1", [companyId])
    ).rows;
    expect(row.giro).toBe("Aeroespacial");
  });

  it("oculta un giro base, lo excluye de la validación y permite restaurarlo", async () => {
    const tenantId = await createTenant("catalogo-base");
    const admin = await createUser(tenantId, "admin", "admin-base");

    // Ocultar un giro base (Político)
    const hidden = await app.inject({
      method: "POST",
      url: "/api/catalogs/giro/ocultar",
      headers: { cookie: cookie(admin) },
      payload: { value: "Político" },
    });
    expect(hidden.statusCode, hidden.body).toBe(200);
    expect(hidden.json().values).not.toContain("Político");
    expect(hidden.json().hidden.map((h: any) => h.value)).toContain("Político");

    // Nuevas empresas no pueden usar el giro oculto
    const companyId = await createCompany(tenantId, admin.id, "emp-base");
    const rejected = await app.inject({
      method: "PUT",
      url: `/api/companies/${companyId}`,
      headers: { cookie: cookie(admin) },
      payload: { giro: "Político" },
    });
    expect(rejected.statusCode, rejected.body).toBe(400);
    expect(rejected.json().code).toBe("CATALOG_VALUE_INVALID");

    // Restaurar el giro base
    const restored = await app.inject({
      method: "POST",
      url: "/api/catalogs/giro",
      headers: { cookie: cookie(admin) },
      payload: { value: "Político" },
    });
    expect(restored.statusCode, restored.body).toBe(200);
    expect(restored.json().values).toContain("Político");
    expect(restored.json().hidden).toEqual([]);

    // Y ya se puede usar de nuevo
    const accepted = await app.inject({
      method: "PUT",
      url: `/api/companies/${companyId}`,
      headers: { cookie: cookie(admin) },
      payload: { giro: "Político" },
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
  });

  it("rechaza catálogos no editables y valores vacíos", async () => {
    const tenantId = await createTenant("catalogos-404");
    const admin = await createUser(tenantId, "admin", "admin-catalogos-404");

    const missing = await app.inject({
      method: "GET",
      url: "/api/catalogs/vertical",
      headers: { cookie: cookie(admin) },
    });
    expect(missing.statusCode, missing.body).toBe(404);

    const empty = await app.inject({
      method: "POST",
      url: "/api/catalogs/giro",
      headers: { cookie: cookie(admin) },
      payload: { value: "   " },
    });
    expect(empty.statusCode, empty.body).toBe(400);

    const emptyHide = await app.inject({
      method: "POST",
      url: "/api/catalogs/giro/ocultar",
      headers: { cookie: cookie(admin) },
      payload: { value: "   " },
    });
    expect(emptyHide.statusCode, emptyHide.body).toBe(400);
  });
});
