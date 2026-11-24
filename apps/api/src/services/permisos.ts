import { db } from "../db/index.js";
import { permisos } from "../db/schema.js";
import { eq } from "drizzle-orm";
import { authMiddleware } from "../middleware/auth.js";
import {
  PERMISSION_MODULES,
  resolveRolePermissions,
  type PermissionModule,
} from "./roles.js";

export const MODULOS = PERMISSION_MODULES;
export type Modulo = PermissionModule;
export type Accion = "r" | "w" | "x";

export async function getPermisosMap(userId: string, role?: string) {
  const rows = role
    ? await db.select().from(permisos).where(eq(permisos.userId, userId))
    : [];
  return resolveRolePermissions(role ?? "", rows);
}

export async function tienePermiso(
  userId: string,
  role: string | undefined,
  modulo: string,
  accion: Accion,
): Promise<boolean> {
  const map = await getPermisosMap(userId, role);
  return !!map[modulo as Modulo]?.[accion];
}

export function requirePermiso(modulo: string, accion: Accion) {
  return async (request: any, reply: any) => {
    await authMiddleware(request, reply);
    if (reply.sent) return;
    const ok = await tienePermiso(
      request.user.id,
      request.user?.role,
      modulo,
      accion,
    );
    if (!ok) {
      return reply
        .code(403)
        .send({ error: "Sin permiso para este módulo", code: "FORBIDDEN" });
    }
  };
}
