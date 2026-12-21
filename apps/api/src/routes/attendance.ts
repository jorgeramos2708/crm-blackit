import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, asc, desc, eq, or } from "drizzle-orm";
import { db, pool } from "../db/index.js";
import {
  attendanceDays,
  attendanceDevices,
  attendanceProfiles,
  tenants,
  users,
} from "../db/schema.js";
import { requireRole } from "../middleware/auth.js";
import { requirePermiso } from "../services/permisos.js";
import {
  AttendanceReportError,
  exportAttendanceCsv,
  getAttendanceFilters,
  getAttendanceReport,
} from "../services/attendanceReports.js";
import { env } from "../config.js";

const DEVICE_COOKIE = "blackit_attendance_device";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function normalizeAttendanceName(value: unknown): string {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es")
    .trim()
    .replace(/\s+/g, " ");
}

function validDisplayName(value: unknown): value is string {
  const normalized = normalizeAttendanceName(value);
  return (
    normalized.length >= 3 &&
    normalized.length <= 150 &&
    normalized.includes(" ")
  );
}

function hashDeviceToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function setDeviceCookie(reply: FastifyReply, token: string) {
  reply.setCookie(DEVICE_COOKIE, token, {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/public/attendance",
    maxAge: 365 * 24 * 3600,
  });
}

async function resolveTenant(subdominio?: string) {
  const conditions = [eq(tenants.estado, "activo")];
  if (subdominio) {
    conditions.push(
      eq(tenants.subdominio, subdominio.trim().toLocaleLowerCase("es")),
    );
  }
  const [tenant] = await db
    .select({
      id: tenants.id,
      nombre: tenants.nombre,
      subdominio: tenants.subdominio,
    })
    .from(tenants)
    .where(and(...conditions))
    .limit(1);
  return tenant;
}

async function resolveDevice(request: FastifyRequest, tenantId: string) {
  const token = request.cookies?.[DEVICE_COOKIE];
  if (!token) return null;
  const [device] = await db
    .select({
      id: attendanceDevices.id,
      tenantId: attendanceDevices.tenantId,
      nombre: attendanceDevices.nombre,
    })
    .from(attendanceDevices)
    .where(
      and(
        eq(attendanceDevices.tokenHash, hashDeviceToken(token)),
        eq(attendanceDevices.tenantId, tenantId),
        eq(attendanceDevices.activo, true),
      ),
    )
    .limit(1);
  return device ?? null;
}

class AttendanceError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function assertRequestMatches(
  row: any,
  action: "entrada" | "salida",
  requestId: string,
) {
  const originalRequestId =
    action === "entrada"
      ? (row.entryRequestId ?? row.entry_request_id)
      : (row.exitRequestId ?? row.exit_request_id);
  if (originalRequestId !== requestId) {
    throw new AttendanceError(
      409,
      "REQUEST_ID_CONFLICT",
      "Ese identificador ya fue utilizado para otra operación",
    );
  }
}

function publicResponse(
  row: any,
  action: "entrada" | "salida",
  displayName: string,
) {
  const rawWorkDate = row.workDate ?? row.work_date;
  const workDate =
    rawWorkDate instanceof Date
      ? rawWorkDate.toISOString().slice(0, 10)
      : String(rawWorkDate).slice(0, 10);
  return {
    ok: true as const,
    action,
    occurredAt:
      action === "entrada"
        ? (row.entryAt ?? row.entry_at)
        : (row.exitAt ?? row.exit_at),
    workDate,
    displayName,
    nextAction: action === "entrada" ? "salida" : "entrada",
  };
}

