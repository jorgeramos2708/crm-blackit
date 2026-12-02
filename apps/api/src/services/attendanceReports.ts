import { and, asc, eq, inArray } from "drizzle-orm";
import { db, pool } from "../db/index.js";
import { attendanceDevices, attendanceProfiles, users } from "../db/schema.js";
import { getDescendantIds } from "./hierarchy.js";
import { isAdminRole } from "./roles.js";
import { toCsv } from "./csv.js";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const REPORT_FROM = `
  FROM public.attendance_days AS d
  LEFT JOIN public.users AS u ON u.id = d.user_id
  LEFT JOIN public.attendance_devices AS entry_device ON entry_device.id = d.entry_device_id
  LEFT JOIN public.attendance_devices AS exit_device ON exit_device.id = d.exit_device_id
`;

interface Actor {
  id: string;
  role: string;
  tenantId: string;
}

export class AttendanceReportError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function allowedUserIds(actor: Actor): Promise<string[] | null> {
  if (isAdminRole(actor.role) || actor.role === "admon") return null;
  if (actor.role === "ventas") return [actor.id];
  if (actor.role === "gerencial") {
    return [
      actor.id,
      ...(await getDescendantIds(pool, actor.id, actor.tenantId)),
    ];
  }
  return [];
}

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

async function buildQuery(actor: Actor, query: any) {
  const desde = query?.desde;
  const hasta = query?.hasta;
  if (!validDate(desde) || !validDate(hasta) || desde > hasta) {
    throw new AttendanceReportError(
      400,
      "INVALID_DATE_RANGE",
      "Rango de fechas inválido",
    );
  }
  const days =
    (Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) /
      86400000 +
    1;
  if (days > 366) {
    throw new AttendanceReportError(
      400,
      "DATE_RANGE_TOO_LARGE",
      "El rango máximo es 366 días",
    );
  }

  const allowed = await allowedUserIds(actor);
  const conditions = ["d.tenant_id = $1"];
  const params: any[] = [actor.tenantId];
  const addParam = (value: any) => {
    params.push(value);
    return `$${params.length}`;
  };
  conditions.push(`d.work_date >= ${addParam(desde)}::date`);
  conditions.push(`d.work_date <= ${addParam(hasta)}::date`);
  if (allowed?.length === 0) conditions.push("false");
  else if (allowed)
    conditions.push(`d.user_id = ANY(${addParam(allowed)}::uuid[])`);

  if (query?.userId) {
    if (!UUID_RE.test(query.userId)) {
      throw new AttendanceReportError(400, "INVALID_USER", "Empleado inválido");
    }
    if (allowed && !allowed.includes(query.userId)) {
      throw new AttendanceReportError(
        403,
        "FORBIDDEN",
        "No tienes acceso a ese empleado",
      );
    }
    conditions.push(`d.user_id = ${addParam(query.userId)}::uuid`);
  }
  if (query?.deviceId) {
    if (!UUID_RE.test(query.deviceId)) {
      throw new AttendanceReportError(400, "INVALID_DEVICE", "Kiosko inválido");
    }
    const param = addParam(query.deviceId);
    conditions.push(
      `(d.entry_device_id = ${param}::uuid OR d.exit_device_id = ${param}::uuid)`,
    );
  }
  if (query?.estado === "completa") conditions.push("d.exit_at IS NOT NULL");
  else if (query?.estado === "sin_salida") conditions.push("d.exit_at IS NULL");
  else if (query?.estado) {
    throw new AttendanceReportError(400, "INVALID_STATUS", "Estado inválido");
  }

  const page = Math.max(1, Number.parseInt(query?.page || "1", 10) || 1);
  const pageSize = Math.min(
    100,
    Math.max(1, Number.parseInt(query?.pageSize || "50", 10) || 50),
  );
  return {
    desde,
    hasta,
    page,
    pageSize,
    where: conditions.join(" AND "),
    params,
    allowed,
  };
}

function dateOnly(value: any): string {
  return value instanceof Date
    ? value.toISOString().slice(0, 10)
    : String(value).slice(0, 10);
}

function mapRow(row: any) {
  return {
    id: row.id,
    userId: row.user_id,
    workDate: dateOnly(row.work_date),
    displayName: row.display_name,
    entryAt: row.entry_at,
    exitAt: row.exit_at,
    entryDevice: row.entry_device_id
      ? { id: row.entry_device_id, nombre: row.entry_device_name }
      : null,
    exitDevice: row.exit_device_id
      ? { id: row.exit_device_id, nombre: row.exit_device_name }
      : null,
    estado: row.exit_at ? "completa" : "sin_salida",
  };
}

