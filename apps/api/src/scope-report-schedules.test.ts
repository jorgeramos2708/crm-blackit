import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pool } from "./test/setup.js";
import { ReportsService } from "./services/reports.js";
import { ReportSchedulerService } from "./services/reportScheduler.js";
import { resolveVisibilityScope } from "./services/scope.js";
import { sendEmail } from "./services/email.js";

vi.mock("./services/email.js", () => ({
  sendEmail: vi.fn().mockResolvedValue(undefined),
}));

const tag = `t005b2s-${randomUUID().slice(0, 8)}`;
let tenantId: string;
let otherTenantId: string;
let managerId: string;
let salesId: string;
let otherId: string;
let crossId: string;
let adminId: string;
let scheduleId: string | null = null;

beforeEach(async () => {
  process.env.AUTH_SCOPE_V2 = "true";
  tenantId = randomUUID();
  otherTenantId = randomUUID();
  managerId = randomUUID();
  salesId = randomUUID();
  otherId = randomUUID();
  crossId = randomUUID();
  adminId = randomUUID();
  await pool.query(
    "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, 'T005B2 schedules', $2), ($3, 'T005B2 other', $4)",
    [
      tenantId,
      `${tag}-a-${tenantId.slice(0, 6)}`,
      otherTenantId,
      `${tag}-b-${otherTenantId.slice(0, 6)}`,
    ],
  );
  for (const [id, email, role, tenant, manager] of [
    [managerId, "manager", "gerencial", tenantId, null],
    [salesId, "sales", "ventas", tenantId, managerId],
    [otherId, "other", "ventas", tenantId, null],
    [crossId, "cross", "ventas", otherTenantId, null],
    [adminId, "admin", "admin", tenantId, null],
  ] as const) {
    await pool.query(
      `INSERT INTO users(id, email, password_hash, name, role, tenant_id, manager_id)
       VALUES ($1, $2, 'not-used', $3, $4, $5, $6)`,
      [id, `${tag}-${email}@test.local`, email, role, tenant, manager],
    );
  }
  const now = new Date();
  for (const [userId, tenant, revenue] of [
    [managerId, tenantId, 100],
    [salesId, tenantId, 200],
    [otherId, tenantId, 800],
    [crossId, otherTenantId, 1600],
  ] as const) {
    await pool.query(
      `INSERT INTO mv_velocity(tenant_id, user_id, user_name, week, deals_closed, revenue, avg_cycle_days)
       VALUES ($1, $2, $3, $4, 1, $5, 2)`,
      [tenant, userId, userId, now, revenue],
    );
    await pool.query(
      `INSERT INTO mv_forecast(tenant_id, user_id, user_name, month, weighted_pipeline, deal_count)
       VALUES ($1, $2, $3, $4, $5, 1)`,
      [tenant, userId, userId, now, revenue],
    );
    await pool.query(
      `INSERT INTO mv_rep_performance(tenant_id, user_id, user_name, period_start, period_end, deals_created, revenue_won)
       VALUES ($1, $2, $3, $4, $5, 1, $6)`,
      [
        tenant,
        userId,
        userId,
        new Date(now.getTime() - 86_400_000),
        new Date(now.getTime() - 3_600_000),
        revenue,
      ],
    );
  }
  await pool.query(
    `INSERT INTO mv_cohort_retention(tenant_id, cohort_month, period_number, cohort_size, retained_count, retention_rate)
     VALUES ($1, $2, 0, 4, 4, 100)`,
    [tenantId, now],
  );
});

afterEach(async () => {
  if (scheduleId) {
    await pool.query("DELETE FROM report_schedules WHERE id = $1", [
      scheduleId,
    ]);
    scheduleId = null;
  }
  await pool.query(
    "DELETE FROM mv_velocity WHERE tenant_id = ANY($1::uuid[])",
    [[tenantId, otherTenantId]],
  );
  await pool.query(
    "DELETE FROM mv_forecast WHERE tenant_id = ANY($1::uuid[])",
    [[tenantId, otherTenantId]],
  );
  await pool.query(
    "DELETE FROM mv_rep_performance WHERE tenant_id = ANY($1::uuid[])",
    [[tenantId, otherTenantId]],
  );
  await pool.query("DELETE FROM mv_cohort_retention WHERE tenant_id = $1", [
    tenantId,
  ]);
  await pool.query(
    "UPDATE users SET manager_id = NULL WHERE id = ANY($1::uuid[])",
    [[managerId, salesId, otherId, crossId, adminId]],
  );
  await pool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [
    [managerId, salesId, otherId, crossId, adminId],
  ]);
  await pool.query("DELETE FROM tenants WHERE id = ANY($1::uuid[])", [
    [tenantId, otherTenantId],
  ]);
  vi.clearAllMocks();
  process.env.AUTH_SCOPE_V2 = "false";
});