async function checkAttendance(
  request: FastifyRequest,
  reply: FastifyReply,
  tenant: { id: string },
  device: { id: string } | null,
) {
  const body = request.body as any;
  const action = body?.action as "entrada" | "salida";
  const requestId = String(body?.requestId ?? "");
  const normalizedName = normalizeAttendanceName(body?.employeeName);
  if (action !== "entrada" && action !== "salida") {
    throw new AttendanceError(
      400,
      "INVALID_ACTION",
      "La acción debe ser entrada o salida",
    );
  }
  if (!validDisplayName(body?.employeeName)) {
    throw new AttendanceError(
      400,
      "INVALID_EMPLOYEE_NAME",
      "Escribe el nombre completo del empleado",
    );
  }
  if (!UUID_RE.test(requestId)) {
    throw new AttendanceError(
      400,
      "INVALID_REQUEST_ID",
      "Identificador de petición inválido",
    );
  }

  const [employee] = await db
    .select({
      userId: attendanceProfiles.userId,
      displayName: attendanceProfiles.displayName,
    })
    .from(attendanceProfiles)
    .innerJoin(users, eq(users.id, attendanceProfiles.userId))
    .where(
      and(
        eq(attendanceProfiles.tenantId, tenant.id),
        eq(attendanceProfiles.normalizedName, normalizedName),
        eq(attendanceProfiles.activo, true),
        eq(users.activo, true),
      ),
    )
    .limit(1);

  // Fallback: sin perfil de asistencia, el nombre de cuenta del usuario sirve
  // para checar. Si dos usuarios activos comparten el nombre, no se resuelve
  // (ambiguo) y se exige configurar el perfil, como hasta ahora.
  let resolvedEmployee: { userId: string; displayName: string } | undefined =
    employee;
  if (!resolvedEmployee) {
    const candidates = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(eq(users.tenantId, tenant.id), eq(users.activo, true)));
    const matches = candidates.filter(
      (candidate) => normalizeAttendanceName(candidate.name) === normalizedName,
    );
    if (matches.length === 1) {
      resolvedEmployee = {
        userId: matches[0].id,
        displayName: String(matches[0].name).trim().replace(/\s+/g, " "),
      };
    }
  }
  if (!resolvedEmployee) {
    throw new AttendanceError(
      404,
      "EMPLOYEE_NOT_FOUND",
      "No se pudo registrar. Verifica el nombre completo o contacta al administrador",
    );
  }

  const [alreadyProcessed] = await db
    .select()
    .from(attendanceDays)
    .where(
      and(
        eq(attendanceDays.tenantId, tenant.id),
        eq(attendanceDays.userId, resolvedEmployee.userId),
        or(
          eq(attendanceDays.entryRequestId, requestId),
          eq(attendanceDays.exitRequestId, requestId),
        ),
      ),
    )
    .limit(1);
  if (alreadyProcessed) {
    assertRequestMatches(alreadyProcessed, action, requestId);
    return publicResponse(
      alreadyProcessed,
      action,
      resolvedEmployee.displayName,
    );
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      resolvedEmployee.userId,
    ]);
    const duplicate = await client.query(
      `SELECT * FROM public.attendance_days
       WHERE tenant_id = $1 AND user_id = $2
         AND (entry_request_id = $3 OR exit_request_id = $3)
       LIMIT 1`,
      [tenant.id, resolvedEmployee.userId, requestId],
    );
    if (duplicate.rowCount) {
      assertRequestMatches(duplicate.rows[0], action, requestId);
      await client.query("COMMIT");
      return publicResponse(
        duplicate.rows[0],
        action,
        resolvedEmployee.displayName,
      );
    }

    if (action === "entrada") {
      const inserted = await client.query(
        `INSERT INTO public.attendance_days(
           tenant_id, user_id, work_date, employee_name_snapshot,
           entry_at, entry_device_id, entry_request_id
         )
         SELECT $1, $2, (now() AT TIME ZONE 'America/Mexico_City')::date,
                $3, now(), $4, $5
         WHERE NOT EXISTS (
           SELECT 1 FROM public.attendance_days
           WHERE tenant_id = $1 AND user_id = $2
             AND work_date = (now() AT TIME ZONE 'America/Mexico_City')::date
         )
         RETURNING *`,
        [
          tenant.id,
          resolvedEmployee.userId,
          resolvedEmployee.displayName,
          device?.id ?? null,
          requestId,
        ],
      );
      if (!inserted.rowCount) {
        throw new AttendanceError(
          409,
          "ENTRY_ALREADY_REGISTERED",
          "Ya registraste tu entrada hoy",
        );
      }
      await client.query("COMMIT");
      return publicResponse(
        inserted.rows[0],
        action,
        resolvedEmployee.displayName,
      );
    }

    const openDay = await client.query(
      `SELECT id FROM public.attendance_days
       WHERE tenant_id = $1 AND user_id = $2 AND exit_at IS NULL
       ORDER BY entry_at DESC LIMIT 1 FOR UPDATE`,
      [tenant.id, resolvedEmployee.userId],
    );
    if (!openDay.rowCount) {
      throw new AttendanceError(
        409,
        "ENTRY_REQUIRED",
        "Primero debes registrar tu entrada",
      );
    }
    const updated = await client.query(
      `UPDATE public.attendance_days
       SET exit_at = now(), exit_device_id = $2, exit_request_id = $3, updated_at = now()
       WHERE id = $1 AND exit_at IS NULL
       RETURNING *`,
      [openDay.rows[0].id, device?.id ?? null, requestId],
    );
    if (!updated.rowCount) {
      throw new AttendanceError(
        409,
        "EXIT_ALREADY_REGISTERED",
        "Ya registraste tu salida",
      );
    }
    await client.query("COMMIT");
    return publicResponse(
      updated.rows[0],
      action,
      resolvedEmployee.displayName,
    );
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    const pgCode = (error as any)?.code || (error as any)?.cause?.code;
    if (pgCode === "23505") {
      throw new AttendanceError(
        409,
        "ATTENDANCE_CONFLICT",
        "El registro ya fue procesado",
      );
    }
    throw error;
  } finally {
    client.release();
  }
}