async function querySummary(query: Awaited<ReturnType<typeof buildQuery>>) {
  const summary = await pool.query(
    `SELECT count(*)::int AS days_worked,
            count(d.exit_at)::int AS complete,
            (count(*) - count(d.exit_at))::int AS incomplete,
            count(DISTINCT coalesce(d.user_id::text, d.employee_name_snapshot))::int AS employees
     ${REPORT_FROM} WHERE ${query.where}`,
    query.params,
  );
  const byEmployee = await pool.query(
    `SELECT d.user_id,
            d.employee_name_snapshot AS display_name,
            count(*)::int AS days_worked,
            count(d.exit_at)::int AS complete,
            (count(*) - count(d.exit_at))::int AS incomplete
     ${REPORT_FROM} WHERE ${query.where}
     GROUP BY d.user_id, d.employee_name_snapshot
     ORDER BY display_name`,
    query.params,
  );
  const row = summary.rows[0];
  return {
    summary: {
      daysWorked: row.days_worked,
      complete: row.complete,
      incomplete: row.incomplete,
      employees: row.employees,
    },
    byEmployee: byEmployee.rows.map((employee) => ({
      userId: employee.user_id,
      displayName: employee.display_name,
      daysWorked: employee.days_worked,
      complete: employee.complete,
      incomplete: employee.incomplete,
    })),
  };
}

export async function getAttendanceReport(actor: Actor, queryInput: any) {
  const query = await buildQuery(actor, queryInput);
  const result = await pool.query(
    `SELECT d.id, d.user_id, d.work_date, d.entry_at, d.exit_at,
            d.entry_device_id, d.exit_device_id,
            d.employee_name_snapshot AS display_name,
            entry_device.nombre AS entry_device_name,
            exit_device.nombre AS exit_device_name
     ${REPORT_FROM} WHERE ${query.where}
     ORDER BY d.work_date DESC, display_name, d.id
     LIMIT $${query.params.length + 1} OFFSET $${query.params.length + 2}`,
    [...query.params, query.pageSize, (query.page - 1) * query.pageSize],
  );
  const aggregates = await querySummary(query);
  return {
    rows: result.rows.map(mapRow),
    ...aggregates,
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total: aggregates.summary.daysWorked,
      pages: Math.ceil(aggregates.summary.daysWorked / query.pageSize),
    },
  };
}

export async function getAttendanceFilters(actor: Actor) {
  const allowed = await allowedUserIds(actor);
  const conditions = [eq(attendanceProfiles.tenantId, actor.tenantId)];
  if (allowed?.length === 0) return { employees: [], devices: [] };
  if (allowed) conditions.push(inArray(attendanceProfiles.userId, allowed));
  const employees = await db
    .select({
      userId: attendanceProfiles.userId,
      displayName: attendanceProfiles.displayName,
    })
    .from(attendanceProfiles)
    .innerJoin(users, eq(users.id, attendanceProfiles.userId))
    .where(
      and(
        ...conditions,
        eq(attendanceProfiles.activo, true),
        eq(users.activo, true),
        eq(users.tenantId, actor.tenantId),
      ),
    )
    .orderBy(asc(attendanceProfiles.displayName));
  const devices = await db
    .select({ id: attendanceDevices.id, nombre: attendanceDevices.nombre })
    .from(attendanceDevices)
    .where(
      and(
        eq(attendanceDevices.tenantId, actor.tenantId),
        eq(attendanceDevices.activo, true),
      ),
    )
    .orderBy(asc(attendanceDevices.nombre));
  return { employees, devices };
}

function mexicoTimestamp(value: any): string {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(new Date(value));
  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}:${part("second")}`;
}

export async function exportAttendanceCsv(actor: Actor, queryInput: any) {
  const query = await buildQuery(actor, queryInput);
  const result = await pool.query(
    `SELECT d.id, d.user_id, d.work_date, d.entry_at, d.exit_at,
            d.entry_device_id, d.exit_device_id,
            d.employee_name_snapshot AS display_name,
            entry_device.nombre AS entry_device_name,
            exit_device.nombre AS exit_device_name
     ${REPORT_FROM} WHERE ${query.where}
     ORDER BY d.work_date, display_name, d.entry_at, d.id
     LIMIT 10001`,
    query.params,
  );
  if ((result.rowCount ?? result.rows.length) > 10000) {
    throw new AttendanceReportError(
      413,
      "EXPORT_TOO_LARGE",
      "Reduce el rango o los filtros a un máximo de 10000 filas",
    );
  }
  const headers = [
    "Fecha trabajada",
    "Empleado",
    "Fecha y hora de entrada",
    "Fecha y hora de salida",
    "Estado",
    "Kiosko de entrada",
    "Kiosko de salida",
  ];
  const rows = result.rows.map((row) => ({
    "Fecha trabajada": dateOnly(row.work_date),
    Empleado: row.display_name,
    "Fecha y hora de entrada": mexicoTimestamp(row.entry_at),
    "Fecha y hora de salida": mexicoTimestamp(row.exit_at),
    Estado: row.exit_at ? "Completa" : "Sin salida",
    "Kiosko de entrada": row.entry_device_name || "",
    "Kiosko de salida": row.exit_device_name || "",
  }));
  return {
    filename: `asistencia_${query.desde}_${query.hasta}.csv`,
    content: toCsv(headers, rows),
  };
}
