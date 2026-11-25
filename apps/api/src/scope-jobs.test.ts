import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pool } from "./test/setup.js";
import {
  scheduleCampaignSend,
  scheduleSequenceStep,
  scheduleTaskDueReminder,
} from "./services/queues.js";
import {
  processCampaignJob,
  processSequenceJob,
  processTaskDueJob,
} from "./services/jobProcessors.js";
import { sendCampaignEmail } from "./services/campaigns.js";
import { processSequenceStep } from "./services/emailSequences.js";
import { logActivity } from "./services/automatizaciones.js";

const { addMock } = vi.hoisted(() => ({ addMock: vi.fn() }));
vi.mock("bullmq", () => ({
  Queue: class {
    add = addMock;
    close = vi.fn().mockResolvedValue(undefined);
    constructor(_name: string, _options?: any) {}
  },
  Worker: class {
    constructor(_name: string, _processor: any, _options?: any) {}
  },
}));
vi.mock("./services/campaigns.js", async (importOriginal) => ({
  ...(await importOriginal<any>()),
  sendCampaignEmail: vi
    .fn()
    .mockResolvedValue({ ok: true, sent: 0, failed: 0 }),
}));
vi.mock("./services/emailSequences.js", () => ({
  processSequenceStep: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./services/automatizaciones.js", () => ({
  logActivity: vi.fn().mockResolvedValue(undefined),
  executeAction: vi.fn().mockResolvedValue(undefined),
  renderTemplate: (_text: string) => _text,
}));

const tag = `t005b2j-${randomUUID().slice(0, 8)}`;
let tenantId: string;
let otherTenantId: string;
let adminId: string;
let crossId: string;
let taskId: string;

beforeEach(async () => {
  process.env.AUTH_SCOPE_V2 = "true";
  addMock.mockReset().mockResolvedValue({ id: "job-1" });
  tenantId = randomUUID();
  otherTenantId = randomUUID();
  adminId = randomUUID();
  crossId = randomUUID();
  taskId = randomUUID();
  await pool.query(
    "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, 'T005B2 jobs', $2), ($3, 'T005B2 jobs other', $4)",
    [
      tenantId,
      `${tag}-a-${tenantId.slice(0, 6)}`,
      otherTenantId,
      `${tag}-b-${otherTenantId.slice(0, 6)}`,
    ],
  );
  for (const [id, tenant, label] of [
    [adminId, tenantId, "admin"],
    [crossId, otherTenantId, "cross"],
  ] as const) {
    await pool.query(
      "INSERT INTO users(id, email, password_hash, name, role, tenant_id) VALUES ($1, $2, 'not-used', $3, 'admin', $4)",
      [id, `${tag}-${label}@test.local`, label, tenant],
    );
  }
  await pool.query(
    "INSERT INTO tareas(id, titulo, asignado_id, estado) VALUES ($1, $2, $3, 'pendiente')",
    [taskId, `${tag}-cross-task`, crossId],
  );
});

afterEach(async () => {
  await pool.query("DELETE FROM tareas WHERE titulo LIKE $1", [`${tag}-%`]);
  await pool.query("DELETE FROM users WHERE email LIKE $1", [
    `${tag}-%@test.local`,
  ]);
  await pool.query("DELETE FROM tenants WHERE id = ANY($1::uuid[])", [
    [tenantId, otherTenantId],
  ]);
  vi.clearAllMocks();
  process.env.AUTH_SCOPE_V2 = "false";
});

describe("T005B2 payloads y processors de jobs", () => {
  it("persiste actor y tenant en campañas, secuencias y recordatorios", async () => {
    const when = new Date(Date.now() + 60_000);
    const context = { actorId: adminId, tenantId };
    await scheduleCampaignSend(randomUUID(), when, context);
    expect(addMock.mock.calls.at(-1)?.[1]).toMatchObject(context);
    await scheduleSequenceStep(randomUUID(), randomUUID(), 0, when, context);
    expect(addMock.mock.calls.at(-1)?.[1]).toMatchObject(context);
    await scheduleTaskDueReminder(taskId, when, context);
    expect(addMock.mock.calls.at(-1)?.[1]).toMatchObject(context);
  });

  it("jobs de campaña/secuencia sin actor fallan cerrado; OFF conserva el payload antiguo", async () => {
    const campaignId = randomUUID();
    await expect(processCampaignJob({ campaignId })).rejects.toThrow(
      "WORKER_UNAUTHORIZED",
    );
    expect(sendCampaignEmail).not.toHaveBeenCalled();
    await expect(
      processSequenceJob({ enrollmentId: randomUUID() }),
    ).rejects.toThrow("WORKER_UNAUTHORIZED");
    expect(processSequenceStep).not.toHaveBeenCalled();

    await processCampaignJob({ campaignId, actorId: adminId, tenantId });
    expect(sendCampaignEmail).toHaveBeenCalledWith(campaignId, {
      actorId: adminId,
      tenantId,
    });
    const enrollmentId = randomUUID();
    await processSequenceJob({ enrollmentId, actorId: adminId, tenantId });
    expect(processSequenceStep).toHaveBeenCalledWith(enrollmentId, {
      actorId: adminId,
      tenantId,
    });

    process.env.AUTH_SCOPE_V2 = "false";
    await processCampaignJob({ campaignId });
    expect(sendCampaignEmail).toHaveBeenCalledWith(campaignId, {});
  });

  it("tarea asignada a otro tenant se omite y unassigned solo la procesa Admin", async () => {
    await expect(processTaskDueJob({ taskId })).rejects.toThrow(
      "WORKER_UNAUTHORIZED",
    );
    await processTaskDueJob({ taskId, actorId: adminId, tenantId });
    expect(logActivity).not.toHaveBeenCalled();

    await pool.query("UPDATE tareas SET asignado_id = NULL WHERE id = $1", [
      taskId,
    ]);
    await processTaskDueJob({ taskId, actorId: adminId, tenantId });
    expect(logActivity).toHaveBeenCalledTimes(1);

    await pool.query("UPDATE users SET activo = false WHERE id = $1", [
      adminId,
    ]);
    await expect(
      processTaskDueJob({ taskId, actorId: adminId, tenantId }),
    ).rejects.toThrow("WORKER_UNAUTHORIZED");
    expect(logActivity).toHaveBeenCalledTimes(1);
  });
});