export function registerAttendanceRoutes(app: FastifyInstance) {
  app.get(
    "/api/asistencia/profiles",
    { preHandler: requireRole("admin") },
    async (request, reply) => {
      const [tenant] = await db
        .select({ nombre: tenants.nombre, subdominio: tenants.subdominio })
        .from(tenants)
        .where(eq(tenants.id, request.tenantId!))
        .limit(1);
      if (!tenant)
        return reply.code(404).send({ error: "Tenant no encontrado" });
      const items = await db
        .select({
          userId: attendanceProfiles.userId,
          displayName: attendanceProfiles.displayName,
          normalizedName: attendanceProfiles.normalizedName,
          activo: attendanceProfiles.activo,
        })
        .from(attendanceProfiles)
        .where(eq(attendanceProfiles.tenantId, request.tenantId!))
        .orderBy(asc(attendanceProfiles.displayName));
      return { tenant, items };
    },
  );

  app.put(
    "/api/asistencia/profiles/:userId",
    { preHandler: requireRole("admin") },
    async (request, reply) => {
      const { userId } = request.params as any;
      const body = request.body as any;
      if (!UUID_RE.test(userId) || !validDisplayName(body?.displayName)) {
        return reply
          .code(400)
          .send({ error: "Proporciona el nombre completo del empleado" });
      }
      const [target] = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, userId), eq(users.tenantId, request.tenantId!)))
        .limit(1);
      if (!target)
        return reply.code(404).send({ error: "Usuario no encontrado" });
      try {
        const [profile] = await db
          .insert(attendanceProfiles)
          .values({
            userId,
            tenantId: request.tenantId!,
            displayName: String(body.displayName).trim().replace(/\s+/g, " "),
            normalizedName: normalizeAttendanceName(body.displayName),
            activo: body.activo !== false,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: attendanceProfiles.userId,
            set: {
              displayName: String(body.displayName).trim().replace(/\s+/g, " "),
              normalizedName: normalizeAttendanceName(body.displayName),
              activo: body.activo !== false,
              updatedAt: new Date(),
            },
          })
          .returning();
        return profile;
      } catch (error) {
        if (
          (error as any)?.code === "23505" ||
          (error as any)?.cause?.code === "23505"
        ) {
          return reply
            .code(409)
            .send({ error: "Ese nombre ya está asignado a otro empleado" });
        }
        throw error;
      }
    },
  );

  app.get(
    "/api/asistencia/devices",
    { preHandler: requireRole("admin") },
    async (request) => {
      return db
        .select({
          id: attendanceDevices.id,
          nombre: attendanceDevices.nombre,
          activo: attendanceDevices.activo,
          lastUsedAt: attendanceDevices.lastUsedAt,
          createdAt: attendanceDevices.createdAt,
        })
        .from(attendanceDevices)
        .where(eq(attendanceDevices.tenantId, request.tenantId!))
        .orderBy(desc(attendanceDevices.createdAt));
    },
  );

  app.delete(
    "/api/asistencia/devices/:deviceId",
    { preHandler: requireRole("admin") },
    async (request, reply) => {
      const { deviceId } = request.params as any;
      if (!UUID_RE.test(deviceId)) {
        return reply.code(404).send({ error: "Kiosko no encontrado" });
      }
      const [device] = await db
        .update(attendanceDevices)
        .set({ activo: false, updatedAt: new Date() })
        .where(
          and(
            eq(attendanceDevices.id, deviceId),
            eq(attendanceDevices.tenantId, request.tenantId!),
          ),
        )
        .returning({ id: attendanceDevices.id });
      if (!device)
        return reply.code(404).send({ error: "Kiosko no encontrado" });
      return { ok: true };
    },
  );

  app.post(
    "/api/asistencia/devices",
    { preHandler: requireRole("admin") },
    async (request, reply) => {
      const nombre = String((request.body as any)?.nombre ?? "").trim();
      if (nombre.length < 2 || nombre.length > 100) {
        return reply
          .code(400)
          .send({ error: "Escribe un nombre válido para el kiosko" });
      }
      const token = randomBytes(32).toString("base64url");
      const [device] = await db
        .insert(attendanceDevices)
        .values({
          tenantId: request.tenantId!,
          nombre,
          tokenHash: hashDeviceToken(token),
        })
        .returning({
          id: attendanceDevices.id,
          nombre: attendanceDevices.nombre,
        });
      setDeviceCookie(reply, token);
      return reply.code(201).send(device);
    },
  );

  const actorFrom = (request: FastifyRequest) => ({
    id: request.user!.id,
    role: request.user!.role,
    tenantId: request.tenantId!,
  });
  const reportError = (reply: FastifyReply, error: unknown) => {
    if (error instanceof AttendanceReportError) {
      return reply
        .code(error.statusCode)
        .send({ error: error.message, code: error.code });
    }
    throw error;
  };

  app.get(
    "/api/asistencia/reportes/filtros",
    { preHandler: requirePermiso("asistencia", "r") },
    async (request) => getAttendanceFilters(actorFrom(request)),
  );

  app.get(
    "/api/asistencia/reportes",
    { preHandler: requirePermiso("asistencia", "r") },
    async (request, reply) => {
      try {
        return await getAttendanceReport(actorFrom(request), request.query);
      } catch (error) {
        return reportError(reply, error);
      }
    },
  );

  app.get(
    "/api/asistencia/reportes/export",
    { preHandler: requirePermiso("asistencia", "x") },
    async (request, reply) => {
      try {
        const exported = await exportAttendanceCsv(
          actorFrom(request),
          request.query,
        );
        reply.header("Cache-Control", "no-store");
        reply.header("Content-Type", "text/csv; charset=utf-8");
        reply.header(
          "Content-Disposition",
          `attachment; filename="${exported.filename}"`,
        );
        return exported.content;
      } catch (error) {
        return reportError(reply, error);
      }
    },
  );

  const statusHandler = async (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => {
    const tenant = await resolveTenant((request.params as any)?.empresa);
    if (!tenant)
      return reply.code(404).send({ error: "Empresa no encontrada" });
    reply.header("Cache-Control", "no-store");
    return {
      authorized: true,
      device: null,
      tenant: { nombre: tenant.nombre, subdominio: tenant.subdominio },
    };
  };
  app.get("/api/public/attendance/status", statusHandler);
  app.get("/api/public/attendance/:empresa/status", statusHandler);

  app.post(
    "/api/public/attendance/:empresa/check",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      const tenant = await resolveTenant((request.params as any)?.empresa);
      if (!tenant)
        return reply.code(404).send({ error: "Empresa no encontrada" });
      try {
        return await checkAttendance(request, reply, tenant, null);
      } catch (error) {
        if (error instanceof AttendanceError) {
          return reply
            .code(error.statusCode)
            .send({ error: error.message, code: error.code });
        }
        throw error;
      }
    },
  );
}
