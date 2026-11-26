import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pool } from "./test/setup.js";
import { withLegacyCommercialRows } from "./test/commercialFixtures.js";
import { redis } from "./services/redis.js";
import { registerOperationalResource } from "./services/operationalScope.js";
import {
  createSequence,
  enrollInSequence,
  processSequenceStep,
} from "./services/emailSequences.js";
import { sendEmail } from "./services/email.js";
import { scheduleSequenceStep } from "./services/queues.js";

vi.mock("./services/email.js", () => ({
  sendEmail: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./services/queues.js", () => ({
  scheduleSequenceStep: vi.fn().mockResolvedValue("sequence-job"),
  scheduleAction: vi.fn().mockResolvedValue("action-job"),
}));

const tag = `t005b2q-${randomUUID().slice(0, 8)}`;
const store = new Map<string, string>();
let tenantId: string;
let otherTenantId: string;
let adminId: string;
let managerId: string;
let contactId: string;
let crossContactId: string;
let sequenceId: string;
let templateId: string;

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
  contactId = randomUUID();
  crossContactId = randomUUID();
  templateId = randomUUID();
  await pool.query(
    "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, 'T005B2 sequences', $2), ($3, 'T005B2 other', $4)",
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
  ] as const) {
    await pool.query(
      "INSERT INTO users(id, email, password_hash, name, role, tenant_id) VALUES ($1, $2, 'not-used', $3, $4, $5)",
      [id, `${tag}-${label}@test.local`, label, role, tenant],
    );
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
    "INSERT INTO email_subscriptions(id, tenant_id, contacto_id, token, estado) VALUES ($1, $2, $3, $4, 'confirmado'), ($5, $6, $7, $8, 'confirmado')",
    [
      randomUUID(),
      tenantId,
      contactId,
      `${tag}-contact`,
      randomUUID(),
      otherTenantId,
      crossContactId,
      `${tag}-cross`,
    ],
  );
  await pool.query(
    "INSERT INTO email_templates(id, nombre, asunto, contenido_html) VALUES ($1, $2, 'Secuencia', 'Hola {{nombre}}')",
    [templateId, `${tag}-template`],
  );
  await registerOperationalResource("email-template", templateId, {
    id: adminId,
    role: "admin",
    tenantId,
  });
  const sequence = await createSequence(
    {
      nombre: `${tag}-sequence`,
      trigger: "manual",
      condiciones: [],
      activo: true,
      pasos: [
        {
          delayDays: 0,
          delayHours: 0,
          templateId,
          conditions: [{ campo: "email", operador: "contains", valor: "@" }],
        },
      ],
    },
    adminId,
    tenantId,
  );
  sequenceId = sequence.id;
});

afterEach(async () => {
  await pool.query(
    "DELETE FROM email_tracking WHERE metadata->>'sequenceId' = $1",
    [sequenceId],
  );
  await pool.query(
    "DELETE FROM email_sequence_enrollments WHERE sequence_id = $1",
    [sequenceId],
  );
  await pool.query("DELETE FROM email_sequences WHERE id = $1", [sequenceId]);
  await pool.query("DELETE FROM email_subscriptions WHERE token LIKE $1", [
    `${tag}-%`,
  ]);
  await pool.query("DELETE FROM email_templates WHERE id = $1", [templateId]);
  await pool.query("DELETE FROM contactos WHERE id = ANY($1::uuid[])", [
    [contactId, crossContactId],
  ]);
  await pool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [
    [adminId, managerId],
  ]);
  await pool.query("DELETE FROM tenants WHERE id = ANY($1::uuid[])", [
    [tenantId, otherTenantId],
  ]);
  vi.clearAllMocks();
  process.env.AUTH_SCOPE_V2 = "false";
});

async function enroll() {
  await pool.query(
    "DELETE FROM email_sequence_enrollments WHERE sequence_id = $1 AND contacto_id = $2",
    [sequenceId, contactId],
  );
  const result = await enrollInSequence(sequenceId, contactId, adminId);
  expect(result.enrolled, JSON.stringify(result)).toBe(true);
  return (result as any).enrollment.id as string;
}

describe("T005B2 secuencias", () => {
  it("enrola sólo con actor autorizado/contacto del tenant y guarda contexto del siguiente job", async () => {
    const enrollmentId = await enroll();
    expect(scheduleSequenceStep).toHaveBeenCalledWith(
      sequenceId,
      enrollmentId,
      0,
      expect.any(Date),
      { actorId: adminId, tenantId },
    );
    const manager = await enrollInSequence(sequenceId, contactId, managerId);
    expect(manager).toMatchObject({ enrolled: false, reason: "unauthorized" });
    const cross = await enrollInSequence(sequenceId, crossContactId, adminId);
    expect(cross).toMatchObject({ enrolled: false, reason: "unauthorized" });
    const persisted = await pool.query(
      "SELECT count(*)::int AS count FROM email_sequence_enrollments WHERE sequence_id = $1",
      [sequenceId],
    );
    expect(persisted.rows[0].count).toBe(1);
  });

  it("revalida suscripción y actor al ejecutar, y conserva OFF sin contexto", async () => {
    const missingContextEnrollment = await enroll();
    await expect(processSequenceStep(missingContextEnrollment)).rejects.toThrow(
      "WORKER_UNAUTHORIZED",
    );
    expect(sendEmail).not.toHaveBeenCalled();

    const pausedMissing = await pool.query(
      "SELECT estado FROM email_sequence_enrollments WHERE id = $1",
      [missingContextEnrollment],
    );
    expect(pausedMissing.rows[0].estado).toBe("paused");
    await pool.query("DELETE FROM email_sequence_enrollments WHERE id = $1", [
      missingContextEnrollment,
    ]);

    const validEnrollment = await enroll();
    await processSequenceStep(validEnrollment, { actorId: adminId, tenantId });
    expect(sendEmail).toHaveBeenCalledTimes(1);

    const canceledEnrollment = await enroll();
    await pool.query(
      "UPDATE email_subscriptions SET estado = 'cancelado' WHERE contacto_id = $1",
      [contactId],
    );
    await processSequenceStep(canceledEnrollment, {
      actorId: adminId,
      tenantId,
    });
    expect(sendEmail).toHaveBeenCalledTimes(1);

    await pool.query(
      "UPDATE email_subscriptions SET estado = 'confirmado' WHERE contacto_id = $1",
      [contactId],
    );
    const inactiveEnrollment = await enroll();
    await pool.query("UPDATE users SET activo = false WHERE id = $1", [
      adminId,
    ]);
    await expect(
      processSequenceStep(inactiveEnrollment, { actorId: adminId, tenantId }),
    ).rejects.toThrow("WORKER_UNAUTHORIZED");
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const paused = await pool.query(
      "SELECT estado FROM email_sequence_enrollments WHERE id = $1",
      [inactiveEnrollment],
    );
    expect(paused.rows[0].estado).toBe("paused");

    await pool.query("UPDATE users SET activo = true WHERE id = $1", [adminId]);
    process.env.AUTH_SCOPE_V2 = "false";
    const offEnrollmentId = await enroll();
    await processSequenceStep(offEnrollmentId);
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });
});
