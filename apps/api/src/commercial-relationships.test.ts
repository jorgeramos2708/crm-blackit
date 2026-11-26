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
import { registerAuthRoutes } from "./routes/index.js";
import { generateToken } from "./services/auth.js";

const storageMocks = vi.hoisted(() => ({
  putObject: vi.fn(),
  statObject: vi.fn(),
  getObject: vi.fn(),
  removeObject: vi.fn(),
}));
vi.mock("./services/storage.js", () => ({
  bucketName: () => "t009-test",
  storage: () => storageMocks,
}));

const tag = `t009-${randomUUID().slice(0, 8)}`;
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
    secret: "t009-commercial-test-secret-with-enough-entropy",
    parseOptions: {},
  });
  await app.register(import("@fastify/multipart"));
  await registerAuthRoutes(app);
  await app.ready();
}, 120_000);

beforeEach(() => {
  storageMocks.putObject.mockReset().mockResolvedValue(undefined);
  storageMocks.statObject.mockReset().mockResolvedValue({
    size: 4,
    metaData: { "content-type": "application/pdf" },
  });
  storageMocks.getObject.mockReset().mockResolvedValue(Readable.from(["data"]));
  storageMocks.removeObject.mockReset().mockResolvedValue(undefined);
});

afterEach(async () => {
  process.env.AUTH_SCOPE_V2 = "false";
  await pool.query("DELETE FROM archivos WHERE nombre LIKE $1", [`${tag}-%`]);
  await pool.query(
    "DELETE FROM presupuestos WHERE folio IN (SELECT folio FROM presupuestos WHERE notas LIKE $1)",
    [`${tag}-%`],
  );
  await pool.query(
    "DELETE FROM commercial_backfill_conflicts WHERE details->>'tag' = $1",
    [tag],
  );
  await pool.query("DELETE FROM activities WHERE titulo LIKE $1", [`${tag}-%`]);
  await pool.query("DELETE FROM oportunidades WHERE nombre LIKE $1", [
    `${tag}-%`,
  ]);
  await pool.query(
    "DELETE FROM contact_companies WHERE contact_id IN (SELECT id FROM contactos WHERE nombre LIKE $1) OR company_id IN (SELECT id FROM companies WHERE nombre LIKE $1)",
    [`${tag}-%`],
  );
  await pool.query("DELETE FROM contactos WHERE nombre LIKE $1", [`${tag}-%`]);
  await pool.query("DELETE FROM companies WHERE nombre LIKE $1", [`${tag}-%`]);
  await pool.query(
    "DELETE FROM pipeline_stages WHERE pipeline_id IN (SELECT id FROM pipelines WHERE nombre LIKE $1)",
    [`${tag}-%`],
  );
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
    "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, 'T009', $2)",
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
  return `token=${generateToken({ id: actor.id, email: actor.email, name: actor.name, role: actor.role, v: 0 })}`;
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

async function createContact(
  tenantId: string,
  ownerId: string,
  companyId: string,
  label: string,
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO contactos(id, tenant_id, empresa_id, propietario_id, nombre, cargo, email, telefono)
     VALUES ($1, $2, $3, $4, $5, 'Owner', $6, '+525****0000')`,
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

async function createPipeline(
  label = "pipeline",
): Promise<{ pipelineId: string; stageId: string }> {
  const pipelineId = randomUUID();
  const stageId = randomUUID();
  await pool.query("INSERT INTO pipelines(id, nombre) VALUES ($1, $2)", [
    pipelineId,
    `${tag}-${label}`,
  ]);
  await pool.query(
    "INSERT INTO pipeline_stages(id, pipeline_id, nombre) VALUES ($1, $2, 'Nuevo')",
    [stageId, pipelineId],
  );
  return { pipelineId, stageId };
}

async function createBase(label: string) {
  const tenantId = await createTenant(label);
  const admin = await createUser(tenantId, "admin", `admin-${label}`);
  const companyId = await createCompany(tenantId, admin.id, `company-${label}`);
  const contactId = await createContact(
    tenantId,
    admin.id,
    companyId,
    `contact-${label}`,
  );
  const pipeline = await createPipeline(label);
  return { tenantId, admin, companyId, contactId, pipeline };
}

async function uploadQuoteFile(
  actor: Actor,
  quoteId: string,
  label: string,
  mime = "application/pdf",
) {
  const boundary = `----t009-${randomUUID()}`;
  const extension = mime === "application/pdf" ? "pdf" : "txt";
  const payload = Buffer.from(
    [
      `--${boundary}\r\nContent-Disposition: form-data; name="entityType"\r\n\r\npresupuesto`,
      `--${boundary}\r\nContent-Disposition: form-data; name="entityId"\r\n\r\n${quoteId}`,
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${tag}-${label}.${extension}"\r\nContent-Type: ${mime}\r\n\r\ndata`,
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

describe("T009 relación empresa → oportunidad → cotización", () => {
  it("exige empresa relacional en oportunidades nuevas con el flag OFF", async () => {
    process.env.AUTH_SCOPE_V2 = "false";
    const { admin, companyId, contactId, pipeline } =
      await createBase("required-company");
    const payload = {
      nombre: `${tag}-opportunity`,
      pipelineId: pipeline.pipelineId,
      stageId: pipeline.stageId,
      contactoId: contactId,
      importe: 1250,
    };

    const missing = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(admin) },
      payload,
    });
    expect(missing.statusCode, missing.body).toBe(400);
    expect(missing.json().code).toBe("EMPRESA_REQUIRED");

    const created = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(admin) },
      payload: { ...payload, empresaId: companyId },
    });
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json()).toMatchObject({
      empresaId: companyId,
      contactoId: contactId,
      importe: 1250,
    });
    const exported = await app.inject({
      method: "GET",
      url: "/api/oportunidades/export",
      headers: { cookie: cookie(admin) },
    });
    expect(exported.statusCode, exported.body).toBe(200);
    expect(exported.body).toContain("empresaId,esPrincipal");
    expect(exported.body).toContain("importe,importeManual");
    expect(exported.body).toContain(companyId);
  });

  it("admite como máximo una oportunidad principal abierta por empresa y pipeline", async () => {
    const { admin, companyId, contactId, pipeline } =
      await createBase("principal");
    const payload = {
      nombre: `${tag}-principal`,
      pipelineId: pipeline.pipelineId,
      stageId: pipeline.stageId,
      contactoId: contactId,
      empresaId: companyId,
      esPrincipal: true,
    };
    const first = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(admin) },
      payload,
    });
    expect(first.statusCode, first.body).toBe(201);
    expect(first.json().esPrincipal).toBe(true);

    const duplicate = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(admin) },
      payload: { ...payload, nombre: `${tag}-principal-duplicate` },
    });
    expect(duplicate.statusCode, duplicate.body).toBe(409);
    expect(duplicate.json().code).toBe("PRINCIPAL_CONFLICT");

    const otherPipeline = await createPipeline("principal-other");
    const allowed = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(admin) },
      payload: {
        ...payload,
        nombre: `${tag}-principal-other-pipeline`,
        pipelineId: otherPipeline.pipelineId,
        stageId: otherPipeline.stageId,
      },
    });
    expect(allowed.statusCode, allowed.body).toBe(201);
    const duplicateOnUpdate = await app.inject({
      method: "PUT",
      url: `/api/oportunidades/${allowed.json().id}`,
      headers: { cookie: cookie(admin) },
      payload: {
        pipelineId: pipeline.pipelineId,
        stageId: pipeline.stageId,
        esPrincipal: true,
      },
    });
    expect(duplicateOnUpdate.statusCode, duplicateOnUpdate.body).toBe(409);
    expect(duplicateOnUpdate.json().code).toBe("PRINCIPAL_CONFLICT");
  });

  it("requiere oportunidad en cotizaciones nuevas y hereda empresa/contacto sin aceptar vínculos contradictorios", async () => {
    const { admin, companyId, contactId, pipeline } =
      await createBase("quote-parent");
    const otherCompany = await createCompany(
      admin.tenantId,
      admin.id,
      "quote-other-company",
    );
    const otherContact = await createContact(
      admin.tenantId,
      admin.id,
      otherCompany,
      "quote-other-contact",
    );
    const opportunity = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(admin) },
      payload: {
        nombre: `${tag}-quote-parent-opportunity`,
        pipelineId: pipeline.pipelineId,
        stageId: pipeline.stageId,
        contactoId: contactId,
        empresaId: companyId,
        importe: 900,
      },
    });
    expect(opportunity.statusCode, opportunity.body).toBe(201);

    const missingParent = await app.inject({
      method: "POST",
      url: "/api/presupuestos",
      headers: { cookie: cookie(admin) },
      payload: {
        notas: `${tag}-quote-missing-parent`,
        items: [{ descripcion: "Servicio", cantidad: 1, precio: 100 }],
      },
    });
    expect(missingParent.statusCode, missingParent.body).toBe(400);
    expect(missingParent.json().code).toBe("OPPORTUNITY_REQUIRED");

    const contradictory = await app.inject({
      method: "POST",
      url: "/api/presupuestos",
      headers: { cookie: cookie(admin) },
      payload: {
        oportunidadId: opportunity.json().id,
        empresaId: otherCompany,
        contactoId: otherContact,
        items: [{ descripcion: "Servicio", cantidad: 1, precio: 100 }],
      },
    });
    expect(contradictory.statusCode, contradictory.body).toBe(400);
    expect(contradictory.json().code).toBe("RELATION_CONFLICT");

    const quote = await app.inject({
      method: "POST",
      url: "/api/presupuestos",
      headers: { cookie: cookie(admin) },
      payload: {
        oportunidadId: opportunity.json().id,
        notas: `${tag}-quote-inheritance`,
        items: [{ descripcion: "Servicio", cantidad: 2, precio: 500 }],
      },
    });
    expect(quote.statusCode, quote.body).toBe(201);
    expect(quote.json()).toMatchObject({
      oportunidadId: opportunity.json().id,
      empresaId: companyId,
      contactoId: contactId,
      total: 1000,
    });

    const otherOpportunity = randomUUID();
    await pool.query(
      `INSERT INTO oportunidades(id, nombre, pipeline_id, stage_id, empresa_id, contacto_id, propietario_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        otherOpportunity,
        `${tag}-quote-update-other-opportunity`,
        pipeline.pipelineId,
        pipeline.stageId,
        otherCompany,
        otherContact,
        admin.id,
      ],
    );
    for (const payload of [
      { empresaId: otherCompany },
      { contactoId: otherContact },
      { oportunidadId: otherOpportunity },
      { oportunidadId: null },
    ]) {
      const contradictoryUpdate = await app.inject({
        method: "PUT",
        url: `/api/presupuestos/${quote.json().id}`,
        headers: { cookie: cookie(admin) },
        payload,
      });
      expect(contradictoryUpdate.statusCode, contradictoryUpdate.body).toBe(
        400,
      );
      expect(contradictoryUpdate.json().code).toBe("RELATION_CONFLICT");
    }
  });

  it("sincroniza importe con la cotización vigente y restaura el valor manual al dejar de estar vigente", async () => {
    const { admin, companyId, contactId, pipeline } =
      await createBase("quote-value");
    const opportunity = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(admin) },
      payload: {
        nombre: `${tag}-quote-value-opportunity`,
        pipelineId: pipeline.pipelineId,
        stageId: pipeline.stageId,
        contactoId: contactId,
        empresaId: companyId,
        importe: 900,
      },
    });
    const quote = await app.inject({
      method: "POST",
      url: "/api/presupuestos",
      headers: { cookie: cookie(admin) },
      payload: {
        oportunidadId: opportunity.json().id,
        notas: `${tag}-quote-value`,
        estado: "aceptado",
        aplicaIva: true,
        items: [{ descripcion: "Servicio", cantidad: 2, precio: 500 }],
      },
    });
    expect(quote.statusCode, quote.body).toBe(201);
    expect(quote.json()).toMatchObject({
      total: 1160,
      estado: "aceptado",
      esVigente: true,
    });

    const valued = await app.inject({
      method: "GET",
      url: `/api/oportunidades/${opportunity.json().id}`,
      headers: { cookie: cookie(admin) },
    });
    expect(valued.json()).toMatchObject({ importe: 1160, importeManual: 900 });

    const manualSourceOverride = await app.inject({
      method: "PUT",
      url: `/api/oportunidades/${opportunity.json().id}`,
      headers: { cookie: cookie(admin) },
      payload: { importeManual: 50 },
    });
    expect(manualSourceOverride.statusCode, manualSourceOverride.body).toBe(
      200,
    );
    expect(manualSourceOverride.json()).toMatchObject({
      importe: 1160,
      importeManual: 900,
    });

    const manualOverride = await app.inject({
      method: "PUT",
      url: `/api/oportunidades/${opportunity.json().id}`,
      headers: { cookie: cookie(admin) },
      payload: { importe: 50 },
    });
    expect(manualOverride.statusCode, manualOverride.body).toBe(409);
    expect(manualOverride.json().code).toBe("VALUE_MANAGED_BY_QUOTE");

    const rejected = await app.inject({
      method: "PUT",
      url: `/api/presupuestos/${quote.json().id}`,
      headers: { cookie: cookie(admin) },
      payload: { estado: "rechazado" },
    });
    expect(rejected.statusCode, rejected.body).toBe(200);
    expect(rejected.json()).toMatchObject({
      estado: "rechazado",
      esVigente: false,
    });

    const restored = await app.inject({
      method: "GET",
      url: `/api/oportunidades/${opportunity.json().id}`,
      headers: { cookie: cookie(admin) },
    });
    expect(restored.json()).toMatchObject({ importe: 900, importeManual: 900 });

    const replacement = await app.inject({
      method: "POST",
      url: "/api/presupuestos",
      headers: { cookie: cookie(admin) },
      payload: {
        oportunidadId: opportunity.json().id,
        notas: `${tag}-quote-value-replacement`,
        estado: "aceptado",
        items: [{ descripcion: "Servicio", cantidad: 1, precio: 300 }],
      },
    });
    expect(replacement.statusCode, replacement.body).toBe(201);
    const removed = await app.inject({
      method: "DELETE",
      url: `/api/presupuestos/${replacement.json().id}`,
      headers: { cookie: cookie(admin) },
    });
    expect(removed.statusCode, removed.body).toBe(200);
    const afterDelete = await app.inject({
      method: "GET",
      url: `/api/oportunidades/${opportunity.json().id}`,
      headers: { cookie: cookie(admin) },
    });
    expect(afterDelete.json()).toMatchObject({
      importe: 900,
      importeManual: 900,
    });
  });

  it("ficha 360 filtra oportunidades y cotizaciones por owner/tenant y expone la principal", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { tenantId, admin, companyId, contactId, pipeline } =
      await createBase("company-360");
    const manager = await createUser(tenantId, "gerencial", "manager-360");
    const sales = await createUser(tenantId, "ventas", "sales-360", manager.id);
    const otherSales = await createUser(tenantId, "ventas", "other-sales-360");
    await pool.query("UPDATE companies SET propietario_id = $1 WHERE id = $2", [
      sales.id,
      companyId,
    ]);
    await pool.query("UPDATE contactos SET propietario_id = $1 WHERE id = $2", [
      sales.id,
      contactId,
    ]);
    const own = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(sales) },
      payload: {
        nombre: `${tag}-360-own`,
        pipelineId: pipeline.pipelineId,
        stageId: pipeline.stageId,
        contactoId: contactId,
        empresaId: companyId,
        esPrincipal: true,
        importe: 100,
      },
    });
    expect(own.statusCode, own.body).toBe(201);
    const otherId = randomUUID();
    await pool.query(
      `INSERT INTO oportunidades(id, nombre, pipeline_id, stage_id, empresa_id, contacto_id, propietario_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        otherId,
        `${tag}-360-other`,
        pipeline.pipelineId,
        pipeline.stageId,
        companyId,
        contactId,
        otherSales.id,
      ],
    );
    const ownQuote = await app.inject({
      method: "POST",
      url: "/api/presupuestos",
      headers: { cookie: cookie(sales) },
      payload: {
        oportunidadId: own.json().id,
        notas: `${tag}-360-own-quote`,
        estado: "aceptado",
        items: [{ descripcion: "Servicio", cantidad: 1, precio: 130 }],
      },
    });
    expect(ownQuote.statusCode, ownQuote.body).toBe(201);
    await pool.query(
      `INSERT INTO presupuestos(folio, oportunidad_id, empresa_id, contacto_id, notas, total)
       VALUES ($1, $2, $3, $4, $5, 999)`,
      [
        `T009-${randomUUID().slice(0, 8)}`,
        otherId,
        companyId,
        contactId,
        `${tag}-360-other-quote`,
      ],
    );

    const response = await app.inject({
      method: "GET",
      url: `/api/companies/${companyId}`,
      headers: { cookie: cookie(sales) },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().oportunidades.map((row: any) => row.id)).toEqual([
      own.json().id,
    ]);
    expect(response.json().cotizaciones.map((row: any) => row.id)).toEqual([
      ownQuote.json().id,
    ]);
    expect(response.json().resumen).toMatchObject({
      oportunidadPrincipalId: own.json().id,
      totalOportunidades: 1,
      totalCotizaciones: 1,
      importePrincipal: 130,
    });

    const adminResponse = await app.inject({
      method: "GET",
      url: `/api/companies/${companyId}`,
      headers: { cookie: cookie(admin) },
    });
    expect(adminResponse.statusCode, adminResponse.body).toBe(200);
    expect(adminResponse.json().oportunidades).toHaveLength(2);
    expect(adminResponse.json().cotizaciones).toHaveLength(2);
    expect(otherSales.id).not.toBe(sales.id);
  });

  it("archivos PDF de cotización heredan la autorización del padre en list, upload y download", async () => {
    process.env.AUTH_SCOPE_V2 = "true";
    const { tenantId, admin, companyId, contactId, pipeline } =
      await createBase("quote-files");
    const manager = await createUser(tenantId, "gerencial", "manager-files");
    const sales = await createUser(
      tenantId,
      "ventas",
      "sales-files",
      manager.id,
    );
    const otherSales = await createUser(
      tenantId,
      "ventas",
      "other-sales-files",
    );
    await pool.query("UPDATE companies SET propietario_id = $1 WHERE id = $2", [
      sales.id,
      companyId,
    ]);
    await pool.query("UPDATE contactos SET propietario_id = $1 WHERE id = $2", [
      sales.id,
      contactId,
    ]);
    const own = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(sales) },
      payload: {
        nombre: `${tag}-files-own`,
        pipelineId: pipeline.pipelineId,
        stageId: pipeline.stageId,
        contactoId: contactId,
        empresaId: companyId,
      },
    });
    const quote = await app.inject({
      method: "POST",
      url: "/api/presupuestos",
      headers: { cookie: cookie(sales) },
      payload: {
        oportunidadId: own.json().id,
        notas: `${tag}-files-own-quote`,
        items: [{ descripcion: "Servicio", cantidad: 1, precio: 100 }],
      },
    });
    const otherId = randomUUID();
    await pool.query(
      "INSERT INTO oportunidades(id, nombre, pipeline_id, stage_id, empresa_id, propietario_id) VALUES ($1, $2, $3, $4, $5, $6)",
      [
        otherId,
        `${tag}-files-other`,
        pipeline.pipelineId,
        pipeline.stageId,
        companyId,
        otherSales.id,
      ],
    );
    const otherQuoteId = randomUUID();
    await pool.query(
      "INSERT INTO presupuestos(id, folio, oportunidad_id, empresa_id, notas) VALUES ($1, $2, $3, $4, $5)",
      [
        otherQuoteId,
        `T009-${randomUUID().slice(0, 8)}`,
        otherId,
        companyId,
        `${tag}-files-other-quote`,
      ],
    );

    const uploaded = await uploadQuoteFile(sales, quote.json().id, "allowed");
    expect(uploaded.statusCode, uploaded.body).toBe(201);
    expect(uploaded.json()).toMatchObject({
      entityType: "presupuesto",
      entityId: quote.json().id,
      mime: "application/pdf",
    });
    const invalidMime = await uploadQuoteFile(
      sales,
      quote.json().id,
      "invalid-mime",
      "text/plain",
    );
    expect(invalidMime.statusCode, invalidMime.body).toBe(400);
    const deniedUpload = await uploadQuoteFile(
      sales,
      otherQuoteId,
      "denied-upload",
    );
    expect(deniedUpload.statusCode, deniedUpload.body).toBe(404);
    expect(storageMocks.putObject).toHaveBeenCalledTimes(1);

    for (const [actor, expected] of [
      [sales, 200],
      [otherSales, 404],
      [admin, 200],
    ] as const) {
      const listed = await app.inject({
        method: "GET",
        url: `/api/archivos?entityType=presupuesto&entityId=${quote.json().id}`,
        headers: { cookie: cookie(actor) },
      });
      expect(listed.statusCode, listed.body).toBe(expected);
      const downloaded = await app.inject({
        method: "GET",
        url: `/api/archivos/${uploaded.json().id}/download`,
        headers: { cookie: cookie(actor) },
      });
      expect(downloaded.statusCode, downloaded.body).toBe(expected);
    }
    expect(storageMocks.getObject).toHaveBeenCalledTimes(2);
  });

  it("rechaza vínculos cross-tenant en altas y cambios aunque AUTH_SCOPE_V2 esté OFF", async () => {
    process.env.AUTH_SCOPE_V2 = "false";
    const { admin, companyId, contactId, pipeline } =
      await createBase("cross-a");
    const other = await createBase("cross-b");
    const basePayload = {
      nombre: `${tag}-cross-opportunity`,
      pipelineId: pipeline.pipelineId,
      stageId: pipeline.stageId,
      contactoId: contactId,
      empresaId: companyId,
    };
    for (const payload of [
      { ...basePayload, empresaId: other.companyId },
      { ...basePayload, contactoId: other.contactId },
    ]) {
      const denied = await app.inject({
        method: "POST",
        url: "/api/oportunidades",
        headers: { cookie: cookie(admin) },
        payload,
      });
      expect(denied.statusCode, denied.body).toBe(404);
    }
    const own = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(admin) },
      payload: basePayload,
    });
    expect(own.statusCode, own.body).toBe(201);
    for (const payload of [
      { empresaId: other.companyId },
      { contactoId: other.contactId },
    ]) {
      const denied = await app.inject({
        method: "PUT",
        url: `/api/oportunidades/${own.json().id}`,
        headers: { cookie: cookie(admin) },
        payload,
      });
      expect(denied.statusCode, denied.body).toBe(404);
    }
    const otherOpp = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(other.admin) },
      payload: {
        ...basePayload,
        contactoId: other.contactId,
        empresaId: other.companyId,
      },
    });
    expect(otherOpp.statusCode, otherOpp.body).toBe(201);
    const crossQuote = await app.inject({
      method: "POST",
      url: "/api/presupuestos",
      headers: { cookie: cookie(admin) },
      payload: {
        oportunidadId: otherOpp.json().id,
        notas: `${tag}-cross-quote`,
        items: [{ descripcion: "Servicio", cantidad: 1, precio: 100 }],
      },
    });
    expect(crossQuote.statusCode, crossQuote.body).toBe(404);
  });

  it("mantiene la bandeja 004 dentro del tenant salvo SuperAdmin, incluido legado sin tenant", async () => {
    const { admin } = await createBase("conflict-visibility-a");
    const otherTenant = await createTenant("conflict-visibility-b");
    const superadmin = await createUser(
      otherTenant,
      "superadmin",
      "super-conflicts",
    );
    const thirdTenant = await createTenant("conflict-visibility-c");
    for (const [tenantId, conflictType] of [
      [admin.tenantId, "opportunity_company_missing"],
      [null, "principal_open_ambiguous"],
      [thirdTenant, "quote_current_ambiguous"],
    ] as const) {
      await pool.query(
        `INSERT INTO commercial_backfill_conflicts(
           migration_version, entity_type, entity_id, conflict_type, tenant_id, details
         ) VALUES ('004', 'oportunidad', $1, $2, $3, $4::jsonb)`,
        [randomUUID(), conflictType, tenantId, JSON.stringify({ tag })],
      );
    }

    const adminView = await app.inject({
      method: "GET",
      url: "/api/commercial-backfill/conflicts?limit=100",
      headers: { cookie: cookie(admin) },
    });
    expect(adminView.statusCode, adminView.body).toBe(200);
    expect(adminView.json().total).toBe(1);
    expect(adminView.json().data[0].tenantId).toBe(admin.tenantId);

    const superView = await app.inject({
      method: "GET",
      url: "/api/commercial-backfill/conflicts?limit=100",
      headers: { cookie: cookie(superadmin) },
    });
    expect(superView.statusCode, superView.body).toBe(200);
    const tagged = superView
      .json()
      .data.filter((row: any) => row.details?.tag === tag);
    expect(tagged).toHaveLength(3);
    expect(tagged.some((row: any) => row.tenantId === null)).toBe(true);
  });

  it("reconcilia la secuencia anual antes de emitir una cotización nueva", async () => {
    const { admin, companyId, contactId, pipeline } =
      await createBase("quote-folio");
    const opportunity = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(admin) },
      payload: {
        nombre: `${tag}-quote-folio-opportunity`,
        pipelineId: pipeline.pipelineId,
        stageId: pipeline.stageId,
        contactoId: contactId,
        empresaId: companyId,
      },
    });
    expect(opportunity.statusCode, opportunity.body).toBe(201);
    const year = new Date().getFullYear();
    const prefix = `COT-${year}-`;
    const max = await pool.query(
      `SELECT COALESCE(MAX(substring(folio from '[0-9]+$')::int), 0)::int AS max
       FROM presupuestos WHERE folio LIKE $1`,
      [`${prefix}%`],
    );
    const collision = Number(max.rows[0].max) + 1;
    const collisionFolio = `${prefix}${String(collision).padStart(4, "0")}`;
    await pool.query(
      `INSERT INTO presupuestos(folio, oportunidad_id, empresa_id, contacto_id, notas)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        collisionFolio,
        opportunity.json().id,
        companyId,
        contactId,
        `${tag}-folio-existing`,
      ],
    );
    const sequence = `presupuestos_folio_seq_${year}`;
    await pool.query(`CREATE SEQUENCE IF NOT EXISTS ${sequence} START 1`);
    if (collision === 1) {
      await pool.query(`SELECT setval($1::regclass, 1, false)`, [sequence]);
    } else {
      await pool.query(`SELECT setval($1::regclass, $2, true)`, [
        sequence,
        collision - 1,
      ]);
    }

    const created = await app.inject({
      method: "POST",
      url: "/api/presupuestos",
      headers: { cookie: cookie(admin) },
      payload: {
        oportunidadId: opportunity.json().id,
        notas: `${tag}-folio-new`,
        items: [{ descripcion: "Servicio", cantidad: 1, precio: 100 }],
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json().folio).not.toBe(collisionFolio);
    expect(Number(created.json().folio.slice(prefix.length))).toBeGreaterThan(
      collision,
    );
  });

  it("aplica empresaId a los filtros canónicos de contactos, oportunidades y cotizaciones", async () => {
    const { admin, companyId, contactId, pipeline } =
      await createBase("filters-a");
    const otherCompany = await createCompany(
      admin.tenantId,
      admin.id,
      "filters-b",
    );
    const otherContact = await createContact(
      admin.tenantId,
      admin.id,
      otherCompany,
      "filters-b-contact",
    );
    const own = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(admin) },
      payload: {
        nombre: `${tag}-filters-own`,
        pipelineId: pipeline.pipelineId,
        stageId: pipeline.stageId,
        contactoId: contactId,
        empresaId: companyId,
      },
    });
    const other = await app.inject({
      method: "POST",
      url: "/api/oportunidades",
      headers: { cookie: cookie(admin) },
      payload: {
        nombre: `${tag}-filters-other`,
        pipelineId: pipeline.pipelineId,
        stageId: pipeline.stageId,
        contactoId: otherContact,
        empresaId: otherCompany,
      },
    });
    for (const [opportunityId, label] of [
      [own.json().id, "own"],
      [other.json().id, "other"],
    ] as const) {
      const quote = await app.inject({
        method: "POST",
        url: "/api/presupuestos",
        headers: { cookie: cookie(admin) },
        payload: {
          oportunidadId: opportunityId,
          notas: `${tag}-filters-${label}-quote`,
          items: [{ descripcion: "Servicio", cantidad: 1, precio: 100 }],
        },
      });
      expect(quote.statusCode, quote.body).toBe(201);
    }
    for (const [path, expectedId] of [
      ["/api/contactos", contactId],
      ["/api/oportunidades", own.json().id],
      ["/api/presupuestos", undefined],
    ] as const) {
      const response = await app.inject({
        method: "GET",
        url: `${path}?empresaId=${companyId}&limit=100`,
        headers: { cookie: cookie(admin) },
      });
      expect(response.statusCode, response.body).toBe(200);
      const rows =
        path === "/api/presupuestos" ? response.json() : response.json().data;
      expect(rows).toHaveLength(1);
      if (expectedId) expect(rows[0].id).toBe(expectedId);
      expect(rows[0].empresaId).toBe(companyId);
    }
  });
});