function managerScope() {
  return resolveVisibilityScope(pool, {
    id: managerId,
    role: "gerencial",
    tenantId,
  });
}

describe("T005B2 ReportsService y schedules", () => {
  it("acepta alcance explícito en todas las lecturas y conserva el comportamiento sin alcance", async () => {
    const scope = await managerScope();
    const velocity = await ReportsService.getVelocity(
      tenantId,
      { period: "12w" },
      scope,
    );
    expect(velocity.reps.map((row) => row.userId).sort()).toEqual(
      [managerId, salesId].sort(),
    );
    expect(velocity.reps.reduce((sum, row) => sum + row.revenue, 0)).toBe(300);

    const forecast = await ReportsService.getForecast(
      tenantId,
      { period: "6m" },
      scope,
    );
    expect(forecast.reps.map((row) => row.userId).sort()).toEqual(
      [managerId, salesId].sort(),
    );
    expect(forecast.reps.reduce((sum, row) => sum + row.weighted, 0)).toBe(300);

    const performance = await ReportsService.getRepPerformance(
      tenantId,
      { period: "4w" },
      scope,
    );
    expect(performance.map((row) => row.userId).sort()).toEqual(
      [managerId, salesId].sort(),
    );

    expect(
      await ReportsService.getCohortRetention(tenantId, {}, scope),
    ).toEqual([]);
    const adminScope = await resolveVisibilityScope(pool, {
      id: adminId,
      role: "admin",
      tenantId,
    });
    expect(
      (await ReportsService.getCohortRetention(tenantId, {}, adminScope))
        .length,
    ).toBeGreaterThan(0);

    const legacy = await ReportsService.getVelocity(tenantId, {
      period: "12w",
    });
    expect(legacy.reps.map((row) => row.userId).sort()).toEqual(
      [managerId, salesId, otherId].sort(),
    );
    expect(legacy.reps.some((row) => row.userId === crossId)).toBe(false);
  });

  it("regenera JSON/PDF/CSV con alcance fresco y desactiva el schedule si el actor queda inactivo", async () => {
    scheduleId = randomUUID();
    await pool.query(
      `INSERT INTO report_schedules(id, tenant_id, user_id, name, report_type, config, format, cron, timezone, recipients, enabled, next_run_at)
       VALUES ($1, $2, $3, $4, 'velocity', '{}'::jsonb, 'json', '0 9 * * *', 'UTC', $5::jsonb, true, now())`,
      [
        scheduleId,
        tenantId,
        managerId,
        `${tag}-schedule`,
        JSON.stringify(["dest@example.test"]),
      ],
    );
    const schedule: any = {
      id: scheduleId,
      tenantId,
      userId: managerId,
      name: `${tag}-schedule`,
      reportType: "velocity",
      config: { period: "12w", alcance: "mio", propietarioId: salesId },
      format: "json",
      cron: "0 9 * * *",
      timezone: "UTC",
      recipients: ["dest@example.test"],
      enabled: true,
      nextRunAt: new Date(),
    };
    const pdf = vi
      .spyOn(ReportSchedulerService, "generatePDF")
      .mockImplementation(async (_s, data) =>
        Buffer.from(JSON.stringify(data)),
      );
    const csv = vi
      .spyOn(ReportSchedulerService, "generateExcel")
      .mockImplementation(async (_s, data) =>
        Buffer.from(JSON.stringify(data)),
      );

    await ReportSchedulerService.executeSchedule(schedule);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    let attachment = vi.mocked(sendEmail).mock.calls[0][0].attachments![0]
      .content as Buffer;
    let data = JSON.parse(attachment.toString());
    expect(data.reps.map((row: any) => row.userId)).toEqual([salesId]);
    expect(data.reps[0].revenue).toBe(200);

    for (const format of ["pdf", "excel"]) {
      schedule.format = format;
      await pool.query(
        "UPDATE report_schedules SET format = $2 WHERE id = $1",
        [scheduleId, format],
      );
      await ReportSchedulerService.executeSchedule(schedule);
    }
    expect(pdf).toHaveBeenCalled();
    expect(csv).toHaveBeenCalled();
    for (const renderer of [pdf, csv]) {
      for (const call of renderer.mock.calls) {
        expect(call[1].reps.map((row: any) => row.userId)).toEqual([salesId]);
        expect(call[1].reps[0].revenue).toBe(200);
      }
    }

    await pool.query("UPDATE users SET role = 'ventas' WHERE id = $1", [
      managerId,
    ]);
    schedule.format = "json";
    await ReportSchedulerService.executeSchedule(schedule);
    const lastCall = vi.mocked(sendEmail).mock.calls.at(-1)!;
    attachment = lastCall[0].attachments![0].content as Buffer;
    data = JSON.parse(attachment.toString());
    expect(data.reps).toEqual([]);
    expect(
      data.reps.some((row: any) =>
        [managerId, salesId, otherId, crossId].includes(row.userId),
      ),
    ).toBe(false);

    const sendsBeforeInactive = vi.mocked(sendEmail).mock.calls.length;
    await pool.query("UPDATE users SET activo = false WHERE id = $1", [
      managerId,
    ]);
    await ReportSchedulerService.executeSchedule(schedule);
    expect(sendEmail).toHaveBeenCalledTimes(sendsBeforeInactive);
    const persisted = await pool.query(
      "SELECT enabled, next_run_at FROM report_schedules WHERE id = $1",
      [scheduleId],
    );
    expect(persisted.rows[0]).toEqual({ enabled: false, next_run_at: null });
  });

  it("dos workers reclaman una sola ejecución del mismo schedule", async () => {
    scheduleId = randomUUID();
    await pool.query(
      `INSERT INTO report_schedules(id, tenant_id, user_id, name, report_type, config, format, cron, timezone, recipients, enabled, next_run_at)
       VALUES ($1, $2, $3, $4, 'velocity', '{}'::jsonb, 'json', '0 9 * * *', 'UTC', '[]'::jsonb, true, now())`,
      [scheduleId, tenantId, managerId, `${tag}-schedule-lock`],
    );
    const execute = vi
      .spyOn(ReportSchedulerService, "executeSchedule")
      .mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 150));
      });
    await Promise.all([
      ReportSchedulerService.processDueSchedules(),
      ReportSchedulerService.processDueSchedules(),
    ]);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("protege también el CSV manual de etapas contra formula injection", async () => {
    vi.restoreAllMocks();
    const csv = await ReportSchedulerService.generateExcel(
      { format: "excel" },
      {
        stages: [
          {
            stageName: "=FORMULA",
            entered: 1,
            exited: 0,
            conversionRate: 0,
            avgDaysInStage: 1,
          },
        ],
      },
    );
    expect(csv.toString()).toContain("'=FORMULA");
  });

  it("serializa los mismos IDs e importes de oportunidades en CSV y PDF", async () => {
    const snapshot = {
      stages: [],
      summary: null,
      opportunities: [
        {
          id: "opp-visible-1",
          stageId: "stage-1",
          importe: 200,
          probabilidad: 50,
        },
      ],
    };
    const csv = await ReportSchedulerService.generateExcel(
      { format: "excel" },
      snapshot,
    );
    expect(csv.toString()).toContain("opp-visible-1");
    expect(csv.toString()).toContain("stage-1");
    expect(csv.toString()).toContain("200");

    const drawn: string[] = [];
    const page = {
      drawText: (value: string) => drawn.push(value),
    };
    ReportSchedulerService.renderFunnelReport(
      {} as any,
      page as any,
      50,
      700,
      snapshot,
      {},
      {},
    );
    expect(drawn.join("\n")).toContain("opp-visible-1");
    expect(drawn.join("\n")).toContain("200");
  });
});
