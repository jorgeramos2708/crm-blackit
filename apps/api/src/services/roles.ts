export const ROLES = [
  "superadmin",
  "admin",
  "gerencial",
  "ventas",
  "admon",
] as const;

export type Role = (typeof ROLES)[number];

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && ROLES.includes(value as Role);
}

export function isAdminRole(role: unknown): boolean {
  return role === "superadmin" || role === "admin";
}

export function canCreateRole(actorRole: string, targetRole: string): boolean {
  if (!isRole(targetRole)) return false;
  if (actorRole === "superadmin") return true;
  if (actorRole === "admin") {
    return ["gerencial", "ventas", "admon"].includes(targetRole);
  }
  return actorRole === "gerencial" && targetRole === "ventas";
}

// Entrada externa nunca puede crear un superadmin ni introducir un rol fuera del catálogo.
export function normalizeExternalRole(value: unknown): Role {
  const normalized = String(value ?? "")
    .trim()
    .toLowerCase();
  if (["admin", "administrators"].includes(normalized)) return "admin";
  if (["manager", "managers", "gerencial"].includes(normalized)) {
    return "gerencial";
  }
  if (normalized === "admon") return "admon";
  return "ventas";
}

export const PERMISSION_MODULES = [
  "contactos",
  "empresas",
  "oportunidades",
  "productos",
  "presupuestos",
  "tareas",
  "correos",
  "calendario",
  "campañas",
  "plantillas",
  "listas",
  "automatizaciones",
  "actividades",
  "reportes",
  "asistencia",
] as const;

export type PermissionModule = (typeof PERMISSION_MODULES)[number];
export type Permission = { r: boolean; w: boolean; x: boolean };
export type PermissionMap = Record<PermissionModule, Permission>;
export interface PermissionRow extends Permission {
  modulo: string;
}

function makePreset(
  readWrite: readonly PermissionModule[] = [],
  readOnly: readonly PermissionModule[] = [],
  full = false,
): PermissionMap {
  return Object.fromEntries(
    PERMISSION_MODULES.map((modulo) => [
      modulo,
      {
        r: full || readWrite.includes(modulo) || readOnly.includes(modulo),
        w: full || readWrite.includes(modulo),
        x: full,
      },
    ]),
  ) as PermissionMap;
}

const allModules = PERMISSION_MODULES;
const commercialWrite = [
  "contactos",
  "empresas",
  "oportunidades",
  "presupuestos",
  "tareas",
  "correos",
  "calendario",
  "actividades",
] as const satisfies readonly PermissionModule[];

export const ROLE_PRESETS: Record<Role, PermissionMap> = {
  superadmin: makePreset([], [], true),
  admin: makePreset([], [], true),
  gerencial: makePreset(
    [...commercialWrite, "campañas", "plantillas", "listas"],
    ["productos", "reportes"],
  ),
  ventas: makePreset(commercialWrite, ["productos", "reportes"]),
  admon: makePreset(
    ["actividades"],
    allModules.filter((modulo) => modulo !== "actividades"),
  ),
};

// Asistencia: consulta y exportación, sin administrar perfiles ni kioskos.
for (const role of ["gerencial", "ventas", "admon"] as const) {
  ROLE_PRESETS[role].asistencia = { r: true, w: false, x: true };
}

export function resolveRolePermissions(
  role: string,
  rows: readonly PermissionRow[],
): PermissionMap {
  const preset = ROLE_PRESETS[role as Role] ?? makePreset();
  const resolved = Object.fromEntries(
    PERMISSION_MODULES.map((modulo) => [modulo, { ...preset[modulo] }]),
  ) as PermissionMap;

  for (const row of rows) {
    if (!PERMISSION_MODULES.includes(row.modulo as PermissionModule)) continue;
    const modulo = row.modulo as PermissionModule;
    resolved[modulo] = {
      r: preset[modulo].r && row.r,
      w: preset[modulo].w && row.w,
      x: preset[modulo].x && row.x,
    };
  }
  return resolved;
}
