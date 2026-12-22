import { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { db, pool } from "../db/index.js";
import { drizzle } from "drizzle-orm/node-postgres";
import { redis } from "../services/redis.js";
import { env } from "../config.js";
import {
  users,
  pipelines,
  pipelineStages,
  oportunidades,
  contactos,
  companies,
  contactCompanies,
  commercialBackfillConflicts,
  automatizaciones,
  emailTemplates,
  emailCampaigns,
  activities,
  contactLists,
  contactListMembers,
  emailTracking,
  emailSubscriptions,
  microsoftGraphTokens,
  microsoftGraphSubscriptions,
  microsoftConfig,
  apiTokens,
  webhookEndpoints,
  webhookDeliveries,
  customFields,
  tareas,
  archivos,
  googleConfig,
  googleTokens,
  equipos,
  equipoMiembros,
  vistasGuardadas,
  productos,
  presupuestos,
  permisos,
  ajustes,
  meetingTypes,
  meetingSlots,
  attendanceProfiles,
  companyCatalogValues,
} from "../db/schema.js";
import { leadScoringRules } from "../db/schema.js";
import {
  eq,
  desc,
  asc,
  and,
  or,
  ne,
  gte,
  ilike,
  count,
  sql,
  inArray,
} from "drizzle-orm";
import {
  hashPassword,
  verifyPassword,
  generateToken,
  setAuthCookie,
  clearAuthCookie,
  sessionTtlSeconds,
} from "../services/auth.js";
import { authMiddleware, requireRole } from "../middleware/auth.js";
import { registerAttendanceRoutes } from "./attendance.js";
import { normalizeAttendanceName } from "./attendance.js";
import {
  createPipelineStage,
  deletePipelineStage,
  listPipelineStages,
  PipelineStageError,
  reorderPipelineStages,
  transitionOpportunityStage,
  updatePipelineStage,
} from "../services/pipelineStages.js";
import {
  processAutomatizaciones,
  renderTemplate,
  sendEmail,
  logActivity,
} from "../services/automatizaciones.js";
import { parseTrackingId } from "../services/email.js";
import {
  scheduleCampaignSend,
  scheduleTaskDueReminder,
  cancelJob,
  getCampaignQueue,
  getTaskQueue,
} from "../services/queues.js";
import { encrypt } from "../services/crypto.js";
import { parseCsv, toCsv } from "../services/csv.js";
import {
  WEBHOOK_EVENTS,
  createApiToken,
  emitEvent,
} from "../services/webhooks.js";
import {
  ENTIDADES,
  TIPOS,
  getActiveFields,
  sanitizeCustom,
} from "../services/customFields.js";
import { MODULOS, getPermisosMap, tienePermiso } from "../services/permisos.js";
import type { Accion } from "../services/permisos.js";
import { canCreateRole, isRole } from "../services/roles.js";
import {
  COMMERCIAL_CATALOGS,
  findInvalidCompanyCatalogValue,
  normalizeCompanyCatalogValues,
} from "../services/commercialCatalogs.js";
import {
  buildEntityVisibilityCondition,
  buildOwnerVisibilityCondition,
  buildPresupuestoVisibilityCondition,
  buildTenantVisibilityCondition,
  canAssignOwner,
  canPerformScopeAction,
  isAuthScopeV2Enabled,
  resolveCreateOwner,
  resolveVisibilityScope,
} from "../services/scope.js";
import {
  canUseOperationalChannel,
  filterOperationalResources,
  findOperationalResource,
  registerOperationalResource,
  removeOperationalResource,
  type OperationalResourceKind,
} from "../services/operationalScope.js";
import {
  assertActiveSuperadminRemains,
  assertNoSubordinates,
  getDescendantIds,
  HierarchyError,
  reassignDirectSubordinates,
  validateManagerAssignment,
} from "../services/hierarchy.js";
import { storage, bucketName } from "../services/storage.js";
import { validateCompanyDocument } from "../services/companyDocuments.js";
import {
  GOOGLE_SCOPES,
  getGoogleConfig,
  buildGoogleState,
  parseGoogleState,
  getGoogleAuthUrl,
  exchangeGoogleCode,
  storeGoogleTokens,
  getGmailMessages,
} from "../services/google.js";
import {
  registerSamlRoutes,
  registerOidcRoutes,
  loadTenantSSOConfigs,
} from "../services/sso.js";
import { registerSCIMRoutes } from "../services/scim.js";
import {
  registerFieldPermissionRoutes,
  fieldPermissionMiddleware,
  createFieldFilter,
  createWriteFieldFilter,
} from "../middleware/fieldPermissions.js";
import { FieldPermissionService } from "../services/fieldPermissions.js";
import { ReportsService } from "../services/reports.js";
import { ReportSchedulerService } from "../services/reportScheduler.js";
import { sendCampaignEmail } from "../services/campaigns.js";
import { MeetingSchedulerService } from "../services/meetingScheduler.js";
import {
  sendGmail,
  getGoogleProfile,
  getGoogleCalendar,
} from "../services/google.js";
import { getUserCalendar } from "../services/microsoftGraph.js";
import {
  getAuthUrl,
  buildAuthState,
  parseAuthState,
  getGlobalConfig,
  storeUserTokens,
  sendEmailViaGraph,
  getUserEmails,
  createUserSubscription,
  renewUserSubscription,
  deleteUserSubscription,
  getUserProfile,
  exchangeCodeForTokens,
} from "../services/microsoftGraph.js";

declare module "fastify" {
  interface FastifyRequest {
    user?: {
      id: string;
      email: string;
      role: string;
      name: string;
    };
  }
}

// Type definitions for route parameters
interface PipelineParams {
  id: string;
}

interface PipelineStageParams {
  id: string;
}

interface OportunidadParams {
  id: string;
}

interface ContactoParams {
  id: string;
}

interface CompanyParams {
  id: string;
}

interface CompanyContactParams {
  id: string;
  contactoId: string;
}

interface CompaniesQuery {
  limit?: string;
  offset?: string;
  q?: string;
  sortBy?: string;
  sortDir?: string;
  alcance?: string;
}

// El frontend reenvía el objeto completo (incluye id/createdAt/updatedAt como texto).
// Drizzle exige Date en timestamp: se depuran antes de actualizar.
function stripReadonly<T extends Record<string, any>>(
  body: T,
): Omit<T, "id" | "createdAt" | "updatedAt"> {
  const { id, createdAt, updatedAt, ...rest } = body;
  void id;
  void createdAt;
  void updatedAt;
  return rest;
}

// Ownership: mutations sobre recursos ajenos requieren admin.
// Devuelve 403 con mensaje; 404 si no existe (sin oráculo).
function esAdminReq(req: any): boolean {
  return req?.user?.role === "admin" || req?.user?.role === "superadmin";
}
function duenoOk(duenoId: string | null | undefined, req: any): boolean {
  if (esAdminReq(req)) return true;
  if (!duenoId) return true; // legado sin dueño: módulo manda
  return duenoId === req?.user?.id;
}

function operationalActor(req: FastifyRequest) {
  return {
    id: req.user!.id,
    role: req.user!.role,
    tenantId: req.tenantId || "",
  };
}

async function contactScopeConditions(req: FastifyRequest, alcance?: unknown) {
  const actor = operationalActor(req);
  const scope = await resolveVisibilityScope(pool, actor, alcance);
  return [
    buildTenantVisibilityCondition(contactos.tenantId, actor),
    buildOwnerVisibilityCondition(contactos.propietarioId, scope),
  ];
}

async function companyScopeConditions(req: FastifyRequest, alcance?: unknown) {
  const actor = operationalActor(req);
  const scope = await resolveVisibilityScope(pool, actor, alcance);
  return [
    buildTenantVisibilityCondition(companies.tenantId, actor),
    buildOwnerVisibilityCondition(companies.propietarioId, scope),
  ];
}

async function visibleOperationalRows<T extends { id: string }>(
  rows: T[],
  kind: OperationalResourceKind,
  req: FastifyRequest,
): Promise<T[]> {
  if (!isAuthScopeV2Enabled()) return rows;
  return filterOperationalResources(rows, kind, operationalActor(req));
}

async function writableOperationalResource<T extends { id: string }>(
  rows: T[],
  kind: OperationalResourceKind,
  req: FastifyRequest,
): Promise<T | null> {
  if (!isAuthScopeV2Enabled()) return rows[0] || null;
  return findOperationalResource(rows, kind, operationalActor(req));
}

async function readImportRows(
  req: FastifyRequest,
  res: FastifyReply,
): Promise<Record<string, string>[] | null> {
  let file: any;
  try {
    file = await (req as any).file();
  } catch {
    await res
      .code(400)
      .send({ error: "Archivo requerido (campo file, multipart)" });
    return null;
  }
  if (!file) {
    await res.code(400).send({ error: "Archivo requerido (campo file)" });
    return null;
  }
  const { rows } = parseCsv((await file.toBuffer()).toString("utf8"));
  if (!rows.length) {
    await res.code(400).send({ error: "CSV vacío o sin cabeceras" });
    return null;
  }
  if (rows.length > 5000) {
    await res.code(400).send({ error: "Máximo 5000 filas" });
    return null;
  }
  return rows;
}

function requireBulkAccess(req: FastifyRequest, res: FastifyReply): boolean {
  if (
    isAuthScopeV2Enabled() &&
    !canPerformScopeAction(operationalActor(req), "bulk")
  ) {
    void res.code(403).send({
      error: "Acción masiva no permitida para este rol",
      code: "FORBIDDEN",
    });
    return false;
  }
  return true;
}

interface AutomatizacionParams {
  id: string;
}

interface EmailTemplateParams {
  id: string;
}

interface EmailCampaignParams {
  id: string;
  campaignId: string;
}

interface EmailSubscriptionParams {
  id: string;
  token: string;
}

interface ContactListParams {
  id: string;
}

interface OportunidadesQuery {
  limit?: string;
  offset?: string;
  q?: string;
  stageId?: string;
  pipelineId?: string;
  empresaId?: string;
  propietarioId?: string;
  sortBy?: string;
  sortDir?: string;
  alcance?: string;
}

interface ContactosQuery {
  limit?: string;
  offset?: string;
  q?: string;
  empresaId?: string;
  sortBy?: string;
  sortDir?: string;
  alcance?: string;
}

interface CreateOportunidadBody {
  nombre: string;
  descripcion?: string;
  pipelineId?: string;
  stageId?: string;
  contactoId?: string;
  empresaId: string;
  esPrincipal?: boolean;
  importe?: number;
  probabilidad?: number;
  ivaIncluido?: boolean;
  fechaCierreEstimada?: string;
  propietarioId?: string;
}

interface UpdateOportunidadBody {
  nombre?: string;
  descripcion?: string;
  pipelineId?: string;
  stageId?: string;
  contactoId?: string;
  empresaId?: string;
  esPrincipal?: boolean;
  importe?: number;
  probabilidad?: number;
  ivaIncluido?: boolean;
  fechaCierreEstimada?: string;
  completadoEn?: string | null;
  propietarioId?: string;
  estadoCierre?: "abierto" | "ganado" | "perdido";
  motivoGanado?: string | null;
  motivoPerdido?: string | null;
}

interface CreateContactoBody {
  nombre: string;
  email?: string;
  telefono?: string;
  empresa?: string;
  cargo?: string;
}

interface CreatePipelineBody {
  nombre: string;
  descripcion?: string;
}

interface CreatePipelineStageBody {
  pipelineId: string;
  nombre: string;
  key?: string;
  outcome?: "open" | "won" | "lost";
  color?: string;
  orden?: number;
  esInicial?: boolean;
  probabilidad?: number;
  activo?: boolean;
}

function sendPipelineStageError(res: FastifyReply, error: unknown) {
  if (error instanceof PipelineStageError) {
    return res
      .code(error.status)
      .send({ error: error.message, code: error.code });
  }
  throw error;
}

interface CreateAutomatizacionBody {
  nombre: string;
  descripcion?: string;
  evento: string;
  condiciones: unknown[];
  acciones: unknown[];
  activo?: boolean;
}

interface CreateEmailTemplateBody {
  nombre: string;
  asunto: string;
  contenidoHtml: string;
  contenidoTexto?: string;
  variables?: string[];
}

interface CreateEmailCampaignBody {
  nombre: string;
  templateId: string;
  remitenteNombre: string;
  remitenteEmail: string;
  asunto: string;
  estado?: string;
  programadaPara?: string;
}

const TEMA_DEFAULT = { fondo: "#f3f6fb", panel: "#e9eef6" };

const CATALOG_FIELDS_EDITABLES = ["giro"] as const;

async function catalogRows(tenantId: string, field: string) {
  return db
    .select({
      id: companyCatalogValues.id,
      value: companyCatalogValues.value,
      activo: companyCatalogValues.activo,
    })
    .from(companyCatalogValues)
    .where(
      and(
        eq(companyCatalogValues.tenantId, tenantId),
        eq(companyCatalogValues.field, field),
      ),
    )
    .orderBy(asc(companyCatalogValues.value));
}

async function catalogExtraValues(
  tenantId: string | undefined,
  field: string,
): Promise<string[]> {
  if (!tenantId) return [];
  const rows = await db
    .select({ value: companyCatalogValues.value })
    .from(companyCatalogValues)
    .where(
      and(
        eq(companyCatalogValues.tenantId, tenantId),
        eq(companyCatalogValues.field, field),
        eq(companyCatalogValues.activo, true),
      ),
    );
  return rows.map((row) => row.value);
}

async function catalogExcludedValues(
  tenantId: string | undefined,
  field: string,
): Promise<string[]> {
  if (!tenantId) return [];
  const base =
    (COMMERCIAL_CATALOGS as Record<string, readonly string[]>)[field] || [];
  const rows = await db
    .select({ value: companyCatalogValues.value })
    .from(companyCatalogValues)
    .where(
      and(
        eq(companyCatalogValues.tenantId, tenantId),
        eq(companyCatalogValues.field, field),
        eq(companyCatalogValues.activo, false),
      ),
    );
  return rows
    .map((row) => row.value)
    .filter((value) => (base as readonly string[]).includes(value));
}

async function catalogExtrasByField(tenantId: string | undefined): Promise<{
  extras: Record<string, string[]>;
  excluded: Record<string, string[]>;
}> {
  const extras: Record<string, string[]> = {};
  const excluded: Record<string, string[]> = {};
  for (const field of CATALOG_FIELDS_EDITABLES) {
    extras[field] = await catalogExtraValues(tenantId, field);
    excluded[field] = await catalogExcludedValues(tenantId, field);
  }
  return { extras, excluded };
}

async function catalogResponse(tenantId: string | undefined, field: string) {
  const base =
    (COMMERCIAL_CATALOGS as Record<string, readonly string[]>)[field] || [];
  const rows = tenantId ? await catalogRows(tenantId, field) : [];
  const hidden = rows.filter((row) => !row.activo);
  const hiddenValues = new Set(hidden.map((row) => row.value));
  const customActive = rows.filter(
    (row) => row.activo && !(base as readonly string[]).includes(row.value),
  );
  const values = [
    ...(base as readonly string[]).filter((item) => !hiddenValues.has(item)),
    ...customActive.map((row) => row.value),
  ];
  return {
    field,
    values: [...new Set(values)],
    custom: customActive.map((row) => ({ id: row.id, value: row.value })),
    hidden: hidden.map((row) => ({ id: row.id, value: row.value })),
  };
}

export async function registerAuthRoutes(app: FastifyInstance) {
  registerAttendanceRoutes(app);

  // Catálogos comerciales editables (giro). La lista base vive en el código;
  // los valores personalizados del tenant viven en company_catalog_values.
  app.get<{ Params: { field: string } }>(
    "/api/catalogs/:field",
    { preHandler: authMiddleware },
    async (req, res) => {
      const { field } = req.params;
      if (!(CATALOG_FIELDS_EDITABLES as readonly string[]).includes(field)) {
        return res.code(404).send({ error: "Catálogo no encontrado" });
      }
      return res.send(await catalogResponse((req as any).tenantId, field));
    },
  );

  app.post<{ Params: { field: string }; Body: { value?: unknown } }>(
    "/api/catalogs/:field",
    { preHandler: [authMiddleware, requireRole("admin")] },
    async (req, res) => {
      const { field } = req.params;
      if (!(CATALOG_FIELDS_EDITABLES as readonly string[]).includes(field)) {
        return res.code(404).send({ error: "Catálogo no encontrado" });
      }
      const value = String(req.body?.value ?? "").trim();
      if (!value) {
        return res.code(400).send({ error: "El valor es obligatorio" });
      }
      if (value.length > 100) {
        return res.code(400).send({ error: "Máximo 100 caracteres" });
      }
      const tenantId = (req as any).tenantId;
      if (!tenantId) {
        return res
          .code(400)
          .send({ error: "El usuario no pertenece a un tenant" });
      }
      const base =
        (COMMERCIAL_CATALOGS as Record<string, readonly string[]>)[field] || [];
      const [existing] = await db
        .select({ id: companyCatalogValues.id })
        .from(companyCatalogValues)
        .where(
          and(
            eq(companyCatalogValues.tenantId, tenantId),
            eq(companyCatalogValues.field, field),
            eq(companyCatalogValues.value, value),
          ),
        )
        .limit(1);
      if (existing) {
        // Reactiva un giro oculto (base o personalizado)
        await db
          .update(companyCatalogValues)
          .set({ activo: true })
          .where(eq(companyCatalogValues.id, existing.id));
      } else if (!(base as readonly string[]).includes(value)) {
        // Nuevo personalizado (los base ya son activos por defecto)
        await db.insert(companyCatalogValues).values({
          tenantId,
          field,
          value,
          activo: true,
        });
      }
      return res.send(await catalogResponse(tenantId, field));
    },
  );

  app.post<{ Params: { field: string }; Body: { value?: unknown } }>(
    "/api/catalogs/:field/ocultar",
    { preHandler: [authMiddleware, requireRole("admin")] },
    async (req, res) => {
      const { field } = req.params;
      if (!(CATALOG_FIELDS_EDITABLES as readonly string[]).includes(field)) {
        return res.code(404).send({ error: "Catálogo no encontrado" });
      }
      const value = String(req.body?.value ?? "").trim();
      if (!value) {
        return res.code(400).send({ error: "El valor es obligatorio" });
      }
      const tenantId = (req as any).tenantId;
      if (!tenantId) {
        return res
          .code(400)
          .send({ error: "El usuario no pertenece a un tenant" });
      }
      await db
        .insert(companyCatalogValues)
        .values({ tenantId, field, value, activo: false })
        .onConflictDoUpdate({
          target: [
            companyCatalogValues.tenantId,
            companyCatalogValues.field,
            companyCatalogValues.value,
          ],
          set: { activo: false },
        });
      return res.send(await catalogResponse(tenantId, field));
    },
  );

  app.delete<{ Params: { field: string; id: string } }>(
    "/api/catalogs/:field/:id",
    { preHandler: [authMiddleware, requireRole("admin")] },
    async (req, res) => {
      const { field, id } = req.params;
      if (!(CATALOG_FIELDS_EDITABLES as readonly string[]).includes(field)) {
        return res.code(404).send({ error: "Catálogo no encontrado" });
      }
      const tenantId = (req as any).tenantId;
      await db
        .update(companyCatalogValues)
        .set({ activo: false })
        .where(
          and(
            eq(companyCatalogValues.id, id),
            eq(companyCatalogValues.tenantId, tenantId || ""),
          ),
        );
      return res.send(await catalogResponse(tenantId, field));
    },
  );

  app.get("/health", async () => ({
    status: "ok",
    timestamp: new Date().toISOString(),
  }));

  // Config pública del despliegue (sin secretos): moneda USD/MXN
  app.get("/api/config", async () => ({ currency: env.CURRENCY }));

  // Marca del despliegue (personalización): pública en lectura, solo admin escribe
  const MARCA_CLAVES = [
    "marca_nombre",
    "marca_color",
    "marca_logo",
    "marca_fondo",
    "marca_tema",
  ] as const;
  app.get("/api/ajustes/marca", async () => {
    const rows = await db
      .select()
      .from(ajustes)
      .where(or(...MARCA_CLAVES.map((c) => eq(ajustes.clave, c))));
    const map: Record<string, any> = {};
    for (const r of rows) map[r.clave] = r.valor;
    const tema = (
      map.marca_tema && typeof map.marca_tema === "object" ? map.marca_tema : {}
    ) as Record<string, string>;
    return {
      nombre: typeof map.marca_nombre === "string" ? map.marca_nombre : "CRM",
      color: typeof map.marca_color === "string" ? map.marca_color : "",
      logo: typeof map.marca_logo === "string" ? map.marca_logo : "",
      fondo: typeof map.marca_fondo === "string" ? map.marca_fondo : "",
      tema: {
        fondo: /^#[0-9a-fA-F]{6}$/.test(tema.fondo || "")
          ? tema.fondo
          : TEMA_DEFAULT.fondo,
        panel: /^#[0-9a-fA-F]{6}$/.test(tema.panel || "")
          ? tema.panel
          : TEMA_DEFAULT.panel,
      },
    };
  });

  app.put(
    "/api/ajustes/marca",
    { preHandler: requireRole("admin") },
    async (req, res) => {
      const body = req.body as {
        nombre?: string;
        color?: string;
        logo?: string | null;
        fondo?: string | null;
        tema?: { fondo?: string; panel?: string };
      };
      const out: Record<string, string> = {};
      if (body.nombre !== undefined) {
        const nombre = String(body.nombre).slice(0, 60).trim() || "CRM";
        await db
          .insert(ajustes)
          .values({
            clave: "marca_nombre",
            valor: nombre,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [ajustes.clave],
            set: { valor: nombre, updatedAt: new Date() },
          });
        out.nombre = nombre;
      }
      if (body.color !== undefined) {
        const color = /^#[0-9a-fA-F]{6}$/.test(String(body.color))
          ? String(body.color)
          : "";
        await db
          .insert(ajustes)
          .values({ clave: "marca_color", valor: color, updatedAt: new Date() })
          .onConflictDoUpdate({
            target: [ajustes.clave],
            set: { valor: color, updatedAt: new Date() },
          });
        out.color = color;
      }
      if (body.logo !== undefined) {
        const logo =
          body.logo &&
          String(body.logo).startsWith("data:image/") &&
          String(body.logo).length <= 500000
            ? String(body.logo)
            : "";
        await db
          .insert(ajustes)
          .values({ clave: "marca_logo", valor: logo, updatedAt: new Date() })
          .onConflictDoUpdate({
            target: [ajustes.clave],
            set: { valor: logo, updatedAt: new Date() },
          });
        out.logo = logo ? "ok" : "";
      }
      if (body.fondo !== undefined) {
        const f = String(body.fondo || "");
        const fondo =
          f === "" ||
          /^#[0-9a-fA-F]{6}$/.test(f) ||
          (f.startsWith("data:image/") && f.length <= 1000000)
            ? f
            : "";
        await db
          .insert(ajustes)
          .values({ clave: "marca_fondo", valor: fondo, updatedAt: new Date() })
          .onConflictDoUpdate({
            target: [ajustes.clave],
            set: { valor: fondo, updatedAt: new Date() },
          });
        out.fondo = fondo ? "ok" : "";
      }
      if (body.tema !== undefined && typeof body.tema === "object") {
        const esHex = (v: unknown) => /^#[0-9a-fA-F]{6}$/.test(String(v || ""));
        // Merge con el valor actual en BD: un campo ausente/inválido conserva
        // el existente en vez de revertir al default (evita clobber en guardados
        // parciales o con el formulario aún sin cargar).
        const actuales = await db
          .select()
          .from(ajustes)
          .where(eq(ajustes.clave, "marca_tema"))
          .limit(1);
        const actual = (actuales[0]?.valor || {}) as Record<string, string>;
        const tema = {
          fondo: esHex(body.tema?.fondo)
            ? String(body.tema.fondo)
            : esHex(actual.fondo)
              ? String(actual.fondo)
              : TEMA_DEFAULT.fondo,
          panel: esHex(body.tema?.panel)
            ? String(body.tema.panel)
            : esHex(actual.panel)
              ? String(actual.panel)
              : TEMA_DEFAULT.panel,
        };
        await db
          .insert(ajustes)
          .values({
            clave: "marca_tema",
            valor: tema as any,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [ajustes.clave],
            set: { valor: tema as any, updatedAt: new Date() },
          });
        out.tema = "ok";
      }
      return out;
    },
  );

  // ── Push: clave pública VAPID (pública, sin sesión) ──
  // Se declara aquí, fuera de los bloques con authMiddleware global.
  let vapidKeys: { publicKey: string; privateKey: string } | null = null;

  async function getWebPush(): Promise<any> {
    // Compat ESM/CJS: web-push expone la API en `default` al importarse dinámicamente
    const m: any = await import("web-push");
    return m && m.default && m.default.setVapidDetails ? m.default : m;
  }

  async function getVapidKeys(): Promise<{
    publicKey: string;
    privateKey: string;
  }> {
    if (!vapidKeys) {
      // Persistir en ajustes: las claves en memoria rotarían en cada restart
      // e invalidarían todas las suscripciones push existentes.
      const { ajustes } = await import("../db/schema.js");
      const { db } = await import("../db/index.js");
      const { eq, inArray } = await import("drizzle-orm");
      try {
        const rows = await db
          .select()
          .from(ajustes)
          .where(inArray(ajustes.clave, ["vapid_public", "vapid_private"]));
        const map: Record<string, string> = {};
        for (const r of rows) {
          if (typeof r.valor === "string") map[r.clave] = r.valor;
        }
        if (map.vapid_public && map.vapid_private) {
          vapidKeys = {
            publicKey: map.vapid_public,
            privateKey: map.vapid_private,
          };
        }
      } catch {
        /* si falla la lectura, se generan y se intentan guardar */
      }
      if (!vapidKeys) {
        const webPush = await getWebPush();
        const fresh = webPush.generateVAPIDKeys();
        vapidKeys = fresh;
        try {
          for (const [clave, valor] of [
            ["vapid_public", fresh.publicKey],
            ["vapid_private", fresh.privateKey],
          ] as const) {
            await db
              .insert(ajustes)
              .values({ clave, valor: valor as any, updatedAt: new Date() })
              .onConflictDoUpdate({
                target: [ajustes.clave],
                set: { valor: valor as any, updatedAt: new Date() },
              });
          }
        } catch {
          /* sin persistencia sigue funcionando en memoria */
        }
      }
    }
    // Garantizado: alguna rama asignó claves (o lanzó). El `!` es solo para TS.
    return vapidKeys!;
  }

  app.get("/api/push/vapid-key", async () => {
    const keys = await getVapidKeys();
    return { publicKey: keys.publicKey };
  });

  // RBAC por módulo (rwx): una sola tabla de reglas. Admin pasa siempre.
  // Mapea método+ruta -> (modulo, accion). Las rutas no listadas conservan su auth previa.
  const PERM_RULES: Array<{
    method: string;
    re: RegExp;
    modulo: string;
    accion: Accion;
  }> = [
    {
      method: "GET",
      re: /^\/api\/contactos(\/|$)/,
      modulo: "contactos",
      accion: "r",
    },
    {
      method: "POST",
      re: /^\/api\/contactos(\/|$)/,
      modulo: "contactos",
      accion: "w",
    },
    {
      method: "PUT",
      re: /^\/api\/contactos\//,
      modulo: "contactos",
      accion: "w",
    },
    {
      method: "DELETE",
      re: /^\/api\/contactos\//,
      modulo: "contactos",
      accion: "x",
    },
    {
      method: "GET",
      re: /^\/api\/companies(\/|$)/,
      modulo: "empresas",
      accion: "r",
    },
    {
      method: "POST",
      re: /^\/api\/companies(\/|$)/,
      modulo: "empresas",
      accion: "w",
    },
    {
      method: "PUT",
      re: /^\/api\/companies\//,
      modulo: "empresas",
      accion: "w",
    },
    {
      method: "DELETE",
      re: /^\/api\/companies\/[^/]+\/contacts\//,
      modulo: "empresas",
      accion: "w",
    },
    {
      method: "DELETE",
      re: /^\/api\/companies\//,
      modulo: "empresas",
      accion: "x",
    },
    {
      method: "GET",
      re: /^\/api\/oportunidades(\/|$)/,
      modulo: "oportunidades",
      accion: "r",
    },
    {
      method: "POST",
      re: /^\/api\/oportunidades(\/|$)/,
      modulo: "oportunidades",
      accion: "w",
    },
    {
      method: "PUT",
      re: /^\/api\/oportunidades\//,
      modulo: "oportunidades",
      accion: "w",
    },
    {
      method: "DELETE",
      re: /^\/api\/oportunidades\//,
      modulo: "oportunidades",
      accion: "x",
    },
    {
      method: "GET",
      re: /^\/api\/productos(\/|$)/,
      modulo: "productos",
      accion: "r",
    },
    {
      method: "POST",
      re: /^\/api\/productos(\/|$)/,
      modulo: "productos",
      accion: "w",
    },
    {
      method: "PUT",
      re: /^\/api\/productos\//,
      modulo: "productos",
      accion: "w",
    },
    {
      method: "DELETE",
      re: /^\/api\/productos\//,
      modulo: "productos",
      accion: "x",
    },
    {
      method: "GET",
      re: /^\/api\/presupuestos(\/|$)/,
      modulo: "presupuestos",
      accion: "r",
    },
    {
      method: "POST",
      re: /^\/api\/presupuestos(\/|$)/,
      modulo: "presupuestos",
      accion: "w",
    },
    {
      method: "PUT",
      re: /^\/api\/presupuestos\//,
      modulo: "presupuestos",
      accion: "w",
    },
    {
      method: "DELETE",
      re: /^\/api\/presupuestos\//,
      modulo: "presupuestos",
      accion: "x",
    },
    {
      method: "GET",
      re: /^\/api\/tareas(\/|$)/,
      modulo: "tareas",
      accion: "r",
    },
    {
      method: "POST",
      re: /^\/api\/tareas(\/|$)/,
      modulo: "tareas",
      accion: "w",
    },
    { method: "PUT", re: /^\/api\/tareas\//, modulo: "tareas", accion: "w" },
    { method: "DELETE", re: /^\/api\/tareas\//, modulo: "tareas", accion: "x" },
    {
      method: "GET",
      re: /^\/api\/reportes\//,
      modulo: "reportes",
      accion: "r",
    },
    {
      method: "GET",
      re: /^\/api\/email-campaigns(\/|$)/,
      modulo: "campañas",
      accion: "r",
    },
    {
      method: "POST",
      re: /^\/api\/email-campaigns(\/|$)/,
      modulo: "campañas",
      accion: "w",
    },
    {
      method: "PUT",
      re: /^\/api\/email-campaigns\//,
      modulo: "campañas",
      accion: "w",
    },
    {
      method: "DELETE",
      re: /^\/api\/email-campaigns\//,
      modulo: "campañas",
      accion: "x",
    },
    {
      method: "GET",
      re: /^\/api\/email-templates(\/|$)/,
      modulo: "plantillas",
      accion: "r",
    },
    {
      method: "POST",
      re: /^\/api\/email-templates(\/|$)/,
      modulo: "plantillas",
      accion: "w",
    },
    {
      method: "PUT",
      re: /^\/api\/email-templates\//,
      modulo: "plantillas",
      accion: "w",
    },
    {
      method: "DELETE",
      re: /^\/api\/email-templates\//,
      modulo: "plantillas",
      accion: "x",
    },
    {
      method: "GET",
      re: /^\/api\/contact-lists(\/|$)/,
      modulo: "listas",
      accion: "r",
    },
    {
      method: "GET",
      re: /^\/api\/email-subscriptions(\/|$)/,
      modulo: "listas",
      accion: "r",
    },
    {
      method: "POST",
      re: /^\/api\/contact-lists(\/|$)/,
      modulo: "listas",
      accion: "w",
    },
    {
      method: "PUT",
      re: /^\/api\/contact-lists\//,
      modulo: "listas",
      accion: "w",
    },
    {
      method: "DELETE",
      re: /^\/api\/contact-lists\//,
      modulo: "listas",
      accion: "x",
    },
    {
      method: "GET",
      re: /^\/api\/automatizaciones(\/|$)/,
      modulo: "automatizaciones",
      accion: "r",
    },
    {
      method: "POST",
      re: /^\/api\/automatizaciones(\/|$)/,
      modulo: "automatizaciones",
      accion: "w",
    },
    {
      method: "PUT",
      re: /^\/api\/automatizaciones\//,
      modulo: "automatizaciones",
      accion: "w",
    },
    {
      method: "DELETE",
      re: /^\/api\/automatizaciones\//,
      modulo: "automatizaciones",
      accion: "x",
    },
    {
      method: "GET",
      re: /^\/api\/activities(\/|$)/,
      modulo: "actividades",
      accion: "r",
    },
    {
      method: "GET",
      re: /^\/api\/email-tracking(\/|$)/,
      modulo: "campañas",
      accion: "r",
    },
    {
      method: "GET",
      re: /^\/api\/(microsoft|google)\/(emails|profile|subscriptions|status)(\/|$)/,
      modulo: "correos",
      accion: "r",
    },
    {
      method: "POST",
      re: /^\/api\/(microsoft|google)\/send(\/|$)/,
      modulo: "correos",
      accion: "w",
    },
    {
      method: "POST",
      re: /^\/api\/microsoft\/vincular(\/|$)/,
      modulo: "correos",
      accion: "w",
    },
    {
      method: "GET",
      re: /^\/api\/calendario(\/|$)/,
      modulo: "calendario",
      accion: "r",
    },
  ];

  app.addHook("preHandler", async (req, reply) => {
    const path = req.url.split("?")[0];
    // Push público: la clave VAPID no requiere sesión
    if (path.startsWith("/api/push/")) return;
    // Double opt-in por token: lo usa el destinatario sin sesión
    if (
      path.startsWith("/api/email-subscriptions/confirm/") ||
      path.startsWith("/api/email-subscriptions/unsubscribe/")
    ) {
      return;
    }
    const rule = PERM_RULES.find(
      (r) => r.method === req.method && r.re.test(path),
    );
    if (!rule) return;
    await authMiddleware(req as any, reply as any);
    if (reply.sent) return;
    const u = (req as any).user;
    const ok = await tienePermiso(u.id, u.role, rule.modulo, rule.accion);
    if (!ok) {
      return reply
        .code(403)
        .send({ error: "Sin permiso para este módulo", code: "FORBIDDEN" });
    }
    const operationalPath =
      /^\/api\/(email-campaigns|email-templates|contact-lists|email-subscriptions|automatizaciones|email-tracking)(\/|$)/.test(
        path,
      ) || path === "/api/reportes/campanas";
    if (isAuthScopeV2Enabled() && operationalPath) {
      const actor = {
        id: u.id,
        role: u.role,
        tenantId: (req as any).tenantId || "",
      };
      const requestedAction =
        req.method === "DELETE" || (req.body as any)?.action === "delete"
          ? "delete"
          : "read";
      if (!canUseOperationalChannel(actor, requestedAction)) {
        return reply.code(403).send({
          error: "Canal no autorizado para este rol",
          code: "FORBIDDEN",
        });
      }

      const resourceMatch =
        /^\/api\/(email-campaigns|email-templates|contact-lists|automatizaciones)\/([^/]+)/.exec(
          path,
        );
      const resourceConfig: Record<
        string,
        { table: string; kind: OperationalResourceKind }
      > = {
        "email-campaigns": { table: "email_campaigns", kind: "email-campaign" },
        "email-templates": { table: "email_templates", kind: "email-template" },
        "contact-lists": { table: "contact_lists", kind: "contact-list" },
        automatizaciones: { table: "automatizaciones", kind: "automatizacion" },
      };
      if (resourceMatch && !["bulk"].includes(resourceMatch[2])) {
        const config = resourceConfig[resourceMatch[1]];
        const id = resourceMatch[2];
        if (!UUID_RE.test(id))
          return reply.code(404).send({ error: "No encontrado" });
        const result = await pool.query(
          `SELECT id FROM public.${config.table} WHERE id = $1 LIMIT 1`,
          [id],
        );
        const visible = await findOperationalResource(
          result.rows as Array<{ id: string }>,
          config.kind,
          actor,
        );
        if (!visible) return reply.code(404).send({ error: "No encontrado" });
      }

      if (path === "/api/email-campaigns" && req.method === "POST") {
        const templateId = (req.body as any)?.templateId;
        if (typeof templateId !== "string" || !UUID_RE.test(templateId)) {
          return reply.code(404).send({ error: "Plantilla no encontrada" });
        }
        const result = await pool.query(
          "SELECT id FROM public.email_templates WHERE id = $1",
          [templateId],
        );
        if (
          !(await findOperationalResource(
            result.rows as Array<{ id: string }>,
            "email-template",
            actor,
          ))
        ) {
          return reply.code(404).send({ error: "Plantilla no encontrada" });
        }
      }

      if (
        /^\/api\/contact-lists\/[^/]+\/members\/?$/.test(path) &&
        req.method === "POST"
      ) {
        const contactoId = (req.body as any)?.contactoId;
        if (typeof contactoId !== "string" || !UUID_RE.test(contactoId)) {
          return reply.code(404).send({ error: "Contacto no encontrado" });
        }
        const scope = await resolveVisibilityScope(pool, actor);
        const [contact] = await db
          .select({ id: contactos.id })
          .from(contactos)
          .where(
            and(
              eq(contactos.id, contactoId),
              buildTenantVisibilityCondition(contactos.tenantId, actor),
              buildOwnerVisibilityCondition(contactos.propietarioId, scope),
            ),
          )
          .limit(1);
        if (!contact)
          return reply.code(404).send({ error: "Contacto no encontrado" });
      }

      if (path === "/api/email-campaigns/bulk" && req.method === "POST") {
        const ids = Array.isArray((req.body as any)?.ids)
          ? (req.body as any).ids
          : [];
        const rows = ids.length
          ? await db
              .select({ id: emailCampaigns.id })
              .from(emailCampaigns)
              .where(inArray(emailCampaigns.id, ids))
          : [];
        const visible = await filterOperationalResources(
          rows,
          "email-campaign",
          actor,
        );
        if (visible.length !== new Set(ids).size) {
          return reply.code(403).send({
            error: "Bulk contiene recursos fuera de alcance",
            code: "FORBIDDEN",
          });
        }
      }
    }
  });

  app.post(
    "/api/auth/login",
    {
      // Anti fuerza bruta (además del límite estricto en nginx)
      config: { rateLimit: { max: 15, timeWindow: "1 minute" } },
      schema: {
        body: {
          type: "object",
          required: ["email", "password"],
          properties: {
            email: { type: "string", format: "email" },
            password: { type: "string", minLength: 1 },
          },
        },
      },
    },
    async (req, res) => {
      const { email, password } = req.body as {
        email: string;
        password: string;
        remember?: boolean;
      };

      const [user] = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);
      if (!user || !(await verifyPassword(password, user.passwordHash))) {
        return res.code(401).send({
          error: "Credenciales inválidas",
          code: "INVALID_CREDENTIALS",
        });
      }
      if (!user.activo) {
        return res
          .code(403)
          .send({ error: "Usuario inactivo", code: "USER_INACTIVE" });
      }

      const remember = (req.body as { remember?: boolean }).remember === true;
      const ttl = sessionTtlSeconds(remember);
      const token = generateToken(
        {
          id: user.id,
          email: user.email,
          role: user.role,
          name: user.name,
          v: (user as any).tokenVersion ?? 0,
        },
        ttl,
      );

      setAuthCookie(res, token, ttl);

      const { passwordHash, ...userSafe } = user;
      const permisosMap = await getPermisosMap(user.id, user.role);
      return { user: { ...userSafe, permisos: permisosMap } };
    },
  );

  app.post("/api/auth/logout", async (req, res) => {
    clearAuthCookie(res);
    return { ok: true };
  });

  app.get("/api/auth/me", { preHandler: authMiddleware }, async (req) => {
    const permisosMap = await getPermisosMap(req.user!.id, req.user!.role);
    return { user: { ...req.user, permisos: permisosMap } };
  });

  // Public tracking endpoints (no auth required)
  // trackingId: "campaignId" | "campaignId.contactoId"
  // Deben responder SIEMPRE 200/302 aunque el trackingId sea basura:
  // bots y reenvíos golpean estas URLs constantemente.
  const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const esUUID = (v: string | null): v is string => !!v && UUID_RE.test(v);
  async function registrarTracking(
    campaignId: string | null,
    contactoId: string | null,
    tipo: string,
    metadata: Record<string, any>,
  ) {
    if (!esUUID(campaignId)) return;
    try {
      await db.insert(emailTracking).values({
        campaignId,
        contactoId: esUUID(contactoId) ? contactoId : null,
        tipo,
        metadata,
      });
    } catch (err) {
      // FK a campaña inexistente u otro fallo: no romper el píxel/redirect
      console.warn(
        `Tracking ${tipo} descartado (${campaignId}):`,
        (err as Error)?.message || err,
      );
    }
  }
  app.get("/api/track/open/:trackingId", async (req, res) => {
    const parsed = parseTrackingId((req as any).params.trackingId);
    await registrarTracking(parsed.campaignId, parsed.contactoId, "open", {
      userAgent: req.headers["user-agent"],
      ip: req.ip,
    });
    res.header("Content-Type", "image/gif");
    return Buffer.from(
      "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
      "base64",
    );
  });

  app.get(
    "/api/track/click/:trackingId",
    async (req: FastifyRequest<{ Querystring: { url?: string } }>, res) => {
      const { url } = req.query;
      const parsed = parseTrackingId((req as any).params.trackingId);
      await registrarTracking(parsed.campaignId, parsed.contactoId, "click", {
        url,
        userAgent: req.headers["user-agent"],
        ip: req.ip,
      });
      // Validar URL para prevenir open redirect: solo URLs del mismo dominio o https/http
      let safeUrl = "/";
      if (url) {
        try {
          const u = new URL(url);
          if (["http:", "https:"].includes(u.protocol)) {
            // Opcional: restringir a dominios permitidos (configurar via env TRACK_ALLOWED_DOMAINS)
            const allowed =
              process.env.TRACK_ALLOWED_DOMAINS?.split(",").map((d) =>
                d.trim().toLowerCase(),
              ) || [];
            if (
              allowed.length === 0 ||
              allowed.some((d) => u.hostname.endsWith(d))
            ) {
              safeUrl = url;
            }
          }
        } catch {
          safeUrl = "/";
        }
      }
      return res.redirect(safeUrl);
    },
  );

  app.get("/api/track/unsubscribe/:trackingId", async (req, res) => {
    const parsed = parseTrackingId((req as any).params.trackingId);
    await registrarTracking(
      parsed.campaignId,
      parsed.contactoId,
      "unsubscribe",
      {
        userAgent: req.headers["user-agent"],
        ip: req.ip,
      },
    );
    // Actualizar suscripción real si existe (buscar por contactoId)
    if (esUUID(parsed.contactoId)) {
      try {
        await db
          .update(emailSubscriptions)
          .set({ estado: "cancelado", canceladoEn: new Date() })
          .where(eq(emailSubscriptions.contactoId, parsed.contactoId));
      } catch (err) {
        console.warn(
          "Unsubscribe cancel error:",
          (err as Error)?.message || err,
        );
      }
    }
    return { ok: true, message: "Te has dado de baja correctamente" };
  });

  // Public email subscription endpoints (no auth required)
  app.get(
    "/api/email-subscriptions/confirm/:token",
    async (req: FastifyRequest<{ Params: EmailSubscriptionParams }>, res) => {
      const [sub] = await db
        .select()
        .from(emailSubscriptions)
        .where(eq(emailSubscriptions.token, req.params.token))
        .limit(1);
      if (!sub) return res.code(404).send({ error: "Token inválido" });
      if (sub.estado === "confirmado")
        return res.code(400).send({ error: "Ya confirmado" });
      if (sub.estado === "cancelado")
        return res.code(400).send({ error: "Suscripción cancelada" });
      await db
        .update(emailSubscriptions)
        .set({ estado: "confirmado", confirmadoEn: new Date() })
        .where(eq(emailSubscriptions.id, sub.id));
      return { ok: true, message: "Suscripción confirmada correctamente" };
    },
  );

  app.get(
    "/api/email-subscriptions/unsubscribe/:token",
    async (req: FastifyRequest<{ Params: EmailSubscriptionParams }>, res) => {
      const [sub] = await db
        .select()
        .from(emailSubscriptions)
        .where(eq(emailSubscriptions.token, req.params.token))
        .limit(1);
      if (!sub) return res.code(404).send({ error: "Token inválido" });
      await db
        .update(emailSubscriptions)
        .set({ estado: "cancelado", canceladoEn: new Date() })
        .where(eq(emailSubscriptions.id, sub.id));
      return { ok: true, message: "Te has dado de baja correctamente" };
    },
  );

  // Webhook receptor de Microsoft Graph (público: lo llama Microsoft, no el usuario).
  // Handshake: Graph envía ?validationToken y espera el token en texto plano.
  // Notificaciones: JSON { value: [...] } -> se encolan en Redis y se responde 202 de inmediato.
  app.get(
    "/api/graph/notify",
    async (
      req: FastifyRequest<{ Querystring: { validationToken?: string } }>,
      res,
    ) => {
      if (req.query.validationToken) {
        res.header("Content-Type", "text/plain");
        return res.send(req.query.validationToken);
      }
      return res.code(400).send({ error: "Sin validationToken" });
    },
  );

  app.post(
    "/api/graph/notify",
    async (
      req: FastifyRequest<{ Querystring: { validationToken?: string } }>,
      res,
    ) => {
      if (req.query.validationToken) {
        res.header("Content-Type", "text/plain");
        return res.send(req.query.validationToken);
      }
      const body = req.body as {
        value?: Array<{
          subscriptionId?: string;
          changeType?: string;
          resource?: string;
          clientState?: string;
          resourceData?: { id?: string };
        }>;
      };
      // Tope de lote: evita amplificación DoS (1 lookup BD + 1 xadd por aviso).
      for (const n of (body?.value || []).slice(0, 20)) {
        if (!n.subscriptionId) continue;
        const [sub] = await db
          .select()
          .from(microsoftGraphSubscriptions)
          .where(
            eq(microsoftGraphSubscriptions.subscriptionId, n.subscriptionId),
          )
          .limit(1);
        if (!sub) continue; // suscripción desconocida: ack silencioso
        // Estricto: sin clientState en ambos lados o con mismatch se ignora.
        // (Antes se omitía el check si faltaba en cualquier lado.)
        if (
          !sub.clientState ||
          !n.clientState ||
          sub.clientState !== n.clientState
        ) {
          console.warn(
            `Graph notify clientState inválido para ${n.subscriptionId}`,
          );
          continue;
        }
        await redis.xadd(
          "graph:notifications",
          "MAXLEN",
          "~",
          10000,
          "*",
          "subscriptionId",
          n.subscriptionId,
          "changeType",
          n.changeType || "",
          "resource",
          n.resource || "",
          "resourceDataId",
          n.resourceData?.id || "",
          "clientState",
          n.clientState || "",
        );
      }
      return res.code(202).send({ ok: true });
    },
  );

  // Login SSO (sin sesión previa): el state lleva un nonce guardado 10 min en Redis.
  // Solo entran usuarios ya creados por el admin y activos (match por email).
  // Usa callbacks propios de login derivados de FRONTEND_URL (NO el redirectUri
  // de conexión): el redirect_uri debe coincidir con el registrado en el IdP
  // tanto al autorizar como al intercambiar el código.
  const FE_BASE = process.env.FRONTEND_URL || "http://localhost:8081";
  const loginRedirectUri = (proveedor: string) =>
    `${FE_BASE}/api/auth/${proveedor}/login/callback`;
  const LOGIN_SCOPES_GOOGLE = ["openid", "email", "profile"];
  const LOGIN_SCOPES_MS = [
    "openid",
    "profile",
    "email",
    "offline_access",
    "User.Read",
  ];
  // Estado público (sin secretos): el login deshabilita botones no configurados.
  // Incluye los callbacks exactos que el IdP debe tener registrados
  // (construidos con FRONTEND_URL, igual que loginRedirectUri).
  app.get("/api/auth/sso/status", async () => {
    const FE = process.env.FRONTEND_URL || "http://localhost:8081";
    const [g] = await db
      .select({ id: googleConfig.id })
      .from(googleConfig)
      .where(eq(googleConfig.activo, true))
      .limit(1);
    const [m] = await db
      .select({ id: microsoftConfig.id })
      .from(microsoftConfig)
      .where(eq(microsoftConfig.activo, true))
      .limit(1);
    return {
      google: !!g,
      microsoft: !!m,
      callbacks: {
        googleConnect: `${FE}/api/auth/google/callback`,
        googleLogin: `${FE}/api/auth/google/login/callback`,
        msConnect: `${FE}/api/auth/microsoft/callback`,
        msLogin: `${FE}/api/auth/microsoft/login/callback`,
      },
    };
  });
  app.get("/api/auth/:proveedor/login", async (req, res) => {
    const proveedor = (req.params as any).proveedor as string;
    if (proveedor !== "google" && proveedor !== "microsoft") {
      return res.code(404).send({ error: "Proveedor no soportado" });
    }
    const { randomUUID: uuid } = await import("crypto");
    const nonce = uuid();
    try {
      await redis.set(`sso:login:${nonce}`, proveedor, "EX", 600);
    } catch {
      return res.code(500).send({ error: "No se pudo iniciar el login" });
    }
    const state = Buffer.from(
      JSON.stringify({ purpose: "login", nonce }),
    ).toString("base64url");
    const url =
      proveedor === "google"
        ? await getGoogleAuthUrl(
            state,
            loginRedirectUri("google"),
            LOGIN_SCOPES_GOOGLE,
          )
        : await getAuthUrl(state, {
            redirectUri: loginRedirectUri("microsoft"),
            scopes: LOGIN_SCOPES_MS,
          });
    const FE = process.env.FRONTEND_URL || "http://localhost:8081";
    if (!url) return res.redirect(`${FE}/login?error=sso_no_configurado`);
    res.redirect(url);
  });

  app.get(
    "/api/auth/:proveedor/login/callback",
    async (
      req: FastifyRequest<{
        Querystring: { code?: string; state?: string; error?: string };
      }>,
      res,
    ) => {
      const FE = process.env.FRONTEND_URL || "http://localhost:8081";
      const proveedor = (req.params as any).proveedor as string;
      const { code, state, error } = req.query;
      const fail = (code: string) => res.redirect(`${FE}/login?error=${code}`);
      if (proveedor !== "google" && proveedor !== "microsoft")
        return res.code(404).send({ error: "Proveedor no soportado" });
      if (error) return fail("sso_cancelado");
      if (!code || !state) return fail("sso_invalido");
      let parsed: any = null;
      try {
        parsed = JSON.parse(Buffer.from(state, "base64url").toString());
      } catch {
        return fail("sso_invalido");
      }
      if (parsed?.purpose !== "login" || !parsed?.nonce)
        return fail("sso_invalido");
      let saved: string | null = null;
      try {
        saved = await redis.get(`sso:login:${parsed.nonce}`);
        if (saved) await redis.del(`sso:login:${parsed.nonce}`);
      } catch {
        /* sin Redis no hay login SSO */
      }
      if (saved !== proveedor) return fail("sso_expirado");
      try {
        let email = "";
        if (proveedor === "google") {
          const cfg = await getGoogleConfig();
          if (!cfg) return fail("sso_no_configurado");
          const tokens = await exchangeGoogleCode(
            cfg,
            code,
            loginRedirectUri("google"),
          );
          // token temporal solo para identificar al usuario (no se guarda)
          const me: any = await (async () => {
            const r = await fetch(
              "https://www.googleapis.com/oauth2/v2/userinfo",
              {
                headers: { Authorization: `Bearer ${tokens.accessToken}` },
              },
            );
            if (!r.ok) throw new Error("userinfo");
            return r.json();
          })();
          email = me.email || "";
        } else {
          const cfg = await getGlobalConfig();
          if (!cfg) return fail("sso_no_configurado");
          const tokens = await exchangeCodeForTokens(
            cfg,
            code,
            loginRedirectUri("microsoft"),
            LOGIN_SCOPES_MS,
          );
          const me: any = await (async () => {
            const r = await fetch(
              "https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName",
              {
                headers: { Authorization: `Bearer ${tokens.accessToken}` },
              },
            );
            if (!r.ok) throw new Error("graph me");
            return r.json();
          })();
          email = me.mail || me.userPrincipalName || "";
        }
        if (!email) return fail("sso_sin_email");
        const [user] = await db
          .select()
          .from(users)
          .where(sql`lower(${users.email}) = lower(${email})`)
          .limit(1);
        if (!user) return fail("sso_sin_cuenta");
        if (!user.activo) return fail("sso_inactivo");
        const token = generateToken({
          id: user.id,
          email: user.email,
          role: user.role,
          name: user.name,
          v: (user as any).tokenVersion ?? 0,
        });
        setAuthCookie(res, token);
        return res.redirect(`${FE}/`);
      } catch (err) {
        console.error("SSO login error:", err);
        return fail("sso_error");
      }
    },
  );

  // Microsoft Graph OAuth endpoints
  app.get(
    "/api/auth/microsoft/connect",
    { preHandler: authMiddleware },
    async (req, res) => {
      const state = buildAuthState(req.user!.id);
      const authUrl = await getAuthUrl(state);
      if (!authUrl) {
        return res.code(400).send({ error: "Microsoft Graph no configurado" });
      }
      res.redirect(authUrl);
    },
  );

  app.get(
    "/api/auth/microsoft/callback",
    async (
      req: FastifyRequest<{
        Querystring: { code?: string; state?: string; error?: string };
      }>,
      res,
    ) => {
      const { code, error, state } = req.query;
      const FE = process.env.FRONTEND_URL || "http://localhost:8081";
      // Redirect URI compartido: si el state es de login SSO, va al callback de login
      if (state) {
        try {
          const parsedState = JSON.parse(
            Buffer.from(state, "base64url").toString(),
          );
          if (parsedState?.purpose === "login") {
            const qs = new URLSearchParams({
              ...(code ? { code } : {}),
              ...(state ? { state } : {}),
              ...(error ? { error } : {}),
            });
            return res.redirect(`/api/auth/microsoft/login/callback?${qs}`);
          }
        } catch {
          /* no es JSON → seguir como connect */
        }
      }
      if (error) {
        return res.redirect(`${FE}/settings?microsoft_error=${error}`);
      }
      if (!code) {
        return res
          .code(400)
          .send({ error: "Código de autorización requerido" });
      }
      if (!state) {
        return res.code(400).send({ error: "Estado requerido" });
      }

      const parsedState = parseAuthState(state);
      if (!parsedState?.userId) {
        return res.code(400).send({ error: "Estado inválido" });
      }

      try {
        const config = await getGlobalConfig();
        if (!config) {
          return res.redirect(
            `${FE}/settings?microsoft_error=config_not_found`,
          );
        }
        const tokens = await exchangeCodeForTokens(config, code);
        await storeUserTokens(parsedState.userId, tokens);
        return res.redirect(`${FE}/settings?microsoft_connected=true`);
      } catch (err) {
        console.error("Microsoft OAuth error:", err);
        return res.redirect(
          `${FE}/settings?microsoft_error=token_exchange_failed`,
        );
      }
    },
  );

  //
  // Google OAuth connect callback (público: registrado en root como Microsoft para que funcione sin sesión)
  app.get(
    "/api/auth/google/callback",
    async (
      req: FastifyRequest<{
        Querystring: { code?: string; state?: string; error?: string };
      }>,
      res,
    ) => {
      const { code, error, state } = req.query;
      const FE = process.env.FRONTEND_URL || "http://localhost:8081";
      // Redirect URI compartido: si el state es de login SSO, va al callback de login
      if (state) {
        try {
          const parsedSso = JSON.parse(
            Buffer.from(state, "base64url").toString(),
          );
          if (parsedSso?.purpose === "login") {
            const qs = new URLSearchParams({
              ...(code ? { code } : {}),
              ...(state ? { state } : {}),
              ...(error ? { error } : {}),
            });
            return res.redirect("/api/auth/google/login/callback?" + qs);
          }
        } catch {
          /* no es JSON → seguir como connect */
        }
      }
      if (error) return res.redirect("/settings?google_error=");
      if (!code || !state)
        return res.code(400).send({ error: "code y state requeridos" });
      const parsed = parseGoogleState(state);
      if (!parsed?.userId)
        return res.code(400).send({ error: "Estado inválido" });
      try {
        const cfg = await getGoogleConfig();
        if (!cfg)
          return res.redirect("/settings?google_error=config_not_found");
        const tokens = await exchangeGoogleCode(cfg, code);
        await storeGoogleTokens(parsed.userId, tokens);
        return res.redirect("/settings?google_connected=true");
      } catch (err) {
        console.error("Google OAuth error:", err);
        return res.redirect("/settings?google_error=token_exchange_failed");
      }
    },
  );

  // Microsoft Graph endpoints (auth required)
  app.register(async (app) => {
    app.addHook("preHandler", authMiddleware);

    app.get("/api/microsoft/profile", async (req) => {
      const profile = await getUserProfile(req.user!.id);
      if (!profile) return { error: "No conectado a Microsoft" };
      return profile;
    });

    app.post(
      "/api/microsoft/send",
      async (
        req: FastifyRequest<{
          Body: {
            to: string[];
            subject: string;
            htmlBody: string;
            textBody?: string;
            contactoId?: string;
            oportunidadId?: string;
          };
        }>,
        res,
      ) => {
        try {
          const { contactoId, oportunidadId, ...email } = req.body;
          await sendEmailViaGraph(req.user!.id, email);
          if (contactoId) {
            await logActivity(
              "email_sent",
              `Email Outlook: ${email.subject}`,
              "contacto",
              contactoId,
              req.user!.id,
              { via: "microsoft-graph", to: email.to },
            );
          }
          if (oportunidadId) {
            await logActivity(
              "email_sent",
              `Email Outlook: ${email.subject}`,
              "oportunidad",
              oportunidadId,
              req.user!.id,
              { via: "microsoft-graph", to: email.to },
            );
          }
          emitEvent("email.enviado", {
            subject: email.subject,
            to: email.to,
            contactoId,
            oportunidadId,
          }).catch(() => {});
          return { ok: true };
        } catch (err) {
          console.error("Microsoft send error:", err);
          return res.code(500).send({ error: "Error enviando email" });
        }
      },
    );

    // Vincular un correo de Outlook (enviado o recibido) a un contacto u oportunidad
    app.post("/api/microsoft/vincular", async (req, res) => {
      const { messageId, asunto, from, contactoId, oportunidadId } =
        req.body as {
          messageId?: string;
          asunto?: string;
          from?: string;
          contactoId?: string;
          oportunidadId?: string;
        };
      if (!contactoId && !oportunidadId) {
        return res
          .code(400)
          .send({ error: "contactoId u oportunidadId requerido" });
      }
      const titulo = `Correo Outlook vinculado: ${asunto || messageId || "sin asunto"}`;
      const metadata = { via: "microsoft-graph", messageId, asunto, from };
      if (contactoId) {
        await logActivity(
          "email_vinculado",
          titulo,
          "contacto",
          contactoId,
          req.user!.id,
          metadata,
        );
      }
      if (oportunidadId) {
        await logActivity(
          "email_vinculado",
          titulo,
          "oportunidad",
          oportunidadId,
          req.user!.id,
          metadata,
        );
      }
      return { ok: true };
    });

    app.get(
      "/api/microsoft/emails",
      async (
        req: FastifyRequest<{
          Querystring: {
            folder?: string;
            top?: string;
            skip?: string;
            filter?: string;
          };
        }>,
        res,
      ) => {
        try {
          const {
            folder = "inbox",
            top = "50",
            skip = "0",
            filter,
          } = req.query;
          const emails = await getUserEmails(req.user!.id, {
            folder,
            top: parseInt(top),
            skip: parseInt(skip),
            filter,
          });
          return { data: emails };
        } catch (err) {
          console.error("Microsoft get emails error:", err);
          return res.code(500).send({ error: "Error obteniendo emails" });
        }
      },
    );

    app.post(
      "/api/microsoft/subscriptions",
      async (
        req: FastifyRequest<{
          Body: {
            resource: string;
            changeType: string;
            notificationUrl?: string;
            clientState?: string;
          };
        }>,
        res,
      ) => {
        try {
          const { resource, changeType, clientState } = req.body;
          const notificationUrl =
            req.body.notificationUrl ||
            `${env.GRAPH_PUBLIC_URL}/api/graph/notify`;
          const subId = await createUserSubscription(
            req.user!.id,
            resource,
            changeType,
            notificationUrl,
            clientState,
          );
          if (!subId)
            return res.code(500).send({ error: "Error creando suscripción" });
          return { subscriptionId: subId };
        } catch (err) {
          console.error("Microsoft subscription error:", err);
          return res.code(500).send({ error: "Error creando suscripción" });
        }
      },
    );

    app.post(
      "/api/microsoft/subscriptions/:id/renew",
      async (req: FastifyRequest<{ Params: { id: string } }>, res) => {
        const ok = await renewUserSubscription(req.params.id);
        if (!ok)
          return res.code(500).send({ error: "Error renovando suscripción" });
        return { ok: true };
      },
    );

    app.delete(
      "/api/microsoft/subscriptions/:id",
      async (req: FastifyRequest<{ Params: { id: string } }>, res) => {
        const ok = await deleteUserSubscription(req.params.id);
        if (!ok)
          return res.code(500).send({ error: "Error eliminando suscripción" });
        return { ok: true };
      },
    );

    app.get("/api/microsoft/subscriptions", async (req, res) => {
      const subs = await db
        .select()
        .from(microsoftGraphSubscriptions)
        .where(eq(microsoftGraphSubscriptions.userId, req.user!.id));
      return subs;
    });

    app.get("/api/microsoft/status", async (req, res) => {
      const [token] = await db
        .select()
        .from(microsoftGraphTokens)
        .where(eq(microsoftGraphTokens.userId, req.user!.id))
        .limit(1);
      if (!token) return { connected: false };
      return {
        connected: true,
        expiresAt: token.expiresAt,
        scopes: token.scopes,
      };
    });

    app.delete("/api/microsoft/disconnect", async (req, res) => {
      await db
        .delete(microsoftGraphTokens)
        .where(eq(microsoftGraphTokens.userId, req.user!.id));
      await db
        .delete(microsoftGraphSubscriptions)
        .where(eq(microsoftGraphSubscriptions.userId, req.user!.id));
      return { ok: true };
    });

    // Stream de eventos en tiempo real (Server-Sent Events).
    // El worker publica en Redis `user:{id}:events` y aquí se reemite al navegador.
    app.get("/api/stream", async (req, reply) => {
      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      raw.write(": connected\n\n");

      const channel = `user:${req.user!.id}:events`;
      const sub = redis.duplicate();
      sub.on("error", () => {});
      sub.on("message", (_ch: string, msg: string) => {
        try {
          raw.write(`data: ${msg}\n\n`);
        } catch {
          /* cliente desconectado */
        }
      });
      try {
        await sub.connect();
        await sub.subscribe(channel);
      } catch {
        /* sigue con heartbeat */
      }

      const hb = setInterval(() => {
        try {
          raw.write(": hb\n\n");
        } catch {
          /* noop */
        }
      }, 25000);

      req.raw.on("close", () => {
        clearInterval(hb);
        sub.unsubscribe(channel).catch(() => {});
        sub.disconnect();
      });
    });

    // Global Microsoft config (single-tenant: una credencial Azure por despliegue)
    app.get(
      "/api/microsoft/config",
      { preHandler: requireRole("admin") },
      async () => {
        const [config] = await db
          .select()
          .from(microsoftConfig)
          .where(eq(microsoftConfig.activo, true))
          .limit(1);
        if (!config) return { configured: false };
        const { clientSecret, ...safe } = config;
        return {
          configured: true,
          config: { ...safe, clientSecretConfigured: !!clientSecret },
        };
      },
    );

    app.put(
      "/api/microsoft/config",
      { preHandler: requireRole("admin") },
      async (req, res) => {
        const body = req.body as {
          clientId: string;
          clientSecret?: string;
          tenantId?: string;
          redirectUri: string;
          scopes?: string[];
          activo?: boolean;
        };
        if (!body.clientId || !body.redirectUri) {
          return res
            .code(400)
            .send({ error: "clientId y redirectUri son requeridos" });
        }
        const [existing] = await db.select().from(microsoftConfig).limit(1);
        if (!existing) {
          if (!body.clientSecret) {
            return res.code(400).send({
              error: "clientSecret es requerido en la configuración inicial",
            });
          }
          const [created] = await db
            .insert(microsoftConfig)
            .values({
              clientId: body.clientId,
              clientSecret: encrypt(body.clientSecret),
              tenantId: body.tenantId || "common",
              redirectUri: body.redirectUri,
              scopes: body.scopes || [],
              activo: body.activo ?? true,
            })
            .returning();
          const { clientSecret, ...safe } = created;
          return res.code(201).send({ ...safe, clientSecretConfigured: true });
        }
        const [updated] = await db
          .update(microsoftConfig)
          .set({
            clientId: body.clientId,
            ...(body.clientSecret
              ? { clientSecret: encrypt(body.clientSecret) }
              : {}),
            tenantId: body.tenantId || existing.tenantId,
            redirectUri: body.redirectUri,
            scopes: body.scopes ?? existing.scopes,
            activo: body.activo ?? existing.activo,
            updatedAt: new Date(),
          })
          .where(eq(microsoftConfig.id, existing.id))
          .returning();
        const { clientSecret, ...safe } = updated;
        return { ...safe, clientSecretConfigured: true };
      },
    );

    // Google OAuth (connect requiere auth; callback público está en root)
    app.get(
      "/api/auth/google/connect",
      { preHandler: authMiddleware },
      async (req, res) => {
        const state = buildGoogleState(req.user!.id);
        const authUrl = await getGoogleAuthUrl(state);
        if (!authUrl)
          return res.code(400).send({ error: "Google no configurado" });
        res.redirect(authUrl);
      },
    );

    app.get("/api/google/status", async (req) => {
      const [t] = await db
        .select()
        .from(googleTokens)
        .where(eq(googleTokens.userId, req.user!.id))
        .limit(1);
      if (!t) return { connected: false };
      return { connected: true, expiresAt: t.expiresAt, scopes: t.scopes };
    });

    app.get("/api/google/profile", async (req) => {
      const p = await getGoogleProfile(req.user!.id);
      if (!p) return { error: "No conectado a Google" };
      return p;
    });

    app.post(
      "/api/google/send",
      async (
        req: FastifyRequest<{
          Body: {
            to: string[];
            subject: string;
            htmlBody: string;
            textBody?: string;
            contactoId?: string;
            oportunidadId?: string;
          };
        }>,
        res,
      ) => {
        try {
          const { contactoId, oportunidadId, ...email } = req.body;
          await sendGmail(req.user!.id, email);
          if (contactoId)
            await logActivity(
              "email_sent",
              `Email Gmail: ${email.subject}`,
              "contacto",
              contactoId,
              req.user!.id,
              { via: "google", to: email.to },
            );
          if (oportunidadId)
            await logActivity(
              "email_sent",
              `Email Gmail: ${email.subject}`,
              "oportunidad",
              oportunidadId,
              req.user!.id,
              { via: "google", to: email.to },
            );
          emitEvent("email.enviado", {
            subject: email.subject,
            to: email.to,
            contactoId,
            oportunidadId,
            via: "google",
          }).catch(() => {});
          return { ok: true };
        } catch (err) {
          console.error("Gmail send error:", err);
          return res.code(500).send({ error: "Error enviando email" });
        }
      },
    );

    app.get(
      "/api/google/emails",
      async (
        req: FastifyRequest<{ Querystring: { q?: string; max?: string } }>,
        res,
      ) => {
        try {
          const emails = await getGmailMessages(req.user!.id, {
            q: req.query.q,
            max: parseInt(req.query.max || "25"),
          });
          return { data: emails };
        } catch (err) {
          console.error("Gmail list error:", err);
          return res.code(500).send({ error: "Error obteniendo emails" });
        }
      },
    );

    app.delete("/api/google/disconnect", async (req, res) => {
      await db
        .delete(googleTokens)
        .where(eq(googleTokens.userId, req.user!.id));
      return { ok: true };
    });

    app.get(
      "/api/google/config",
      { preHandler: requireRole("admin") },
      async () => {
        const [c] = await db
          .select()
          .from(googleConfig)
          .where(eq(googleConfig.activo, true))
          .limit(1);
        if (!c) return { configured: false };
        const { clientSecret, ...safe } = c;
        return {
          configured: true,
          config: { ...safe, clientSecretConfigured: !!clientSecret },
        };
      },
    );

    app.put(
      "/api/google/config",
      { preHandler: requireRole("admin") },
      async (req, res) => {
        const body = req.body as {
          clientId?: string;
          clientSecret?: string;
          redirectUri?: string;
          scopes?: string[];
        };
        if (!body.clientId || !body.redirectUri)
          return res
            .code(400)
            .send({ error: "clientId y redirectUri requeridos" });
        const [existing] = await db.select().from(googleConfig).limit(1);
        if (!existing) {
          if (!body.clientSecret)
            return res.code(400).send({
              error: "clientSecret requerido en configuración inicial",
            });
          const [created] = await db
            .insert(googleConfig)
            .values({
              clientId: body.clientId,
              clientSecret: encrypt(body.clientSecret),
              redirectUri: body.redirectUri,
              scopes: body.scopes?.length ? body.scopes : [...GOOGLE_SCOPES],
            })
            .returning();
          const { clientSecret, ...safe } = created;
          return res.code(201).send({ ...safe, clientSecretConfigured: true });
        }
        const [updated] = await db
          .update(googleConfig)
          .set({
            clientId: body.clientId,
            ...(body.clientSecret
              ? { clientSecret: encrypt(body.clientSecret) }
              : {}),
            redirectUri: body.redirectUri,
            scopes: body.scopes?.length ? body.scopes : existing.scopes,
            updatedAt: new Date(),
          })
          .where(eq(googleConfig.id, existing.id))
          .returning();
        const { clientSecret, ...safe } = updated;
        return { ...safe, clientSecretConfigured: true };
      },
    );

    // Calendario unificado: Outlook (Graph) + Google
    app.get(
      "/api/calendario",
      async (
        req: FastifyRequest<{ Querystring: { start?: string; end?: string } }>,
      ) => {
        const { start, end } = req.query;
        const [outlook, google] = await Promise.all([
          getUserCalendar(req.user!.id, { start, end }).catch((e: any) => ({
            error: e?.message || "outlook no disponible",
          })),
          getGoogleCalendar(req.user!.id, {
            timeMin: start,
            timeMax: end,
          }).catch((e: any) => ({
            error: e?.message || "google no disponible",
          })),
        ]);
        const list = [
          ...((outlook as any[]).map ? (outlook as any[]) : []),
          ...((google as any[]).map ? (google as any[]) : []),
        ].sort(
          (a, b) => new Date(a.start).getTime() - new Date(b.start).getTime(),
        );
        return {
          data: list,
          fuentes: {
            outlook: (outlook as any).error
              ? { connected: false, error: (outlook as any).error }
              : { connected: true },
            google: (google as any).error
              ? { connected: false, error: (google as any).error }
              : { connected: true },
          },
        };
      },
    );

    // Tokens de API pública (cada usuario gestiona los suyos; el token se muestra una sola vez)
    app.get("/api/api-tokens", async (req) => {
      return db
        .select({
          id: apiTokens.id,
          nombre: apiTokens.nombre,
          prefijo: apiTokens.prefijo,
          ultimoUsoEn: apiTokens.ultimoUsoEn,
          expiraEn: apiTokens.expiraEn,
          activo: apiTokens.activo,
          createdAt: apiTokens.createdAt,
        })
        .from(apiTokens)
        .where(eq(apiTokens.userId, req.user!.id))
        .orderBy(desc(apiTokens.createdAt));
    });

    app.post("/api/api-tokens", async (req, res) => {
      const { nombre, expiraEn } = req.body as {
        nombre?: string;
        expiraEn?: string;
      };
      if (!nombre) return res.code(400).send({ error: "nombre requerido" });
      const { token, record } = await createApiToken(
        req.user!.id,
        nombre,
        expiraEn ? new Date(expiraEn) : undefined,
      );
      return res
        .code(201)
        .send({ id: record.id, token, prefijo: record.prefijo });
    });

    app.delete(
      "/api/api-tokens/:id",
      async (req: FastifyRequest<{ Params: { id: string } }>, res) => {
        const conditions =
          req.user!.role === "admin"
            ? eq(apiTokens.id, req.params.id)
            : and(
                eq(apiTokens.id, req.params.id),
                eq(apiTokens.userId, req.user!.id),
              );
        await db.delete(apiTokens).where(conditions);
        return { ok: true };
      },
    );

    // Rotación: revoca el token actual y emite uno nuevo (se muestra una sola vez)
    app.post(
      "/api/api-tokens/:id/rotar",
      async (req: FastifyRequest<{ Params: { id: string } }>, res) => {
        const conditions =
          req.user!.role === "admin"
            ? eq(apiTokens.id, req.params.id)
            : and(
                eq(apiTokens.id, req.params.id),
                eq(apiTokens.userId, req.user!.id),
              );
        const [old] = await db
          .select()
          .from(apiTokens)
          .where(conditions)
          .limit(1);
        if (!old) return res.code(404).send({ error: "No encontrado" });
        const { token, record } = await createApiToken(
          old.userId,
          old.nombre,
          old.expiraEn || undefined,
        );
        await db.delete(apiTokens).where(eq(apiTokens.id, old.id));
        return res
          .code(201)
          .send({ id: record.id, token, prefijo: record.prefijo });
      },
    );

    // Webhooks salientes (global por despliegue: solo admin)
    app.get("/api/webhooks", { preHandler: requireRole("admin") }, async () => {
      const endpoints = await db
        .select()
        .from(webhookEndpoints)
        .orderBy(desc(webhookEndpoints.createdAt));
      return {
        eventos: WEBHOOK_EVENTS,
        endpoints: endpoints.map(({ secret, ...e }) => e),
      };
    });

    app.post(
      "/api/webhooks",
      { preHandler: requireRole("admin") },
      async (req, res) => {
        const { nombre, url, secret, eventos } = req.body as {
          nombre?: string;
          url?: string;
          secret?: string;
          eventos?: string[];
        };
        if (!nombre || !url || !secret)
          return res
            .code(400)
            .send({ error: "nombre, url y secret requeridos" });
        try {
          new URL(url);
        } catch {
          return res.code(400).send({ error: "url inválida" });
        }
        const validos = (eventos || []).filter(
          (e) => (WEBHOOK_EVENTS as readonly string[]).includes(e) || e === "*",
        );
        if (validos.length === 0)
          return res.code(400).send({ error: "eventos requeridos" });
        const [ep] = await db
          .insert(webhookEndpoints)
          .values({ nombre, url, secret, eventos: validos })
          .returning();
        const { secret: _s, ...safe } = ep;
        return res.code(201).send(safe);
      },
    );

    app.delete(
      "/api/webhooks/:id",
      {
        preHandler: requireRole("admin"),
        schema: {
          params: {
            type: "object",
            properties: { id: { type: "string" } },
            required: ["id"],
          },
        },
      },
      async (req: FastifyRequest<{ Params: { id: string } }>, res) => {
        await db
          .delete(webhookEndpoints)
          .where(eq(webhookEndpoints.id, req.params.id));
        return { ok: true };
      },
    );

    app.get(
      "/api/webhooks/:id/deliveries",
      {
        preHandler: requireRole("admin"),
        schema: {
          params: {
            type: "object",
            properties: { id: { type: "string" } },
            required: ["id"],
          },
        },
      },
      async (req, res) => {
        return db
          .select()
          .from(webhookDeliveries)
          .where(eq(webhookDeliveries.endpointId, (req as any).params.id))
          .orderBy(desc(webhookDeliveries.createdAt))
          .limit(50);
      },
    );
  });

  // ── Reserva pública de reuniones (sin sesión: la usa la página /agendar/:slug) ──
  // Se declara aquí, fuera del bloque con authMiddleware global.
  app.get(
    "/api/reuniones/publico/:slug",
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { slug } = request.params as { slug: string };
      const data = await MeetingSchedulerService.getMeetingTypeBySlug(slug);
      if (!data) return reply.status(404).send({ error: "No encontrado" });
      return data;
    },
  );

  app.get(
    "/api/reuniones/publico/:slug/slots",
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { slug } = request.params as { slug: string };
      const { from, to } = request.query as { from?: string; to?: string };
      const meetingType =
        await MeetingSchedulerService.getMeetingTypeBySlug(slug);
      if (!meetingType)
        return reply.status(404).send({ error: "No encontrado" });
      if (!from || !to)
        return reply.status(400).send({ error: "from y to son requeridos" });
      const data = await MeetingSchedulerService.getAvailableSlots(
        meetingType.id,
        new Date(from),
        new Date(to),
      );
      return data;
    },
  );

  app.post(
    "/api/reuniones/publico/:slug/reservar",
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const { slug } = request.params as { slug: string };
        const meetingType =
          await MeetingSchedulerService.getMeetingTypeBySlug(slug);
        if (!meetingType)
          return reply.status(404).send({ error: "No encontrado" });
        const { slotId, ...bookingData } = request.body as any;
        const email = String(bookingData?.invitadoEmail || "").trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
          return reply.status(400).send({ error: "invitadoEmail inválido" });
        }
        const data = await MeetingSchedulerService.bookSlot(
          slotId,
          bookingData,
          { meetingTypeId: meetingType.id },
        );
        return data;
      } catch (err: any) {
        return reply
          .status(400)
          .send({ error: err?.message || "No se pudo reservar" });
      }
    },
  );

  app.register(async (app) => {
    app.addHook("preHandler", authMiddleware);

    // Filtro por campo (defensa en profundidad): tras el auth global, aplica la
    // matriz de permisos de campo en users/contactos/oportunidades.
    // Lecturas filtran la respuesta; escrituras a campos denegados => 403.
    // Cubre también subrutas (export, bulk, timeline, companies).
    const FIELD_FILTER_RULES: Array<{
      method: string;
      re: RegExp;
      entity: string;
      op: "read" | "write";
    }> = [];
    // Nota: la entidad matriz de empresas cubre /api/companies/* (alias histórico).
    const FIELD_FILTER_TARGETS: Array<{ entity: string; res: RegExp[] }> = [
      { entity: "users", res: [/^\/api\/users(\/|$)/] },
      { entity: "contactos", res: [/^\/api\/contactos(\/|$)/] },
      { entity: "oportunidades", res: [/^\/api\/oportunidades(\/|$)/] },
      {
        entity: "empresas",
        res: [/^\/api\/empresas(\/|$)/, /^\/api\/companies(\/|$)/],
      },
    ];
    for (const t of FIELD_FILTER_TARGETS) {
      for (const re of t.res) {
        FIELD_FILTER_RULES.push(
          { method: "GET", re, entity: t.entity, op: "read" },
          { method: "POST", re, entity: t.entity, op: "write" },
          { method: "PUT", re, entity: t.entity, op: "write" },
          { method: "PATCH", re, entity: t.entity, op: "write" },
          { method: "DELETE", re, entity: t.entity, op: "write" },
        );
      }
    }
    app.addHook("preHandler", async (req, reply) => {
      if (reply.sent || !(req as any).user) return;
      const path = req.url.split("?")[0];
      const rule = FIELD_FILTER_RULES.find(
        (r) => r.method === req.method && r.re.test(path),
      );
      if (!rule) return;
      await fieldPermissionMiddleware(req as any, reply as any);
      if (reply.sent) return;
      const filter =
        rule.op === "read"
          ? createFieldFilter(rule.entity)
          : createWriteFieldFilter(rule.entity);
      await filter(req as any, reply as any);
    });

    // Aplica la matriz de campos a filas planas antes de serializar CSV
    // (el hook solo intercepta JSON via reply.send).
    const filtrarExport = (entity: string, req: any, rows: any[]) => {
      const perms = (req as any).fieldPermissions;
      if (!perms) return rows;
      return FieldPermissionService.filterFields(rows, entity, perms, "read");
    };

    async function contactoVisibleEnScope(
      contactoId: string,
      req: FastifyRequest,
    ): Promise<boolean> {
      const [contacto] = await db
        .select({ id: contactos.id })
        .from(contactos)
        .where(
          and(
            eq(contactos.id, contactoId),
            ...(await contactScopeConditions(req)),
          ),
        )
        .limit(1);
      return !!contacto;
    }

    async function entidadVisible(
      actor: { id: string; role: string; tenantId: string },
      entityType: unknown,
      entityId: unknown,
    ): Promise<boolean> {
      if (
        typeof entityType !== "string" ||
        typeof entityId !== "string" ||
        !esUUID(entityId)
      ) {
        return false;
      }
      const scope = await resolveVisibilityScope(pool, actor);
      const result = await db.execute(sql`
        SELECT ${buildEntityVisibilityCondition(
          sql`${entityType}`,
          sql`${entityId}::uuid`,
          actor,
          scope,
        )} AS visible
      `);
      return result.rows[0]?.visible === true;
    }

    app.get(
      "/api/users",
      { preHandler: requireRole("admin", "gerencial") },
      async (req) => {
        const actor = operationalActor(req);
        if (!actor.tenantId) return [];
        const visibleIds =
          actor.role === "gerencial"
            ? [
                actor.id,
                ...(await getDescendantIds(pool, actor.id, actor.tenantId)),
              ]
            : null;
        const tenantCondition = eq(users.tenantId, actor.tenantId);
        return db
          .select({
            id: users.id,
            email: users.email,
            name: users.name,
            role: users.role,
            activo: users.activo,
            managerId: users.managerId,
            createdAt: users.createdAt,
          })
          .from(users)
          .where(
            visibleIds
              ? and(tenantCondition, inArray(users.id, visibleIds))
              : tenantCondition,
          )
          .orderBy(desc(users.createdAt));
      },
    );

    app.get(
      "/api/commercial-backfill/conflicts",
      { preHandler: requireRole("admin") },
      async (req, res) => {
        const query = req.query as {
          status?: string;
          limit?: string;
          offset?: string;
        };
        const status = query.status || "pending";
        if (!["pending", "resolved"].includes(status)) {
          return res.code(400).send({ error: "status inválido" });
        }
        const limit = Math.min(
          200,
          Math.max(1, Number.parseInt(query.limit || "50", 10) || 50),
        );
        const offset = Math.max(
          0,
          Number.parseInt(query.offset || "0", 10) || 0,
        );
        const conditions = [eq(commercialBackfillConflicts.status, status)];
        if (req.user!.role !== "superadmin") {
          conditions.push(
            eq(commercialBackfillConflicts.tenantId, req.tenantId || ""),
          );
        }
        const data = await db
          .select()
          .from(commercialBackfillConflicts)
          .where(and(...conditions))
          .orderBy(desc(commercialBackfillConflicts.detectedAt))
          .limit(limit)
          .offset(offset);
        const [{ count: total }] = await db
          .select({ count: count() })
          .from(commercialBackfillConflicts)
          .where(and(...conditions));
        return { data, total: Number(total) };
      },
    );

    app.get("/api/email-subscriptions", async (req, res) => {
      const { contactoId, listaId, estado } = req.query as {
        contactoId?: string;
        listaId?: string;
        estado?: string;
      };
      const conditions = [];
      if (isAuthScopeV2Enabled()) {
        const actor = operationalActor(req);
        if (!canPerformScopeAction(actor, "read_unassigned")) return [];
        conditions.push(eq(emailSubscriptions.tenantId, actor.tenantId));
      }
      if (contactoId)
        conditions.push(eq(emailSubscriptions.contactoId, contactoId));
      if (listaId) conditions.push(eq(emailSubscriptions.listaId, listaId));
      if (estado) conditions.push(eq(emailSubscriptions.estado, estado));
      return db
        .select({
          id: emailSubscriptions.id,
          contactoId: emailSubscriptions.contactoId,
          listaId: emailSubscriptions.listaId,
          estado: emailSubscriptions.estado,
          creadoEn: emailSubscriptions.creadoEn,
          confirmadoEn: emailSubscriptions.confirmadoEn,
          canceladoEn: emailSubscriptions.canceladoEn,
        })
        .from(emailSubscriptions)
        .where(and(...conditions))
        .orderBy(desc(emailSubscriptions.creadoEn));
    });

    app.post(
      "/api/users",
      { preHandler: requireRole("admin", "gerencial") },
      async (req, res) => {
        const {
          email,
          password,
          name,
          managerId = null,
        } = req.body as {
          email: string;
          password: string;
          name: string;
          role?: string;
          managerId?: string | null;
        };
        const role = (req.body as { role?: string }).role || "ventas";
        if (!email || !password || !name) {
          return res
            .code(400)
            .send({ error: "email, password y name requeridos" });
        }
        if (!isRole(role)) {
          return res
            .code(400)
            .send({ error: "role inválido", code: "ROLE_INVALID" });
        }
        if (!canCreateRole(req.user!.role, role)) {
          return res.code(403).send({
            error: "No puedes crear ese perfil",
            code: "ROLE_ASSIGNMENT_FORBIDDEN",
          });
        }
        if (req.user!.role === "gerencial" && managerId !== req.user!.id) {
          return res.code(403).send({
            error: "Gerencial solo crea ventas bajo sí mismo",
            code: "MANAGER_SCOPE_FORBIDDEN",
          });
        }

        const hash = await hashPassword(password);
        const client = await pool.connect();
        let transactionOpen = false;
        try {
          await client.query("BEGIN");
          transactionOpen = true;
          const tenantId = req.tenantId || "";
          await validateManagerAssignment(client, {
            tenantId,
            managerId,
          });
          const [user] = await drizzle(client)
            .insert(users)
            .values({
              email,
              passwordHash: hash,
              name,
              role,
              managerId,
              tenantId: tenantId || null,
            })
            .returning();
          // Perfil de asistencia automático: el usuario puede checar con su
          // nombre de cuenta sin configuración extra. Idempotente.
          if (tenantId && user.id) {
            await drizzle(client)
              .insert(attendanceProfiles)
              .values({
                userId: user.id,
                tenantId,
                displayName: String(name).trim().replace(/\s+/g, " "),
                normalizedName: normalizeAttendanceName(name),
                activo: true,
                updatedAt: new Date(),
              })
              .onConflictDoNothing();
          }
          await client.query("COMMIT");
          transactionOpen = false;
          const { passwordHash, ...safe } = user;
          return res.code(201).send(safe);
        } catch (err: any) {
          if (transactionOpen) await client.query("ROLLBACK");
          transactionOpen = false;
          if (err?.code === "23505" || err?.cause?.code === "23505") {
            return res.code(409).send({ error: "El email ya está registrado" });
          }
          if (err instanceof HierarchyError || err?.code === "22P02") {
            return res.code(400).send({
              error: err.message || "managerId inválido",
              code: err.code || "MANAGER_INVALID",
            });
          }
          throw err;
        } finally {
          client.release();
        }
      },
    );

    app.put(
      "/api/users/:id",
      { preHandler: requireRole("admin", "gerencial") },
      async (req, res) => {
        const reassignSubordinatesTo = (req.body as Record<string, any>)
          ?.reassignSubordinatesTo;
        const body = stripReadonly(req.body as Record<string, any>);
        delete body.reassignSubordinatesTo;
        delete body.email;
        delete body.passwordHash;
        delete body.tokenVersion;
        delete body.tenantId;
        if (body.role !== undefined && !isRole(body.role)) {
          return res
            .code(400)
            .send({ error: "role inválido", code: "ROLE_INVALID" });
        }
        if (body.password) {
          body.passwordHash = await hashPassword(String(body.password));
          delete body.password;
          body.tokenVersion = sql`"token_version" + 1`;
        }

        const client = await pool.connect();
        let transactionOpen = false;
        try {
          await client.query("BEGIN");
          transactionOpen = true;
          const txDb = drizzle(client);
          const targetId = (req as any).params.id as string;
          const [target] = await txDb
            .select()
            .from(users)
            .where(eq(users.id, targetId))
            .limit(1)
            .for("update");
          if (!target) {
            await client.query("ROLLBACK");
            transactionOpen = false;
            return res.code(404).send({ error: "No encontrado" });
          }
          const tenantId = req.tenantId || "";
          if ((target.tenantId || "") !== tenantId) {
            await client.query("ROLLBACK");
            transactionOpen = false;
            return res.code(404).send({ error: "No encontrado" });
          }
          if (req.user!.role === "admin" && target.role === "superadmin") {
            await client.query("ROLLBACK");
            transactionOpen = false;
            return res.code(403).send({
              error: "Admin no puede gestionar SuperAdmin",
              code: "ROLE_ASSIGNMENT_FORBIDDEN",
            });
          }
          if (
            req.user!.role === "gerencial" &&
            target.managerId !== req.user!.id
          ) {
            await client.query("ROLLBACK");
            transactionOpen = false;
            return res.code(403).send({
              error: "Solo puedes gestionar subordinados directos",
              code: "MANAGER_SCOPE_FORBIDDEN",
            });
          }
          if (
            body.role !== undefined &&
            body.role !== target.role &&
            !canCreateRole(req.user!.role, body.role)
          ) {
            await client.query("ROLLBACK");
            transactionOpen = false;
            return res.code(403).send({
              error: "No puedes asignar ese perfil",
              code: "ROLE_ASSIGNMENT_FORBIDDEN",
            });
          }
          if (
            req.user!.role === "gerencial" &&
            body.managerId !== undefined &&
            body.managerId !== req.user!.id
          ) {
            await client.query("ROLLBACK");
            transactionOpen = false;
            return res.code(403).send({
              error: "Gerencial solo mantiene ventas bajo sí mismo",
              code: "MANAGER_SCOPE_FORBIDDEN",
            });
          }
          if (
            req.user!.role === "gerencial" &&
            reassignSubordinatesTo !== undefined &&
            reassignSubordinatesTo !== req.user!.id
          ) {
            await client.query("ROLLBACK");
            transactionOpen = false;
            return res.code(403).send({
              error: "Gerencial solo reasigna ventas bajo sí mismo",
              code: "MANAGER_SCOPE_FORBIDDEN",
            });
          }

          const managerChanged =
            body.managerId !== undefined && body.managerId !== target.managerId;
          if (managerChanged || body.activo === false) {
            await reassignDirectSubordinates(client, {
              userId: target.id,
              tenantId,
              managerId: reassignSubordinatesTo,
            });
          }
          if (managerChanged) {
            await validateManagerAssignment(client, {
              userId: target.id,
              tenantId,
              managerId: body.managerId,
            });
          }
          await assertActiveSuperadminRemains(client, {
            userId: target.id,
            nextRole: body.role,
            nextActive: body.activo,
          });

          const [user] = await txDb
            .update(users)
            .set({ ...body, updatedAt: new Date() })
            .where(eq(users.id, target.id))
            .returning();
          await client.query("COMMIT");
          transactionOpen = false;
          const { passwordHash, ...safe } = user;
          return safe;
        } catch (err: any) {
          if (transactionOpen) await client.query("ROLLBACK");
          transactionOpen = false;
          if (err instanceof HierarchyError || err?.code === "22P02") {
            return res.code(400).send({
              error: err.message || "Entrada inválida",
              code: err.code || "USER_INVALID",
            });
          }
          throw err;
        } finally {
          client.release();
        }
      },
    );

    app.delete(
      "/api/users/:id",
      { preHandler: requireRole("admin") },
      async (req, res) => {
        const targetId = (req as any).params.id as string;
        if (targetId === req.user!.id) {
          return res
            .code(400)
            .send({ error: "No puedes eliminar tu propio usuario" });
        }
        const client = await pool.connect();
        let transactionOpen = false;
        try {
          await client.query("BEGIN");
          transactionOpen = true;
          const txDb = drizzle(client);
          const [target] = await txDb
            .select()
            .from(users)
            .where(eq(users.id, targetId))
            .limit(1)
            .for("update");
          if (!target || (target.tenantId || "") !== (req.tenantId || "")) {
            await client.query("ROLLBACK");
            transactionOpen = false;
            return res.code(404).send({ error: "No encontrado" });
          }
          if (req.user!.role === "admin" && target.role === "superadmin") {
            await client.query("ROLLBACK");
            transactionOpen = false;
            return res.code(403).send({
              error: "Admin no puede gestionar SuperAdmin",
              code: "ROLE_ASSIGNMENT_FORBIDDEN",
            });
          }
          await assertActiveSuperadminRemains(client, {
            userId: target.id,
            deleting: true,
          });
          await assertNoSubordinates(client, target.id);
          // Conserva el historial: activities.user_id es nullable pero su FK
          // histórica es NO ACTION, por lo que debe liberarse antes del DELETE.
          await txDb
            .update(activities)
            .set({ userId: null })
            .where(eq(activities.userId, target.id));
          await txDb.delete(permisos).where(eq(permisos.userId, target.id));
          await txDb.delete(users).where(eq(users.id, target.id));
          await client.query("COMMIT");
          transactionOpen = false;
          return { ok: true };
        } catch (err: any) {
          if (transactionOpen) await client.query("ROLLBACK");
          transactionOpen = false;
          if (err instanceof HierarchyError || err?.code === "22P02") {
            return res.code(400).send({
              error: err.message || "Entrada inválida",
              code: err.code || "USER_INVALID",
            });
          }
          throw err;
        } finally {
          client.release();
        }
      },
    );

    // Matriz de permisos rwx por usuario (solo admin). Admin siempre tiene todo.
    app.get(
      "/api/users/:id/permisos",
      { preHandler: requireRole("admin") },
      async (req) => {
        const [u] = await db
          .select()
          .from(users)
          .where(eq(users.id, (req as any).params.id))
          .limit(1);
        if (!u) return { error: "No encontrado" };
        return getPermisosMap(u.id, u.role);
      },
    );

    app.put(
      "/api/users/:id/permisos",
      { preHandler: requireRole("admin") },
      async (req, res) => {
        const { permisos: lista } = req.body as {
          permisos?: Array<{
            modulo: string;
            r?: boolean;
            w?: boolean;
            x?: boolean;
          }>;
        };
        if (!Array.isArray(lista))
          return res.code(400).send({ error: "permisos debe ser un arreglo" });
        const validos = MODULOS as readonly string[];
        const userId = (req as any).params.id as string;
        const [u] = await db
          .select()
          .from(users)
          .where(eq(users.id, userId))
          .limit(1);
        if (!u) return res.code(404).send({ error: "No encontrado" });
        await db.delete(permisos).where(eq(permisos.userId, userId));
        const filas = lista
          .filter((p) => validos.includes(p.modulo) && (p.r || p.w || p.x))
          .map((p) => ({
            userId,
            modulo: p.modulo,
            r: !!p.r,
            w: !!p.w,
            x: !!p.x,
          }));
        if (filas.length) await db.insert(permisos).values(filas);
        return getPermisosMap(userId, u.role);
      },
    );

    // Pipelines
    app.get("/api/pipelines", async () =>
      db
        .select()
        .from(pipelines)
        .where(eq(pipelines.activo, true))
        .orderBy(pipelines.nombre),
    );
    app.get(
      "/api/pipelines/:id",
      async (req: FastifyRequest<{ Params: PipelineParams }>, res) => {
        const [pipeline] = await db
          .select()
          .from(pipelines)
          .where(eq(pipelines.id, req.params.id))
          .limit(1);
        if (!pipeline) return res.code(404).send({ error: "No encontrado" });
        return pipeline;
      },
    );
    app.post(
      "/api/pipelines",
      { preHandler: requireRole("admin") },
      async (req, res) => {
        const [pipeline] = await db
          .insert(pipelines)
          .values(req.body as any)
          .returning();
        return res.code(201).send(pipeline);
      },
    );

    app.put<{ Params: PipelineParams }>(
      "/api/pipelines/:id",
      { preHandler: requireRole("admin") },
      async (req: FastifyRequest<{ Params: PipelineParams }>, res) => {
        const body = req.body as {
          nombre?: string;
          descripcion?: string | null;
          activo?: boolean;
        };
        const changes: Record<string, unknown> = {};
        if (body.nombre !== undefined) {
          const nombre = String(body.nombre).trim();
          if (!nombre || nombre.length > 100) {
            return res.code(400).send({ error: "Nombre de pipeline inválido" });
          }
          changes.nombre = nombre;
        }
        if (body.descripcion !== undefined) {
          changes.descripcion = body.descripcion;
        }
        if (body.activo !== undefined) changes.activo = body.activo === true;
        const [pipeline] = await db
          .update(pipelines)
          .set(changes)
          .where(eq(pipelines.id, req.params.id))
          .returning();
        if (!pipeline) return res.code(404).send({ error: "No encontrado" });
        return pipeline;
      },
    );

    app.get(
      "/api/pipeline-stages",
      async (
        req: FastifyRequest<{
          Querystring: { pipelineId?: string; includeInactive?: string };
        }>,
        res,
      ) => {
        const includeInactive = ["1", "true", "yes"].includes(
          String(req.query.includeInactive || "").toLowerCase(),
        );
        if (includeInactive && !esAdminReq(req)) {
          return res
            .code(403)
            .send({ error: "Sin permisos", code: "FORBIDDEN" });
        }
        return listPipelineStages({
          pipelineId: req.query.pipelineId,
          includeInactive,
        });
      },
    );
    app.get(
      "/api/pipeline-stages/:id",
      async (req: FastifyRequest<{ Params: PipelineStageParams }>, res) => {
        const [stage] = await db
          .select()
          .from(pipelineStages)
          .where(eq(pipelineStages.id, req.params.id))
          .limit(1);
        if (!stage) return res.code(404).send({ error: "No encontrado" });
        return stage;
      },
    );
    app.post(
      "/api/pipeline-stages",
      { preHandler: requireRole("admin") },
      async (req, res) => {
        try {
          const stage = await createPipelineStage(
            req.body as CreatePipelineStageBody,
          );
          return res.code(201).send(stage);
        } catch (error) {
          return sendPipelineStageError(res, error);
        }
      },
    );
    app.put<{ Params: PipelineStageParams }>(
      "/api/pipeline-stages/:id",
      { preHandler: requireRole("admin") },
      async (req: FastifyRequest<{ Params: PipelineStageParams }>, res) => {
        try {
          return await updatePipelineStage(req.params.id, {
            ...(req.body as Record<string, unknown>),
            userId: req.user!.id,
          });
        } catch (error) {
          return sendPipelineStageError(res, error);
        }
      },
    );
    app.delete<{ Params: PipelineStageParams }>(
      "/api/pipeline-stages/:id",
      { preHandler: requireRole("admin") },
      async (req: FastifyRequest<{ Params: PipelineStageParams }>, res) => {
        try {
          const body = (req.body || {}) as {
            reassignStageId?: string;
          };
          return await deletePipelineStage(req.params.id, {
            ...body,
            userId: req.user!.id,
          });
        } catch (error) {
          return sendPipelineStageError(res, error);
        }
      },
    );
    app.put<{ Params: PipelineParams }>(
      "/api/pipelines/:id/stages/reorder",
      { preHandler: requireRole("admin") },
      async (req: FastifyRequest<{ Params: PipelineParams }>, res) => {
        try {
          const body = req.body as { stageIds?: string[] };
          return await reorderPipelineStages(
            req.params.id,
            body.stageIds || [],
          );
        } catch (error) {
          return sendPipelineStageError(res, error);
        }
      },
    );

    // Oportunidades
    const OPP_SORT: Record<string, any> = {
      nombre: oportunidades.nombre,
      importe: oportunidades.importe,
      probabilidad: oportunidades.probabilidad,
      createdAt: oportunidades.createdAt,
    };
    app.get(
      "/api/oportunidades",
      async (req: FastifyRequest<{ Querystring: OportunidadesQuery }>) => {
        const {
          limit = "20",
          offset = "0",
          q,
          stageId,
          pipelineId,
          empresaId,
          propietarioId,
          sortBy = "createdAt",
          sortDir = "desc",
          alcance,
        } = req.query;
        const conditions = [];
        if (q)
          conditions.push(
            or(
              ilike(oportunidades.nombre, `%${q}%`),
              ilike(oportunidades.descripcion, `%${q}%`),
            ),
          );
        if (stageId) conditions.push(eq(oportunidades.stageId, stageId));
        if (pipelineId)
          conditions.push(eq(oportunidades.pipelineId, pipelineId));
        if (empresaId) conditions.push(eq(oportunidades.empresaId, empresaId));
        if (propietarioId) {
          conditions.push(eq(oportunidades.propietarioId, propietarioId));
        }
        if (isAuthScopeV2Enabled()) {
          const scope = await resolveVisibilityScope(
            pool,
            {
              id: req.user!.id,
              role: req.user!.role,
              tenantId: req.tenantId || "",
            },
            { alcance, propietarioId },
          );
          conditions.push(
            buildOwnerVisibilityCondition(oportunidades.propietarioId, scope),
          );
        } else {
          const vis = await alcanceIds(req.user!.id, alcance);
          if (vis) conditions.push(inArray(oportunidades.propietarioId, vis));
        }
        const sortCol = OPP_SORT[sortBy] || oportunidades.createdAt;
        const data = await db
          .select()
          .from(oportunidades)
          .where(and(...conditions))
          .orderBy(sortDir === "asc" ? asc(sortCol) : desc(sortCol))
          .limit(parseInt(limit))
          .offset(parseInt(offset));
        const [{ count: total }] = await db
          .select({ count: count() })
          .from(oportunidades)
          .where(and(...conditions));
        return { data, total: Number(total) };
      },
    );

    app.get(
      "/api/oportunidades/:id",
      async (req: FastifyRequest<{ Params: OportunidadParams }>, res) => {
        const conditions = [eq(oportunidades.id, req.params.id)];
        if (isAuthScopeV2Enabled()) {
          const scope = await resolveVisibilityScope(
            pool,
            {
              id: req.user!.id,
              role: req.user!.role,
              tenantId: req.tenantId || "",
            },
            (req.query as { alcance?: string } | undefined)?.alcance,
          );
          conditions.push(
            buildOwnerVisibilityCondition(oportunidades.propietarioId, scope),
          );
        }
        const [opp] = await db
          .select()
          .from(oportunidades)
          .where(and(...conditions))
          .limit(1);
        if (!opp) return res.code(404).send({ error: "No encontrada" });
        return opp;
      },
    );

    app.post("/api/oportunidades", async (req, res) => {
      const { custom: customInput, ...rest } =
        req.body as CreateOportunidadBody & { custom?: unknown };
      const body = rest as CreateOportunidadBody;
      const { custom, errors } = await sanitizeCustom(
        "oportunidad",
        customInput,
      );
      if (errors.length)
        return res.code(400).send({ error: errors.join("; ") });
      if (typeof body.empresaId !== "string" || !body.empresaId.trim()) {
        return res.code(400).send({
          error: "empresaId es obligatorio",
          code: "EMPRESA_REQUIRED",
        });
      }
      if (
        !esUUID(body.empresaId) ||
        !(await empresaParaContacto(body.empresaId, req))
      ) {
        return res.code(404).send({ error: "Empresa no encontrada" });
      }
      if (body.contactoId) {
        if (!esUUID(body.contactoId)) {
          return res.code(404).send({ error: "Contacto no encontrado" });
        }
        const contactConditions = [
          eq(contactos.id, body.contactoId),
          eq(contactos.tenantId, req.tenantId || ""),
        ];
        if (isAuthScopeV2Enabled()) {
          contactConditions.push(...(await contactScopeConditions(req)));
        }
        const [contact] = await db
          .select({ id: contactos.id, empresaId: contactos.empresaId })
          .from(contactos)
          .where(and(...contactConditions))
          .limit(1);
        if (!contact)
          return res.code(404).send({ error: "Contacto no encontrado" });
        if (contact.empresaId !== body.empresaId) {
          return res.code(400).send({
            error: "El contacto no pertenece a la empresa seleccionada",
            code: "RELATION_CONFLICT",
          });
        }
      }
      // Resolver siempre pipeline y etapa: las altas incompletas entran en Nuevo.
      let createPipelineId = body.pipelineId;
      if (body.stageId && !createPipelineId) {
        const [explicitStage] = await db
          .select({ pipelineId: pipelineStages.pipelineId })
          .from(pipelineStages)
          .where(eq(pipelineStages.id, body.stageId))
          .limit(1);
        createPipelineId = explicitStage?.pipelineId;
      }
      if (!createPipelineId) {
        const [defaultPipeline] = await db
          .select({ id: pipelines.id })
          .from(pipelines)
          .where(eq(pipelines.activo, true))
          .orderBy(asc(pipelines.createdAt), asc(pipelines.id))
          .limit(1);
        createPipelineId = defaultPipeline?.id;
      }
      if (!createPipelineId) {
        return res.code(400).send({
          error: "No hay un pipeline activo disponible",
          code: "STAGE_REQUIRED",
        });
      }
      let createStage: typeof pipelineStages.$inferSelect | undefined;
      if (body.stageId) {
        const [stage] = await db
          .select()
          .from(pipelineStages)
          .where(
            and(
              eq(pipelineStages.id, body.stageId),
              eq(pipelineStages.pipelineId, createPipelineId),
            ),
          )
          .limit(1);
        if (!stage) {
          return res.code(400).send({
            error: "La etapa no pertenece al pipeline especificado",
            code: "STAGE_PIPELINE_CONFLICT",
          });
        }
        if (!stage.activo) {
          return res.code(400).send({
            error: "La etapa está inactiva",
            code: "STAGE_INACTIVE",
          });
        }
        createStage = stage;
      } else {
        const [stage] = await db
          .select()
          .from(pipelineStages)
          .where(
            and(
              eq(pipelineStages.pipelineId, createPipelineId),
              eq(pipelineStages.key, "nuevo"),
              eq(pipelineStages.activo, true),
              eq(pipelineStages.outcome, "open"),
            ),
          )
          .orderBy(asc(pipelineStages.orden), asc(pipelineStages.id))
          .limit(1);
        if (!stage) {
          return res.code(400).send({
            error: "El pipeline no tiene una etapa abierta Nuevo disponible",
            code: "STAGE_REQUIRED",
          });
        }
        createStage = stage;
      }
      let propietarioId = req.user!.id;
      if (isAuthScopeV2Enabled()) {
        const actor = {
          id: req.user!.id,
          role: req.user!.role,
          tenantId: req.tenantId || "",
        };
        const scopedOwner = await resolveCreateOwner(
          pool,
          actor,
          body.propietarioId,
        );
        if (!scopedOwner) {
          return res.code(403).send({
            error: "Propietario fuera de alcance o acción no permitida",
            code: "FORBIDDEN",
          });
        }
        propietarioId = scopedOwner;
      }
      let inserted: Array<typeof oportunidades.$inferSelect>;
      try {
        inserted = await db
          .insert(oportunidades)
          .values({
            ...body,
            pipelineId: createPipelineId,
            stageId: createStage.id,
            custom,
            propietarioId,
            importeManual: body.importe ?? 0,
            fechaCierreEstimada: body.fechaCierreEstimada
              ? new Date(body.fechaCierreEstimada)
              : undefined,
            probabilidad:
              body.probabilidad ??
              (createStage?.outcome === "won"
                ? 100
                : createStage?.outcome === "lost"
                  ? 0
                  : (createStage?.probabilidad ?? 50)),
            estadoCierre:
              createStage?.outcome === "won"
                ? "ganado"
                : createStage?.outcome === "lost"
                  ? "perdido"
                  : "abierto",
            esPrincipal:
              createStage?.outcome && createStage.outcome !== "open"
                ? false
                : (body.esPrincipal ?? true),
            cerradoEn:
              createStage?.outcome && createStage.outcome !== "open"
                ? new Date()
                : null,
            completadoEn:
              createStage?.outcome && createStage.outcome !== "open"
                ? new Date()
                : null,
          })
          .returning();
      } catch (err: any) {
        const constraint =
          err?.constraint_name ||
          err?.constraint ||
          err?.cause?.constraint_name ||
          err?.cause?.constraint;
        if (
          (err?.code === "23505" || err?.cause?.code === "23505") &&
          constraint === "oportunidades_one_principal_open_idx"
        ) {
          return res.code(409).send({
            error:
              "Ya existe una oportunidad principal abierta para esta empresa y pipeline",
            code: "PRINCIPAL_CONFLICT",
          });
        }
        throw err;
      }
      const opp = inserted[0];
      emitEvent("oportunidad.creada", {
        id: opp.id,
        nombre: opp.nombre,
        pipelineId: opp.pipelineId,
        stageId: opp.stageId,
        importe: opp.importe,
      }).catch(() => {});
      // Fase 2: disparar automatizaciones de creación
      processAutomatizaciones({
        evento: "oportunidad_created",
        oportunidadId: opp.id,
        stageId: opp.stageId,
        userId: req.user?.id,
        tenantId: req.tenantId || "",
        pipelineId: opp.pipelineId,
        importe: opp.importe,
        probabilidad: opp.probabilidad,
        nombre: opp.nombre,
      }).catch((err) =>
        console.error("automatizaciones oportunidad_created:", err),
      );
      return res.code(201).send(opp);
    });

    app.put(
      "/api/oportunidades/:id",
      async (
        req: FastifyRequest<{
          Params: OportunidadParams;
          Body: UpdateOportunidadBody & { custom?: unknown };
        }>,
        res,
      ) => {
        const { custom: customInput, ...rawBody } = req.body;
        const body = stripReadonly(rawBody);
        // importeManual es una fuente interna; sólo cambia junto a un importe
        // manual permitido o mediante la migración, nunca por payload directo.
        delete (body as Record<string, any>).importeManual;
        const scopeV2 = isAuthScopeV2Enabled();
        const actor = {
          id: req.user!.id,
          role: req.user!.role,
          tenantId: req.tenantId || "",
        };
        if (scopeV2 && !canPerformScopeAction(actor, "update")) {
          return res.code(403).send({
            error: "Acción no permitida para este rol",
            code: "FORBIDDEN",
          });
        }
        const conditions = [eq(oportunidades.id, req.params.id)];
        if (scopeV2) {
          const scope = await resolveVisibilityScope(pool, actor);
          conditions.push(
            buildOwnerVisibilityCondition(oportunidades.propietarioId, scope),
          );
        }
        const [oldOpp] = await db
          .select()
          .from(oportunidades)
          .where(and(...conditions))
          .limit(1);
        if (!oldOpp) return res.code(404).send({ error: "No encontrada" });
        if (!scopeV2 && !duenoOk(oldOpp.propietarioId, req)) {
          return res.code(403).send({
            error: "Sin acceso a esta oportunidad",
            code: "FORBIDDEN",
          });
        }
        if (
          scopeV2 &&
          body.propietarioId !== undefined &&
          body.propietarioId !== oldOpp.propietarioId &&
          !(await canAssignOwner(pool, actor, body.propietarioId))
        ) {
          return res.code(403).send({
            error: "Propietario fuera de alcance",
            code: "FORBIDDEN",
          });
        }

        const targetEmpresaId =
          body.empresaId !== undefined ? body.empresaId : oldOpp.empresaId;
        const targetContactoId =
          body.contactoId !== undefined ? body.contactoId : oldOpp.contactoId;
        if (body.empresaId !== undefined) {
          if (typeof body.empresaId !== "string" || !body.empresaId.trim()) {
            return res.code(400).send({
              error: "empresaId no puede quedar vacío",
              code: "EMPRESA_REQUIRED",
            });
          }
          if (
            !esUUID(body.empresaId) ||
            !(await empresaParaContacto(body.empresaId, req))
          ) {
            return res.code(404).send({ error: "Empresa no encontrada" });
          }
        }
        if (
          (body.empresaId !== undefined || body.contactoId !== undefined) &&
          targetContactoId
        ) {
          if (!esUUID(targetContactoId)) {
            return res.code(404).send({ error: "Contacto no encontrado" });
          }
          const contactConditions = [
            eq(contactos.id, targetContactoId),
            eq(contactos.tenantId, actor.tenantId),
          ];
          if (scopeV2)
            contactConditions.push(...(await contactScopeConditions(req)));
          const [contact] = await db
            .select({ id: contactos.id, empresaId: contactos.empresaId })
            .from(contactos)
            .where(and(...contactConditions))
            .limit(1);
          if (!contact)
            return res.code(404).send({ error: "Contacto no encontrado" });
          if (!targetEmpresaId || contact.empresaId !== targetEmpresaId) {
            return res.code(400).send({
              error: "El contacto no pertenece a la empresa seleccionada",
              code: "RELATION_CONFLICT",
            });
          }
        }
        if (
          targetEmpresaId !== oldOpp.empresaId ||
          targetContactoId !== oldOpp.contactoId
        ) {
          const [contradictoryQuote] = await db
            .select({ id: presupuestos.id })
            .from(presupuestos)
            .where(
              and(
                eq(presupuestos.oportunidadId, oldOpp.id),
                sql`(
                  presupuestos.empresa_id IS DISTINCT FROM ${targetEmpresaId}::uuid
                  OR presupuestos.contacto_id IS DISTINCT FROM ${targetContactoId}::uuid
                )`,
              ),
            )
            .limit(1);
          if (contradictoryQuote) {
            return res.code(409).send({
              error: "El cambio contradice cotizaciones existentes",
              code: "RELATION_CONFLICT",
            });
          }
        }

        let targetStage: typeof pipelineStages.$inferSelect | undefined;
        let transitionResult:
          Awaited<ReturnType<typeof transitionOpportunityStage>> | undefined;
        const targetPipelineId = body.pipelineId ?? oldOpp.pipelineId;
        if (body.stageId !== undefined || body.pipelineId !== undefined) {
          const [stage] = await db
            .select()
            .from(pipelineStages)
            .where(
              and(
                eq(pipelineStages.id, body.stageId || oldOpp.stageId),
                eq(pipelineStages.pipelineId, targetPipelineId),
              ),
            )
            .limit(1);
          if (!stage) {
            return res.code(400).send({
              error: "La etapa no pertenece al pipeline de la oportunidad",
              code: "STAGE_PIPELINE_CONFLICT",
            });
          }
          if (!stage.activo) {
            return res.code(400).send({
              error: "La etapa está inactiva",
              code: "STAGE_INACTIVE",
            });
          }
          targetStage = stage;
        }

        if (body.estadoCierre && !targetStage) {
          const outcome =
            body.estadoCierre === "ganado"
              ? "won"
              : body.estadoCierre === "perdido"
                ? "lost"
                : "open";
          if (outcome === "open") {
            const [stage] = await db
              .select()
              .from(pipelineStages)
              .where(eq(pipelineStages.id, oldOpp.stageId))
              .limit(1);
            if (!stage || stage.outcome !== "open" || !stage.activo) {
              return res.code(400).send({
                error: "Reabrir requiere una etapa open activa",
                code: "STAGE_REQUIRED",
              });
            }
            targetStage = stage;
          } else {
            const candidates = await db
              .select()
              .from(pipelineStages)
              .where(
                and(
                  eq(pipelineStages.pipelineId, targetPipelineId),
                  eq(pipelineStages.outcome, outcome),
                  eq(pipelineStages.activo, true),
                ),
              )
              .orderBy(pipelineStages.orden);
            if (candidates.length !== 1) {
              return res.code(400).send({
                error:
                  "Envía stageId para elegir una etapa de cierre sin ambigüedad",
                code: "OUTCOME_AMBIGUOUS",
              });
            }
            targetStage = candidates[0];
          }
        }
        if (body.estadoCierre && targetStage) {
          const expected =
            targetStage.outcome === "won"
              ? "ganado"
              : targetStage.outcome === "lost"
                ? "perdido"
                : "abierto";
          if (expected !== body.estadoCierre) {
            return res.code(400).send({
              error: "estadoCierre contradice el outcome de la etapa",
              code: "OUTCOME_CONFLICT",
            });
          }
        }

        const updateData: Record<string, any> = {
          ...body,
          updatedAt: new Date(),
        };
        if (body.importe !== undefined && body.importe !== oldOpp.importe) {
          const [currentQuote] = await db
            .select({ id: presupuestos.id })
            .from(presupuestos)
            .where(
              and(
                eq(presupuestos.oportunidadId, oldOpp.id),
                eq(presupuestos.esVigente, true),
              ),
            )
            .limit(1);
          if (currentQuote) {
            return res.code(409).send({
              error: "El importe lo controla la cotización vigente",
              code: "VALUE_MANAGED_BY_QUOTE",
            });
          }
          updateData.importeManual = body.importe;
        }
        if (customInput !== undefined) {
          const r = await sanitizeCustom("oportunidad", customInput);
          if (r.errors.length)
            return res.code(400).send({ error: r.errors.join("; ") });
          updateData.custom = { ...(oldOpp.custom as object), ...r.custom };
        }
        if (body.fechaCierreEstimada) {
          updateData.fechaCierreEstimada = new Date(body.fechaCierreEstimada);
        }
        if (body.completadoEn !== undefined) {
          updateData.completadoEn =
            body.completadoEn === null ? null : new Date(body.completadoEn);
        }

        if (
          targetStage &&
          (body.stageId !== undefined ||
            body.pipelineId !== undefined ||
            body.estadoCierre !== undefined)
        ) {
          const nextPrincipal = body.esPrincipal ?? oldOpp.esPrincipal;
          if (
            nextPrincipal &&
            targetStage.outcome === "open" &&
            targetEmpresaId
          ) {
            const [principal] = await db
              .select({ id: oportunidades.id })
              .from(oportunidades)
              .where(
                and(
                  eq(oportunidades.empresaId, targetEmpresaId),
                  eq(oportunidades.pipelineId, targetStage.pipelineId),
                  eq(oportunidades.esPrincipal, true),
                  ne(oportunidades.id, oldOpp.id),
                  or(
                    eq(oportunidades.estadoCierre, "abierto"),
                    sql`${oportunidades.estadoCierre} IS NULL`,
                  ),
                ),
              )
              .limit(1);
            if (principal) {
              return res.code(409).send({
                error:
                  "Ya existe una oportunidad principal abierta para esta empresa y pipeline",
                code: "PRINCIPAL_CONFLICT",
              });
            }
          }
          try {
            transitionResult = await transitionOpportunityStage(
              pool,
              oldOpp.id,
              targetStage.id,
              {
                userId: req.user!.id,
                targetPipelineId,
                motivoGanado: body.motivoGanado,
                motivoPerdido: body.motivoPerdido,
              },
            );
          } catch (error) {
            return sendPipelineStageError(res, error);
          }
          for (const field of [
            "pipelineId",
            "stageId",
            "estadoCierre",
            "probabilidad",
            "cerradoEn",
            "completadoEn",
            "motivoGanado",
            "motivoPerdido",
          ]) {
            delete updateData[field];
          }
          if (targetStage.outcome !== "open") delete updateData.esPrincipal;
        }

        if (body.fechaCierreEstimada) {
          updateData.fechaCierreEstimada = new Date(body.fechaCierreEstimada);
        }
        if (body.completadoEn !== undefined) {
          updateData.completadoEn =
            body.completadoEn === null ? null : new Date(body.completadoEn);
        }
        let opp: typeof oportunidades.$inferSelect | undefined;
        try {
          [opp] = await db
            .update(oportunidades)
            .set(updateData)
            .where(and(...conditions))
            .returning();
        } catch (err: any) {
          const constraint =
            err?.constraint_name ||
            err?.constraint ||
            err?.cause?.constraint_name ||
            err?.cause?.constraint;
          if (
            (err?.code === "23505" || err?.cause?.code === "23505") &&
            constraint === "oportunidades_one_principal_open_idx"
          ) {
            return res.code(409).send({
              error:
                "Ya existe una oportunidad principal abierta para esta empresa y pipeline",
              code: "PRINCIPAL_CONFLICT",
            });
          }
          throw err;
        }
        if (!opp) return res.code(404).send({ error: "No encontrada" });

        // Emit evento oportunidad_updated
        emitEvent("oportunidad.actualizada", {
          id: opp.id,
          nombre: opp.nombre,
          pipelineId: opp.pipelineId,
          stageId: opp.stageId,
          importe: opp.importe,
          probabilidad: opp.probabilidad,
          estadoCierre: opp.estadoCierre,
          cambios: Object.keys(body),
        }).catch(() => {});

        // Trigger automatizaciones if stage changed
        if (transitionResult?.changed) {
          const { newStage, oldStage } = transitionResult;
          await processAutomatizaciones({
            evento: "stage_changed",
            oportunidadId: opp.id,
            stageId: opp.stageId,
            oldStageId: oldOpp.stageId,
            stageKey: newStage.key,
            stageOutcome: newStage.outcome,
            stage: newStage,
            oldStage,
            userId: req.user?.id,
            tenantId: req.tenantId || "",
            pipelineId: opp.pipelineId,
            importe: opp.importe,
            probabilidad: opp.probabilidad,
          });
          emitEvent("oportunidad.etapa_cambiada", {
            id: opp.id,
            nombre: opp.nombre,
            oldStageId: oldOpp.stageId,
            stageId: opp.stageId,
            stage: newStage.nombre,
            stageKey: newStage.key,
            stageOutcome: newStage.outcome,
            importe: opp.importe,
          }).catch(() => {});
        }

        // Trigger automatizaciones si se cerró ganado/perdido
        if (
          opp.estadoCierre !== oldOpp.estadoCierre &&
          ["ganado", "perdido"].includes(opp.estadoCierre || "")
        ) {
          await processAutomatizaciones({
            evento: "oportunidad_cerrada",
            oportunidadId: opp.id,
            estadoCierre: opp.estadoCierre,
            stageKey: transitionResult?.newStage.key,
            stageOutcome: transitionResult?.newStage.outcome,
            stage: transitionResult?.newStage,
            motivoGanado: opp.motivoGanado,
            motivoPerdido: opp.motivoPerdido,
            userId: req.user?.id,
            tenantId: req.tenantId || "",
            pipelineId: opp.pipelineId,
            importe: opp.importe,
            probabilidad: opp.probabilidad,
          });
        }

        return opp;
      },
    );

    app.delete(
      "/api/oportunidades/:id",
      {
        schema: {
          params: {
            type: "object",
            properties: { id: { type: "string" } },
            required: ["id"],
          },
        },
      },
      async (req, res) => {
        const scopeV2 = isAuthScopeV2Enabled();
        const actor = {
          id: req.user!.id,
          role: req.user!.role,
          tenantId: req.tenantId || "",
        };
        if (scopeV2 && !canPerformScopeAction(actor, "delete")) {
          return res.code(403).send({
            error: "Solo Admin puede eliminar oportunidades",
            code: "FORBIDDEN",
          });
        }
        const conditions = [eq(oportunidades.id, (req as any).params.id)];
        if (scopeV2) {
          const scope = await resolveVisibilityScope(pool, actor);
          conditions.push(
            buildOwnerVisibilityCondition(oportunidades.propietarioId, scope),
          );
        }
        const [todel] = await db
          .select({
            id: oportunidades.id,
            propietarioId: oportunidades.propietarioId,
          })
          .from(oportunidades)
          .where(and(...conditions))
          .limit(1);
        if (!todel) return res.code(404).send({ error: "No encontrada" });
        if (!scopeV2 && !duenoOk(todel.propietarioId, req)) {
          return res.code(403).send({
            error: "Sin acceso a esta oportunidad",
            code: "FORBIDDEN",
          });
        }
        await db.delete(oportunidades).where(and(...conditions));
        return { ok: true };
      },
    );

    app.get("/api/oportunidades/export", async (req, res) => {
      const query = req.query as OportunidadesQuery;
      const conditions = [];
      if (query.q) {
        conditions.push(
          or(
            ilike(oportunidades.nombre, `%${query.q}%`),
            ilike(oportunidades.descripcion, `%${query.q}%`),
          ),
        );
      }
      if (query.stageId)
        conditions.push(eq(oportunidades.stageId, query.stageId));
      if (query.pipelineId) {
        conditions.push(eq(oportunidades.pipelineId, query.pipelineId));
      }
      if (query.empresaId) {
        conditions.push(eq(oportunidades.empresaId, query.empresaId));
      }
      if (query.propietarioId) {
        conditions.push(eq(oportunidades.propietarioId, query.propietarioId));
      }
      if (isAuthScopeV2Enabled()) {
        const actor = operationalActor(req);
        if (!canPerformScopeAction(actor, "bulk")) {
          return res.code(403).send({
            error: "Acción masiva no permitida para este rol",
            code: "FORBIDDEN",
          });
        }
        const scope = await resolveVisibilityScope(pool, actor, query);
        conditions.push(
          buildOwnerVisibilityCondition(oportunidades.propietarioId, scope),
        );
      }
      const data = await db
        .select()
        .from(oportunidades)
        .where(and(...conditions))
        .orderBy(desc(oportunidades.createdAt))
        .limit(5000);
      const rows = filtrarExport(
        "oportunidades",
        req,
        data.map((o) => ({
          ...o,
          fechaCierreEstimada: o.fechaCierreEstimada
            ? new Date(o.fechaCierreEstimada).toISOString()
            : "",
          completadoEn: o.completadoEn
            ? new Date(o.completadoEn).toISOString()
            : "",
        })),
      );
      res.header("Content-Type", "text/csv; charset=utf-8");
      res.header(
        "Content-Disposition",
        'attachment; filename="oportunidades.csv"',
      );
      return res.send(
        toCsv(
          [
            "id",
            "nombre",
            "descripcion",
            "pipelineId",
            "stageId",
            "contactoId",
            "empresaId",
            "esPrincipal",
            "propietarioId",
            "importe",
            "importeManual",
            "probabilidad",
            "fechaCierreEstimada",
            "completadoEn",
          ],
          rows,
        ),
      );
    });

    app.post("/api/oportunidades/import", async (req, res) => {
      if (!requireBulkAccess(req, res)) return;
      const rows = await readImportRows(req, res);
      if (!rows) return;
      const actor = operationalActor(req);
      const scopeV2 = isAuthScopeV2Enabled();
      let created = 0;
      const errors: string[] = [];
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        try {
          for (const field of [
            "nombre",
            "pipelineId",
            "stageId",
            "empresaId",
          ]) {
            if (!row[field]?.trim()) throw new Error(`${field} es obligatorio`);
          }
          const company = await empresaParaContacto(row.empresaId, req);
          if (!company)
            throw new Error("Empresa no encontrada o fuera de alcance");
          const [stage] = await db
            .select()
            .from(pipelineStages)
            .where(
              and(
                eq(pipelineStages.id, row.stageId),
                eq(pipelineStages.pipelineId, row.pipelineId),
              ),
            )
            .limit(1);
          if (!stage) throw new Error("La etapa no pertenece al pipeline");
          if (!stage.activo) throw new Error("La etapa está inactiva");
          if (row.contactoId) {
            const contactConditions = [
              eq(contactos.id, row.contactoId),
              eq(contactos.tenantId, actor.tenantId),
            ];
            if (scopeV2)
              contactConditions.push(...(await contactScopeConditions(req)));
            const [contact] = await db
              .select({ id: contactos.id, empresaId: contactos.empresaId })
              .from(contactos)
              .where(and(...contactConditions))
              .limit(1);
            if (!contact)
              throw new Error("Contacto no encontrado o fuera de alcance");
            if (contact.empresaId !== row.empresaId) {
              throw new Error(
                "El contacto no pertenece a la empresa seleccionada",
              );
            }
          }
          let propietarioId = actor.id;
          if (scopeV2) {
            const scopedOwner = await resolveCreateOwner(
              pool,
              actor,
              row.propietarioId || undefined,
            );
            if (!scopedOwner) {
              throw new Error(
                "Propietario inactivo, de otro tenant o fuera de alcance",
              );
            }
            propietarioId = scopedOwner;
          }
          const importe = Number(row.importe || 0);
          const probabilidad = Number(row.probabilidad || 50);
          if (!Number.isFinite(importe) || importe < 0) {
            throw new Error("importe inválido");
          }
          if (
            !Number.isFinite(probabilidad) ||
            probabilidad < 0 ||
            probabilidad > 100
          ) {
            throw new Error("probabilidad inválida");
          }
          await db.insert(oportunidades).values({
            nombre: row.nombre.trim(),
            descripcion: row.descripcion || null,
            pipelineId: row.pipelineId,
            stageId: row.stageId,
            contactoId: row.contactoId || null,
            empresaId: row.empresaId,
            esPrincipal: ["true", "1", "si", "sí"].includes(
              (row.esPrincipal || "").toLowerCase(),
            ),
            propietarioId,
            importe,
            importeManual: importe,
            probabilidad,
            fechaCierreEstimada: row.fechaCierreEstimada
              ? new Date(row.fechaCierreEstimada)
              : null,
          });
          created++;
        } catch (error: any) {
          errors.push(`Línea ${i + 2}: ${error?.message || "error"}`);
        }
      }
      return {
        created,
        updated: 0,
        errors: errors.slice(0, 50),
        totalErrors: errors.length,
      };
    });

    // Bulk Actions - Oportunidades
    app.post(
      "/api/oportunidades/bulk",
      async (
        req: FastifyRequest<{
          Body: { ids: string[]; action: string; payload: any };
        }>,
        res,
      ) => {
        const { ids, action, payload } = req.body;
        const scopeV2 = isAuthScopeV2Enabled();
        const actor = {
          id: req.user!.id,
          role: req.user!.role,
          tenantId: req.tenantId || "",
        };
        if (
          scopeV2 &&
          (!canPerformScopeAction(actor, "bulk") ||
            (action === "delete" && !canPerformScopeAction(actor, "delete")))
        ) {
          return res.code(403).send({
            error: "Acción masiva no permitida para este rol",
            code: "FORBIDDEN",
          });
        }
        if (!ids || !Array.isArray(ids) || ids.length === 0) {
          return {
            succeeded: [],
            failed: [{ id: "", error: "No IDs provided" }],
          };
        }

        const visibilityScope = scopeV2
          ? await resolveVisibilityScope(pool, actor)
          : null;
        const scopedId = (id: string) => {
          const conditions = [eq(oportunidades.id, id)];
          if (visibilityScope) {
            conditions.push(
              buildOwnerVisibilityCondition(
                oportunidades.propietarioId,
                visibilityScope,
              ),
            );
          }
          return and(...conditions);
        };
        const succeeded: string[] = [];
        const failed: { id: string; error: string }[] = [];
        const duenoDe = async (id: string) => {
          const [o] = await db
            .select({
              id: oportunidades.id,
              propietarioId: oportunidades.propietarioId,
              pipelineId: oportunidades.pipelineId,
            })
            .from(oportunidades)
            .where(scopedId(id))
            .limit(1);
          if (!o) throw new Error("No encontrado o sin acceso");
          if (!scopeV2 && !duenoOk(o.propietarioId, req)) {
            throw new Error("Sin acceso a esta oportunidad");
          }
          return o;
        };

        for (const id of ids) {
          try {
            switch (action) {
              case "delete": {
                await duenoDe(id);
                await db.delete(oportunidades).where(scopedId(id));
                break;
              }
              case "assign": {
                if (!payload?.propietarioId) {
                  throw new Error("payload.propietarioId requerido");
                }
                if (scopeV2) {
                  if (
                    !(await canAssignOwner(pool, actor, payload.propietarioId))
                  ) {
                    throw new Error("Propietario fuera de alcance");
                  }
                } else {
                  const [owner] = await db
                    .select({ id: users.id })
                    .from(users)
                    .where(eq(users.id, String(payload.propietarioId)))
                    .limit(1);
                  if (!owner) throw new Error("propietarioId inexistente");
                }
                await duenoDe(id);
                await db
                  .update(oportunidades)
                  .set({ propietarioId: payload.propietarioId })
                  .where(scopedId(id));
                break;
              }
              case "change_stage": {
                if (!payload?.stageId) {
                  throw new Error("payload.stageId requerido");
                }
                await duenoDe(id);
                await transitionOpportunityStage(
                  pool,
                  id,
                  String(payload.stageId),
                  { userId: req.user!.id },
                );
                break;
              }
              case "add_to_sequence":
                throw new Error("No implementado: add_to_sequence");
              default:
                throw new Error(`Unknown action: ${action}`);
            }
            succeeded.push(id);
          } catch (error) {
            failed.push({
              id,
              error: error instanceof Error ? error.message : "Unknown error",
            });
          }
        }

        return { succeeded, failed };
      },
    );

    // Contactos
    const CONTACTO_SORT: Record<string, any> = {
      nombre: contactos.nombre,
      email: contactos.email,
      createdAt: contactos.createdAt,
    };
    app.get(
      "/api/contactos",
      async (req: FastifyRequest<{ Querystring: ContactosQuery }>) => {
        const {
          limit = "20",
          offset = "0",
          q,
          empresaId,
          sortBy = "createdAt",
          sortDir = "desc",
          alcance,
        } = req.query;
        const conditions = [];
        if (q) {
          conditions.push(
            or(
              ilike(contactos.nombre, `%${q}%`),
              ilike(contactos.email, `%${q}%`),
            ),
          );
        }
        if (empresaId) {
          conditions.push(
            or(
              eq(contactos.empresaId, empresaId),
              sql`EXISTS (
                SELECT 1 FROM public.contact_companies AS filter_contact_company
                WHERE filter_contact_company.contact_id = contactos.id
                  AND filter_contact_company.company_id = ${empresaId}::uuid
              )`,
            ),
          );
        }
        if (isAuthScopeV2Enabled()) {
          conditions.push(...(await contactScopeConditions(req, alcance)));
        }
        const sortCol = CONTACTO_SORT[sortBy] || contactos.createdAt;
        const data = await db
          .select()
          .from(contactos)
          .where(and(...conditions))
          .orderBy(sortDir === "asc" ? asc(sortCol) : desc(sortCol))
          .limit(parseInt(limit))
          .offset(parseInt(offset));
        const [{ count: total }] = await db
          .select({ count: count() })
          .from(contactos)
          .where(and(...conditions));
        return { data, total: Number(total) };
      },
    );

    // Validación de contacto compartida create/update: nombre obligatorio,
    // email con formato válido si se provee. Nunca se acepta tenantId del cliente.
    const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    function validarContacto(body: any): string | null {
      for (const field of [
        "nombre",
        "cargo",
        "empresaId",
        "email",
        "telefono",
      ]) {
        if (
          (body._requireComplete || body[field] !== undefined) &&
          (typeof body[field] !== "string" || !body[field].trim())
        ) {
          return `${field} es obligatorio`;
        }
      }
      if (body.empresaId !== undefined && !esUUID(String(body.empresaId))) {
        return "empresaId inválido";
      }
      if (
        body.tipo !== undefined &&
        body.tipo !== null &&
        ![
          "aliado",
          "tecnico",
          "tomador_decision",
          "dueno",
          "ceo",
          "administracion",
        ].includes(body.tipo)
      ) {
        return "tipo inválido";
      }
      if (body.telefono !== undefined && body.telefono !== null) {
        const telefono = String(body.telefono)
          .trim()
          .replace(/[()\s-]/g, "");
        if (!/^\+?[0-9]{3,50}$/.test(telefono)) {
          return "Teléfono inválido";
        }
      }
      if (body.nombre !== undefined) {
        const nombre = String(body.nombre ?? "").trim();
        if (!nombre) return "El nombre es obligatorio";
        if (nombre.length > 200) return "El nombre supera 200 caracteres";
      } else if (body._requireNombre) {
        return "El nombre es obligatorio";
      }
      if (
        body.email !== undefined &&
        body.email !== null &&
        String(body.email).trim() !== ""
      ) {
        if (!EMAIL_RE.test(String(body.email).trim())) return "Email inválido";
      }
      return null;
    }

    async function empresaParaContacto(empresaId: string, req: FastifyRequest) {
      const actor = operationalActor(req);
      const conditions = [
        eq(companies.id, empresaId),
        eq(companies.tenantId, actor.tenantId),
      ];
      if (isAuthScopeV2Enabled()) {
        const scope = await resolveVisibilityScope(pool, actor);
        conditions.push(
          buildOwnerVisibilityCondition(companies.propietarioId, scope),
        );
      }
      const [company] = await db
        .select()
        .from(companies)
        .where(and(...conditions))
        .limit(1);
      return company;
    }

    async function createCommercialContact(
      req: FastifyRequest,
      input: Record<string, any>,
    ): Promise<{
      status: number;
      body: any;
      contacto?: typeof contactos.$inferSelect;
    }> {
      const { custom: customInput, ...rawBody } = input;
      const rest = stripReadonly(rawBody);
      delete (rest as any).tenantId;
      const validationError = validarContacto({
        ...rest,
        _requireComplete: true,
      });
      if (validationError) {
        return { status: 400, body: { error: validationError } };
      }
      rest.nombre = rest.nombre.trim();
      rest.email = rest.email.trim().toLowerCase();
      rest.telefono = rest.telefono.trim().replace(/[()\s-]/g, "");
      const company = await empresaParaContacto(rest.empresaId, req);
      if (!company) {
        return { status: 404, body: { error: "Empresa no encontrada" } };
      }
      let propietarioId = req.user!.id;
      if (isAuthScopeV2Enabled()) {
        const scopedOwner = await resolveCreateOwner(
          pool,
          operationalActor(req),
          rest.propietarioId,
        );
        if (!scopedOwner) {
          return {
            status: 403,
            body: {
              error: "Propietario fuera de alcance o acción no permitida",
              code: "FORBIDDEN",
            },
          };
        }
        propietarioId = scopedOwner;
      }
      const { custom, errors } = await sanitizeCustom("contacto", customInput);
      if (errors.length) {
        return { status: 400, body: { error: errors.join("; ") } };
      }
      const contacto = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(contactos)
          .values({
            ...rest,
            nombre: rest.nombre,
            cargo: rest.cargo,
            empresaId: rest.empresaId,
            email: rest.email,
            telefono: rest.telefono,
            empresa: rest.empresa === undefined ? company.nombre : rest.empresa,
            propietarioId,
            custom,
            tenantId: req.tenantId ?? "default",
          })
          .returning();
        await tx
          .insert(contactCompanies)
          .values({ contactId: created.id, companyId: company.id })
          .onConflictDoNothing();
        return created;
      });
      return { status: 201, body: contacto, contacto };
    }

    app.post("/api/contactos", async (req, res) => {
      const created = await createCommercialContact(req, req.body as any);
      if (created.status !== 201) {
        return res.code(created.status).send(created.body);
      }
      const contacto = created.contacto!;
      emitEvent("contacto.creado", {
        id: contacto.id,
        nombre: contacto.nombre,
        email: contacto.email,
      }).catch(() => {});
      processAutomatizaciones({
        evento: "contacto_created",
        contactoId: contacto.id,
        nombre: contacto.nombre,
        email: contacto.email,
        userId: req.user?.id,
        tenantId: req.tenantId || "",
      }).catch((err) =>
        console.error("automatizaciones contacto_created:", err),
      );
      return res.code(201).send(contacto);
    });

    app.put(
      "/api/contactos/:id",
      async (
        req: FastifyRequest<{
          Params: ContactoParams;
          Body: Record<string, any>;
        }>,
        res,
      ) => {
        const { custom: customInput, ...rawBody } = req.body;
        const body = stripReadonly(rawBody);
        delete (body as any).tenantId;
        const scopeV2 = isAuthScopeV2Enabled();
        const actor = operationalActor(req);
        if (scopeV2 && !canPerformScopeAction(actor, "update")) {
          return res.code(403).send({
            error: "Acción no permitida para este rol",
            code: "FORBIDDEN",
          });
        }
        const errUpd = validarContacto(body);
        if (errUpd) return res.code(400).send({ error: errUpd });
        if (
          body.propietarioId !== undefined &&
          !esUUID(String(body.propietarioId))
        ) {
          return res.code(400).send({ error: "propietarioId inválido" });
        }
        const conditions = [eq(contactos.id, req.params.id)];
        if (scopeV2) {
          conditions.push(...(await contactScopeConditions(req)));
        } else {
          conditions.push(eq(contactos.tenantId, actor.tenantId || "default"));
        }
        const [current] = await db
          .select()
          .from(contactos)
          .where(and(...conditions))
          .limit(1);
        if (!current) return res.code(404).send({ error: "No encontrado" });
        if (
          scopeV2 &&
          body.propietarioId !== undefined &&
          !(await canAssignOwner(pool, actor, body.propietarioId))
        ) {
          return res.code(403).send({
            error: "Propietario fuera de alcance",
            code: "FORBIDDEN",
          });
        }
        let linkedCompany: typeof companies.$inferSelect | undefined;
        if (body.empresaId !== undefined) {
          linkedCompany = await empresaParaContacto(body.empresaId, req);
          if (!linkedCompany) {
            return res.code(404).send({ error: "Empresa no encontrada" });
          }
          if (body.empresa === undefined) body.empresa = linkedCompany.nombre;
        }
        if (typeof body.nombre === "string") body.nombre = body.nombre.trim();
        if (typeof body.email === "string")
          body.email = body.email.trim().toLowerCase();
        if (typeof body.telefono === "string")
          body.telefono = body.telefono.trim().replace(/[()\s-]/g, "");
        let custom = current.custom as Record<string, unknown>;
        if (customInput !== undefined) {
          const r = await sanitizeCustom("contacto", customInput);
          if (r.errors.length)
            return res.code(400).send({ error: r.errors.join("; ") });
          custom = { ...(current.custom as object), ...r.custom };
        }
        const contacto = await db.transaction(async (tx) => {
          const [updated] = await tx
            .update(contactos)
            .set({
              ...body,
              tenantId:
                scopeV2 && !current.tenantId
                  ? actor.tenantId
                  : current.tenantId,
              custom,
              updatedAt: new Date(),
            })
            .where(and(...conditions))
            .returning();
          if (updated && linkedCompany) {
            await tx
              .insert(contactCompanies)
              .values({ contactId: updated.id, companyId: linkedCompany.id })
              .onConflictDoNothing();
          }
          return updated;
        });
        if (!contacto) return res.code(404).send({ error: "No encontrado" });
        return contacto;
      },
    );

    app.delete(
      "/api/contactos/:id",
      async (req: FastifyRequest<{ Params: ContactoParams }>, res) => {
        const scopeV2 = isAuthScopeV2Enabled();
        const actor = operationalActor(req);
        if (scopeV2 && !canPerformScopeAction(actor, "delete")) {
          return res.code(403).send({
            error: "Acción no permitida para este rol",
            code: "FORBIDDEN",
          });
        }
        const conditions = [eq(contactos.id, req.params.id)];
        if (scopeV2) conditions.push(...(await contactScopeConditions(req)));
        const deleted = await db
          .delete(contactos)
          .where(and(...conditions))
          .returning({ id: contactos.id });
        if (scopeV2 && !deleted.length) {
          return res.code(404).send({ error: "No encontrado" });
        }
        return { ok: true };
      },
    );

    app.get("/api/contactos/export", async (req, res) => {
      const conditions = [];
      if (isAuthScopeV2Enabled()) {
        const actor = operationalActor(req);
        if (!canPerformScopeAction(actor, "bulk")) {
          return res.code(403).send({
            error: "Acción masiva no permitida para este rol",
            code: "FORBIDDEN",
          });
        }
        conditions.push(...(await contactScopeConditions(req, req.query)));
      }
      const data = await db
        .select()
        .from(contactos)
        .where(and(...conditions))
        .orderBy(desc(contactos.createdAt))
        .limit(5000);
      res.header("Content-Type", "text/csv; charset=utf-8");
      res.header("Content-Disposition", 'attachment; filename="contactos.csv"');
      return res.send(
        toCsv(
          [
            "nombre",
            "email",
            "telefono",
            "empresa",
            "empresaId",
            "cargo",
            "rol",
            "ubicacion",
            "tipo",
            "propietarioId",
          ],
          filtrarExport("contactos", req, data),
        ),
      );
    });

    app.post("/api/contactos/import", async (req, res) => {
      let file: any;
      try {
        file = await (req as any).file();
      } catch {
        return res
          .code(400)
          .send({ error: "Archivo requerido (campo file, multipart)" });
      }
      if (!file)
        return res.code(400).send({ error: "Archivo requerido (campo file)" });
      const { rows } = parseCsv((await file.toBuffer()).toString("utf8"));
      if (rows.length === 0)
        return res.code(400).send({ error: "CSV vacío o sin cabeceras" });
      if (rows.length > 5000)
        return res.code(400).send({ error: "Máximo 5000 filas" });
      let created = 0,
        updated = 0;
      const errors: string[] = [];
      const scopeV2 = isAuthScopeV2Enabled();
      const actor = operationalActor(req);
      if (scopeV2 && !canPerformScopeAction(actor, "bulk")) {
        return res.code(403).send({
          error: "Acción masiva no permitida para este rol",
          code: "FORBIDDEN",
        });
      }
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const line = i + 2;
        try {
          const email = r.email?.trim().toLowerCase();
          const input: Record<string, any> = {
            nombre: r.nombre,
            cargo: r.cargo,
            empresaId: r.empresaId || undefined,
            email,
            telefono: r.telefono,
            empresa: r.empresa || undefined,
            propietarioId: r.propietarioId || undefined,
            rol: r.rol || null,
            ubicacion: r.ubicacion || null,
            tipo: r.tipo || null,
          };
          if (email) {
            const existingConditions = [eq(contactos.email, email)];
            if (scopeV2) {
              existingConditions.push(...(await contactScopeConditions(req)));
            }
            const [ex] = await db
              .select()
              .from(contactos)
              .where(and(...existingConditions))
              .limit(1);
            if (ex) {
              if (scopeV2 && !canPerformScopeAction(actor, "update")) {
                throw new Error("Acción no permitida para este rol");
              }
              const validationError = validarContacto(input);
              if (validationError) throw new Error(validationError);
              let linkedCompany: typeof companies.$inferSelect | undefined;
              if (input.empresaId !== undefined) {
                linkedCompany = await empresaParaContacto(input.empresaId, req);
                if (!linkedCompany) throw new Error("Empresa no encontrada");
                if (input.empresa === undefined) {
                  input.empresa = linkedCompany.nombre;
                }
              }
              if (
                scopeV2 &&
                input.propietarioId !== undefined &&
                !(await canAssignOwner(pool, actor, input.propietarioId))
              ) {
                throw new Error("Propietario fuera de alcance");
              }
              await db.transaction(async (tx) => {
                await tx
                  .update(contactos)
                  .set({
                    nombre: input.nombre.trim(),
                    telefono: input.telefono
                      ? input.telefono.trim().replace(/[()\s-]/g, "")
                      : null,
                    empresa: input.empresa ?? ex.empresa,
                    empresaId: linkedCompany?.id ?? ex.empresaId,
                    propietarioId: input.propietarioId ?? ex.propietarioId,
                    cargo: input.cargo || null,
                    rol: input.rol,
                    ubicacion: input.ubicacion,
                    tipo: input.tipo,
                    updatedAt: new Date(),
                  })
                  .where(and(...existingConditions, eq(contactos.id, ex.id)));
                if (linkedCompany) {
                  await tx
                    .insert(contactCompanies)
                    .values({ contactId: ex.id, companyId: linkedCompany.id })
                    .onConflictDoNothing();
                }
              });
              updated++;
              continue;
            }
          }
          const result = await createCommercialContact(req, input);
          if (result.status !== 201) {
            throw new Error(result.body.error || "No se pudo crear");
          }
          created++;
        } catch (e: any) {
          errors.push(`Línea ${line}: ${e?.message || "error"}`);
        }
      }
      return {
        created,
        updated,
        errors: errors.slice(0, 50),
        totalErrors: errors.length,
      };
    });

    // Bulk Actions - Contactos
    app.post(
      "/api/contactos/bulk",
      async (
        req: FastifyRequest<{
          Body: { ids: string[]; action: string; payload: any };
        }>,
        res,
      ) => {
        const { ids, action, payload } = req.body;
        if (!ids || !Array.isArray(ids) || ids.length === 0) {
          return {
            succeeded: [],
            failed: [{ id: "", error: "No IDs provided" }],
          };
        }

        const succeeded: string[] = [];
        const failed: { id: string; error: string }[] = [];
        const scopeV2 = isAuthScopeV2Enabled();
        const actor = operationalActor(req);
        if (scopeV2) {
          const actionCapability: "delete" | "assign" | "bulk" =
            action === "delete"
              ? "delete"
              : action === "assign"
                ? "assign"
                : "bulk";
          if (
            !canPerformScopeAction(actor, "bulk") ||
            !canPerformScopeAction(actor, actionCapability)
          ) {
            return res.code(403).send({
              error: "Acción bulk no permitida para este rol",
              code: "FORBIDDEN",
            });
          }
        }
        const scopeConditions = scopeV2
          ? await contactScopeConditions(req)
          : [eq(contactos.tenantId, actor.tenantId || "default")];
        const inScope = (id: string) =>
          and(eq(contactos.id, id), ...scopeConditions);

        for (const id of ids) {
          try {
            switch (action) {
              case "delete": {
                const rows = await db
                  .delete(contactos)
                  .where(inScope(id))
                  .returning({ id: contactos.id });
                if (!rows.length) throw new Error("No encontrado o sin acceso");
                break;
              }
              case "assign": {
                const ownerId = payload?.propietarioId ?? payload?.assignedTo;
                if (ownerId === undefined) {
                  throw new Error("payload.propietarioId requerido");
                }
                if (scopeV2 && !(await canAssignOwner(pool, actor, ownerId))) {
                  throw new Error("Propietario fuera de alcance");
                }
                const existing = await db
                  .select({ custom: contactos.custom })
                  .from(contactos)
                  .where(inScope(id))
                  .limit(1);
                if (!existing.length)
                  throw new Error("No encontrado o sin acceso");
                const currentCustom = existing[0]?.custom || {};
                await db
                  .update(contactos)
                  .set({
                    propietarioId: ownerId,
                    custom: {
                      ...currentCustom,
                      assignedTo: ownerId,
                    },
                    updatedAt: new Date(),
                  })
                  .where(inScope(id));
                break;
              }
              case "add_to_sequence":
                throw new Error("No implementado: add_to_sequence");
              default:
                throw new Error(`Unknown action: ${action}`);
            }
            succeeded.push(id);
          } catch (error) {
            failed.push({
              id,
              error: error instanceof Error ? error.message : "Unknown error",
            });
          }
        }

        return { succeeded, failed };
      },
    );

    // Presupuestos / cotizaciones
    // Descuento = % (0-100) fijo en UI; impuestos = 16% fijo no modificable.
    const PRESUPUESTO_ESTADOS = [
      "borrador",
      "enviado",
      "aceptado",
      "rechazado",
      "vencido",
    ];
    const IVA = 0.16;
    function totalesPresupuesto(
      items: any[],
      descuentoPct = 0,
      aplicaIva = false,
    ) {
      const subtotal = (items || []).reduce(
        (a, it) =>
          a +
          Math.max(0, Number(it.cantidad) || 0) *
            Math.max(0, Number(it.precio) || 0),
        0,
      );
      const pct = Math.min(100, Math.max(0, Number(descuentoPct) || 0));
      const descMonto = (subtotal * pct) / 100;
      const impuestos = aplicaIva
        ? Math.round((subtotal - descMonto) * IVA)
        : 0;
      const total = Math.max(0, Math.round(subtotal - descMonto + impuestos));
      return {
        subtotal: Math.round(subtotal),
        descuentoPct: pct,
        impuestos,
        total,
      };
    }

    // Regla T009: presupuestos.es_vigente identifica la única cotización aceptada
    // vigente. importe_manual conserva la captura del usuario; importe es la
    // proyección consumida por CRM/reportes y se sincroniza en la misma transacción.
    async function synchronizeOpportunityValue(tx: any, opportunityId: string) {
      const [current] = await tx
        .select({ total: presupuestos.total })
        .from(presupuestos)
        .where(
          and(
            eq(presupuestos.oportunidadId, opportunityId),
            eq(presupuestos.esVigente, true),
          ),
        )
        .limit(1);
      await tx
        .update(oportunidades)
        .set({
          importe: current
            ? current.total
            : sql`${oportunidades.importeManual}`,
          updatedAt: new Date(),
        })
        .where(eq(oportunidades.id, opportunityId));
    }

    app.get(
      "/api/presupuestos",
      async (
        req: FastifyRequest<{
          Querystring: {
            oportunidadId?: string;
            empresaId?: string;
            estado?: string;
            limit?: string;
          };
        }>,
      ) => {
        const { oportunidadId, empresaId, estado, limit = "50" } = req.query;
        const conditions = [];
        if (oportunidadId)
          conditions.push(eq(presupuestos.oportunidadId, oportunidadId));
        if (empresaId) conditions.push(eq(presupuestos.empresaId, empresaId));
        if (estado) conditions.push(eq(presupuestos.estado, estado));
        if (isAuthScopeV2Enabled()) {
          const actor = {
            id: req.user!.id,
            role: req.user!.role,
            tenantId: req.tenantId || "",
          };
          const scope = await resolveVisibilityScope(pool, actor);
          conditions.push(
            buildPresupuestoVisibilityCondition(
              presupuestos.oportunidadId,
              scope,
              canPerformScopeAction(actor, "read_unassigned"),
            ),
          );
        }
        return db
          .select()
          .from(presupuestos)
          .where(and(...conditions))
          .orderBy(desc(presupuestos.createdAt))
          .limit(parseInt(limit));
      },
    );

    app.get("/api/presupuestos/:id", async (req, res) => {
      const conditions = [eq(presupuestos.id, (req as any).params.id)];
      if (isAuthScopeV2Enabled()) {
        const actor = {
          id: req.user!.id,
          role: req.user!.role,
          tenantId: req.tenantId || "",
        };
        const scope = await resolveVisibilityScope(pool, actor);
        conditions.push(
          buildPresupuestoVisibilityCondition(
            presupuestos.oportunidadId,
            scope,
            canPerformScopeAction(actor, "read_unassigned"),
          ),
        );
      }
      const [p] = await db
        .select()
        .from(presupuestos)
        .where(and(...conditions))
        .limit(1);
      if (!p) return res.code(404).send({ error: "No encontrado" });
      const scopeV2 = isAuthScopeV2Enabled();
      const canReadLegacyRelations =
        !scopeV2 ||
        canPerformScopeAction(
          {
            id: req.user!.id,
            role: req.user!.role,
            tenantId: req.tenantId || "",
          },
          "read_unassigned",
        );
      const [opp] = p.oportunidadId
        ? await db
            .select({ id: oportunidades.id, nombre: oportunidades.nombre })
            .from(oportunidades)
            .where(eq(oportunidades.id, p.oportunidadId))
            .limit(1)
        : [];
      const [ct] =
        p.contactoId && canReadLegacyRelations
          ? await db
              .select({ id: contactos.id, nombre: contactos.nombre })
              .from(contactos)
              .where(
                and(
                  eq(contactos.id, p.contactoId),
                  scopeV2
                    ? eq(contactos.tenantId, req.tenantId || "")
                    : undefined,
                ),
              )
              .limit(1)
          : [];
      const [emp] =
        p.empresaId && canReadLegacyRelations
          ? await db
              .select({ id: companies.id, nombre: companies.nombre })
              .from(companies)
              .where(eq(companies.id, p.empresaId))
              .limit(1)
          : [];
      return {
        ...p,
        oportunidad: opp || null,
        contacto: ct || null,
        empresa: emp || null,
      };
    });

    app.post("/api/presupuestos", async (req, res) => {
      const body = req.body as {
        oportunidadId?: string;
        contactoId?: string;
        empresaId?: string;
        items?: Array<{
          descripcion?: string;
          cantidad?: number;
          precio?: number;
          productoId?: string;
        }>;
        descuento?: number;
        impuestos?: number;
        aplicaIva?: boolean;
        estado?: string;
        validez?: string;
        notas?: string;
      };
      if (
        typeof body.oportunidadId !== "string" ||
        !body.oportunidadId.trim()
      ) {
        return res.code(400).send({
          error: "oportunidadId es obligatorio",
          code: "OPPORTUNITY_REQUIRED",
        });
      }
      if (!esUUID(body.oportunidadId)) {
        return res.code(404).send({ error: "Oportunidad no encontrada" });
      }
      const actor = {
        id: req.user!.id,
        role: req.user!.role,
        tenantId: req.tenantId || "",
      };
      const scopeV2 = isAuthScopeV2Enabled();
      if (scopeV2 && !canPerformScopeAction(actor, "create")) {
        return res.code(403).send({
          error: "Acción no permitida para este rol",
          code: "FORBIDDEN",
        });
      }
      const parentConditions = [eq(oportunidades.id, body.oportunidadId)];
      if (scopeV2) {
        const scope = await resolveVisibilityScope(pool, actor);
        parentConditions.push(
          buildOwnerVisibilityCondition(oportunidades.propietarioId, scope),
        );
      }
      const [parent] = await db
        .select({
          id: oportunidades.id,
          empresaId: oportunidades.empresaId,
          contactoId: oportunidades.contactoId,
        })
        .from(oportunidades)
        .where(and(...parentConditions))
        .limit(1);
      if (!parent) {
        return res.code(404).send({ error: "Oportunidad no encontrada" });
      }
      if (!parent.empresaId) {
        return res.code(409).send({
          error: "La oportunidad debe tener empresa antes de cotizar",
          code: "PARENT_RELATION_CONFLICT",
        });
      }
      if (
        (body.empresaId && body.empresaId !== parent.empresaId) ||
        (body.contactoId && body.contactoId !== parent.contactoId)
      ) {
        return res.code(400).send({
          error:
            "La cotización debe heredar empresa y contacto de la oportunidad",
          code: "RELATION_CONFLICT",
        });
      }
      const [parentCompany] = await db
        .select({ id: companies.id })
        .from(companies)
        .where(
          and(
            eq(companies.id, parent.empresaId),
            eq(companies.tenantId, actor.tenantId),
          ),
        )
        .limit(1);
      if (!parentCompany) {
        return res.code(404).send({ error: "Empresa no encontrada" });
      }
      if (parent.contactoId) {
        const [parentContact] = await db
          .select({ id: contactos.id })
          .from(contactos)
          .where(
            and(
              eq(contactos.id, parent.contactoId),
              eq(contactos.tenantId, actor.tenantId),
            ),
          )
          .limit(1);
        if (!parentContact) {
          return res.code(404).send({ error: "Contacto no encontrado" });
        }
      }
      const items = (body.items || []).map((it) => ({
        descripcion: String(it.descripcion || "Concepto"),
        cantidad: Math.max(0, Number(it.cantidad) || 0),
        precio: Math.max(0, Number(it.precio) || 0),
        productoId: it.productoId || null,
      }));
      if (body.estado && !PRESUPUESTO_ESTADOS.includes(body.estado)) {
        return res.code(400).send({
          error: `estado debe ser uno de: ${PRESUPUESTO_ESTADOS.join(", ")}`,
        });
      }
      const calc = totalesPresupuesto(
        items,
        body.descuento,
        body.aplicaIva ?? false,
      );
      const p = await db.transaction(async (tx) => {
        const nextEstado = body.estado || "borrador";
        if (nextEstado === "aceptado") {
          // Aceptar una cotización nueva sustituye explícitamente a la anterior:
          // queda enviada (histórico), nunca hay dos fuentes vigentes.
          await tx
            .update(presupuestos)
            .set({ estado: "enviado", esVigente: false, updatedAt: new Date() })
            .where(
              and(
                eq(presupuestos.oportunidadId, parent.id),
                eq(presupuestos.estado, "aceptado"),
              ),
            );
        }
        const year = new Date().getFullYear();
        await tx.execute(sql`
          CREATE SEQUENCE IF NOT EXISTS presupuestos_folio_seq_${sql.raw(year.toString())} START 1
        `);
        // Adopta folios históricos: la secuencia puede existir pero quedar
        // detrás del máximo persistido tras restores/cargas externas.
        await tx.execute(sql`
          SELECT setval(
            ${`presupuestos_folio_seq_${year}`}::regclass,
            COALESCE((
              SELECT MAX(substring(folio from '[0-9]+$')::int)
              FROM presupuestos WHERE folio LIKE ${`COT-${year}-%`}
            ), 0) + 1,
            false
          )
        `);
        const [{ nextval: seqNum }] = await tx
          .select({
            nextval: sql`nextval('presupuestos_folio_seq_${sql.raw(year.toString())}')`,
          })
          .from(sql`generate_series(1,1)`);
        const folio = `COT-${year}-${String(Number(seqNum)).padStart(4, "0")}`;
        const [created] = await tx
          .insert(presupuestos)
          .values({
            folio,
            oportunidadId: parent.id,
            contactoId: parent.contactoId,
            empresaId: parent.empresaId,
            items,
            subtotal: calc.subtotal,
            descuento: calc.descuentoPct,
            impuestos: calc.impuestos,
            aplicaIva: body.aplicaIva ?? false,
            total: calc.total,
            estado: nextEstado,
            esVigente: nextEstado === "aceptado",
            validez: body.validez ? new Date(body.validez) : null,
            notas: body.notas || null,
          })
          .returning();
        await synchronizeOpportunityValue(tx, parent.id);
        return created;
      });
      return res.code(201).send(p);
    });

    app.put("/api/presupuestos/:id", async (req, res) => {
      const raw = stripReadonly(req.body as Record<string, any>);
      delete raw.folio;
      delete raw.esVigente;
      const scopeV2 = isAuthScopeV2Enabled();
      const actor = {
        id: req.user!.id,
        role: req.user!.role,
        tenantId: req.tenantId || "",
      };
      if (scopeV2 && !canPerformScopeAction(actor, "update")) {
        return res.code(403).send({
          error: "Acción no permitida para este rol",
          code: "FORBIDDEN",
        });
      }
      const visibilityScope = scopeV2
        ? await resolveVisibilityScope(pool, actor)
        : null;
      if (raw.estado && !PRESUPUESTO_ESTADOS.includes(raw.estado)) {
        return res.code(400).send({
          error: `estado debe ser uno de: ${PRESUPUESTO_ESTADOS.join(", ")}`,
        });
      }
      const currentConditions = [eq(presupuestos.id, (req as any).params.id)];
      if (visibilityScope) {
        currentConditions.push(
          buildPresupuestoVisibilityCondition(
            presupuestos.oportunidadId,
            visibilityScope,
            canPerformScopeAction(actor, "read_unassigned"),
          ),
        );
      }
      const [current] = await db
        .select()
        .from(presupuestos)
        .where(and(...currentConditions))
        .limit(1);
      if (!current) return res.code(404).send({ error: "No encontrado" });
      const currentParentId = current.oportunidadId;
      if (currentParentId) {
        const [parent] = await db
          .select({
            id: oportunidades.id,
            empresaId: oportunidades.empresaId,
            contactoId: oportunidades.contactoId,
            companyTenantId: companies.tenantId,
            contactTenantId: contactos.tenantId,
          })
          .from(oportunidades)
          .leftJoin(companies, eq(companies.id, oportunidades.empresaId))
          .leftJoin(contactos, eq(contactos.id, oportunidades.contactoId))
          .where(eq(oportunidades.id, currentParentId))
          .limit(1);
        if (!parent) {
          return res.code(404).send({ error: "Oportunidad no encontrada" });
        }
        if (actor.role !== "superadmin") {
          const companyMismatch =
            parent.empresaId && parent.companyTenantId !== actor.tenantId;
          const contactMismatch =
            parent.contactoId && parent.contactTenantId !== actor.tenantId;
          const hasTenantEvidence =
            (parent.empresaId && parent.companyTenantId === actor.tenantId) ||
            (parent.contactoId && parent.contactTenantId === actor.tenantId);
          if (
            companyMismatch ||
            contactMismatch ||
            (!hasTenantEvidence &&
              scopeV2 &&
              !canPerformScopeAction(actor, "read_unassigned"))
          ) {
            return res.code(404).send({ error: "Oportunidad no encontrada" });
          }
        }
        const contradictory =
          (raw.oportunidadId !== undefined &&
            raw.oportunidadId !== parent.id) ||
          (raw.empresaId !== undefined && raw.empresaId !== parent.empresaId) ||
          (raw.contactoId !== undefined &&
            (raw.contactoId || null) !== parent.contactoId);
        if (contradictory) {
          return res.code(400).send({
            error:
              "La cotización debe conservar la oportunidad y heredar su empresa/contacto",
            code: "RELATION_CONFLICT",
          });
        }
        raw.oportunidadId = parent.id;
        raw.empresaId = parent.empresaId;
        raw.contactoId = parent.contactoId;
      }
      if (visibilityScope && raw.oportunidadId !== undefined) {
        if (raw.oportunidadId) {
          if (!esUUID(raw.oportunidadId)) {
            return res.code(404).send({ error: "Oportunidad no encontrada" });
          }
          const [parent] = await db
            .select({ id: oportunidades.id })
            .from(oportunidades)
            .where(
              and(
                eq(oportunidades.id, raw.oportunidadId),
                buildOwnerVisibilityCondition(
                  oportunidades.propietarioId,
                  visibilityScope,
                ),
              ),
            )
            .limit(1);
          if (!parent) {
            return res.code(404).send({ error: "Oportunidad no encontrada" });
          }
        } else if (!canPerformScopeAction(actor, "read_unassigned")) {
          return res.code(403).send({
            error: "Cotización sin oportunidad: solo Admin",
            code: "FORBIDDEN",
          });
        }
      }
      const items =
        raw.items !== undefined
          ? (raw.items as any[]).map((it) => ({
              descripcion: String(it.descripcion || "Concepto"),
              cantidad: Math.max(0, Number(it.cantidad) || 0),
              precio: Math.max(0, Number(it.precio) || 0),
              productoId: it.productoId || null,
            }))
          : (current.items as any[]);
      const aplicaIva =
        raw.aplicaIva !== undefined
          ? Boolean(raw.aplicaIva)
          : Boolean(current.aplicaIva);
      const calc = totalesPresupuesto(
        items,
        raw.descuento !== undefined ? raw.descuento : current.descuento,
        aplicaIva,
      );
      const nextEstado = raw.estado !== undefined ? raw.estado : current.estado;
      const p = await db.transaction(async (tx) => {
        if (nextEstado === "aceptado" && currentParentId) {
          await tx
            .update(presupuestos)
            .set({ estado: "enviado", esVigente: false, updatedAt: new Date() })
            .where(
              and(
                eq(presupuestos.oportunidadId, currentParentId!),
                eq(presupuestos.estado, "aceptado"),
                ne(presupuestos.id, current.id),
              ),
            );
        }
        const [updated] = await tx
          .update(presupuestos)
          .set({
            ...raw,
            items,
            subtotal: calc.subtotal,
            total: calc.total,
            descuento: calc.descuentoPct,
            impuestos: calc.impuestos,
            aplicaIva,
            estado: nextEstado,
            esVigente: nextEstado === "aceptado",
            validez:
              raw.validez !== undefined
                ? raw.validez
                  ? new Date(raw.validez)
                  : null
                : current.validez,
            updatedAt: new Date(),
          })
          .where(and(...currentConditions))
          .returning();
        if (currentParentId) {
          await synchronizeOpportunityValue(tx, currentParentId);
        }
        return updated;
      });
      return p;
    });

    app.delete("/api/presupuestos/:id", async (req, res) => {
      const scopeV2 = isAuthScopeV2Enabled();
      const actor = {
        id: req.user!.id,
        role: req.user!.role,
        tenantId: req.tenantId || "",
      };
      if (scopeV2 && !canPerformScopeAction(actor, "delete")) {
        return res.code(403).send({
          error: "Solo Admin puede eliminar cotizaciones",
          code: "FORBIDDEN",
        });
      }
      const conditions = [eq(presupuestos.id, (req as any).params.id)];
      if (scopeV2) {
        const scope = await resolveVisibilityScope(pool, actor);
        conditions.push(
          buildPresupuestoVisibilityCondition(
            presupuestos.oportunidadId,
            scope,
            canPerformScopeAction(actor, "read_unassigned"),
          ),
        );
      }
      const deleted = await db.transaction(async (tx) => {
        const rows = await tx
          .delete(presupuestos)
          .where(and(...conditions))
          .returning({
            id: presupuestos.id,
            oportunidadId: presupuestos.oportunidadId,
          });
        if (rows[0]?.oportunidadId) {
          await synchronizeOpportunityValue(tx, rows[0].oportunidadId);
        }
        return rows;
      });
      if (scopeV2 && !deleted.length) {
        return res.code(404).send({ error: "No encontrado" });
      }
      return { ok: true };
    });

    // Empresas
    const COMPANY_SORT: Record<string, any> = {
      nombre: companies.nombre,
      createdAt: companies.createdAt,
    };
    app.get(
      "/api/companies",
      async (req: FastifyRequest<{ Querystring: CompaniesQuery }>) => {
        const {
          limit = "20",
          offset = "0",
          q,
          sortBy = "createdAt",
          sortDir = "desc",
          alcance,
        } = req.query;
        const conditions = [];
        if (q) {
          conditions.push(
            or(
              ilike(companies.nombre, `%${q}%`),
              ilike(companies.dominio, `%${q}%`),
            ),
          );
        }
        if (isAuthScopeV2Enabled()) {
          conditions.push(...(await companyScopeConditions(req, alcance)));
        }
        const sortCol = COMPANY_SORT[sortBy] || companies.createdAt;
        const data = await db
          .select()
          .from(companies)
          .where(and(...conditions))
          .orderBy(sortDir === "asc" ? asc(sortCol) : desc(sortCol))
          .limit(parseInt(limit))
          .offset(parseInt(offset));
        const [{ count: total }] = await db
          .select({ count: count() })
          .from(companies)
          .where(and(...conditions));
        return { data, total: Number(total) };
      },
    );

    async function createCommercialCompany(
      req: FastifyRequest,
      input: Record<string, any>,
    ): Promise<{
      status: number;
      body: any;
      company?: typeof companies.$inferSelect;
    }> {
      const { custom: customInput, ...rest } = input;
      delete (rest as any).tenantId;
      if (typeof rest.nombre !== "string" || !rest.nombre.trim()) {
        return { status: 400, body: { error: "nombre es obligatorio" } };
      }
      rest.nombre = rest.nombre.trim();
      const overrides = await catalogExtrasByField((req as any).tenantId);
      const invalidCatalog = findInvalidCompanyCatalogValue(
        rest,
        undefined,
        overrides.extras,
        overrides.excluded,
      );
      if (invalidCatalog) {
        return {
          status: 400,
          body: {
            error: `Valor inválido para ${invalidCatalog.field}`,
            code: "CATALOG_VALUE_INVALID",
            field: invalidCatalog.field,
          },
        };
      }
      normalizeCompanyCatalogValues(rest);
      let propietarioId = req.user!.id;
      if (isAuthScopeV2Enabled()) {
        const scopedOwner = await resolveCreateOwner(
          pool,
          operationalActor(req),
          rest.propietarioId,
        );
        if (!scopedOwner) {
          return {
            status: 403,
            body: {
              error: "Propietario fuera de alcance o acción no permitida",
              code: "FORBIDDEN",
            },
          };
        }
        propietarioId = scopedOwner;
      }
      const { custom, errors } = await sanitizeCustom("empresa", customInput);
      if (errors.length) {
        return { status: 400, body: { error: errors.join("; ") } };
      }
      const [company] = await db
        .insert(companies)
        .values({
          ...rest,
          nombre: rest.nombre,
          propietarioId,
          tenantId: req.tenantId ?? "default",
          custom,
        })
        .returning();
      return { status: 201, body: company, company };
    }

    app.post("/api/companies", async (req, res) => {
      const created = await createCommercialCompany(req, req.body as any);
      return res.code(created.status).send(created.body);
    });

    app.get(
      "/api/companies/:id",
      async (req: FastifyRequest<{ Params: CompanyParams }>, res) => {
        const conditions = [eq(companies.id, req.params.id)];
        if (isAuthScopeV2Enabled()) {
          conditions.push(...(await companyScopeConditions(req)));
        }
        const [company] = await db
          .select()
          .from(companies)
          .where(and(...conditions))
          .limit(1);
        if (!company) return res.code(404).send({ error: "No encontrada" });
        const memberConditions = [
          eq(contactCompanies.companyId, req.params.id),
        ];
        if (isAuthScopeV2Enabled()) {
          memberConditions.push(...(await contactScopeConditions(req)));
        }
        const members = await db
          .select({ contacto: contactos })
          .from(contactCompanies)
          .innerJoin(contactos, eq(contactCompanies.contactId, contactos.id))
          .where(and(...memberConditions));
        const opportunityConditions = [eq(oportunidades.empresaId, company.id)];
        const quoteConditions = [eq(presupuestos.empresaId, company.id)];
        if (isAuthScopeV2Enabled()) {
          const actor = operationalActor(req);
          const scope = await resolveVisibilityScope(pool, actor);
          opportunityConditions.push(
            buildOwnerVisibilityCondition(oportunidades.propietarioId, scope),
          );
          quoteConditions.push(
            buildPresupuestoVisibilityCondition(
              presupuestos.oportunidadId,
              scope,
              canPerformScopeAction(actor, "read_unassigned"),
            ),
          );
        }
        const companyOpportunities = await db
          .select()
          .from(oportunidades)
          .where(and(...opportunityConditions))
          .orderBy(desc(oportunidades.createdAt))
          .limit(500);
        const companyQuotes = await db
          .select()
          .from(presupuestos)
          .where(and(...quoteConditions))
          .orderBy(desc(presupuestos.createdAt))
          .limit(500);
        const principal = companyOpportunities.find(
          (row) =>
            row.esPrincipal && (row.estadoCierre || "abierto") === "abierto",
        );
        return {
          ...company,
          contactos: members.map((m) => m.contacto),
          oportunidades: companyOpportunities,
          cotizaciones: companyQuotes,
          resumen: {
            oportunidadPrincipalId: principal?.id || null,
            importePrincipal: principal?.importe ?? 0,
            totalOportunidades: companyOpportunities.length,
            totalCotizaciones: companyQuotes.length,
          },
        };
      },
    );

    app.put(
      "/api/companies/:id",
      async (
        req: FastifyRequest<{
          Params: CompanyParams;
          Body: Record<string, any>;
        }>,
        res,
      ) => {
        const { custom: customInput, ...rawBody } = req.body;
        const body = stripReadonly(rawBody);
        delete (body as any).tenantId;
        const scopeV2 = isAuthScopeV2Enabled();
        const actor = operationalActor(req);
        if (scopeV2 && !canPerformScopeAction(actor, "update")) {
          return res.code(403).send({
            error: "Acción no permitida para este rol",
            code: "FORBIDDEN",
          });
        }
        if (
          body.nombre !== undefined &&
          (typeof body.nombre !== "string" || !body.nombre.trim())
        ) {
          return res.code(400).send({ error: "El nombre es obligatorio" });
        }
        if (
          body.propietarioId !== undefined &&
          !esUUID(String(body.propietarioId))
        ) {
          return res.code(400).send({ error: "propietarioId inválido" });
        }
        if (typeof body.nombre === "string") body.nombre = body.nombre.trim();
        const conditions = [eq(companies.id, req.params.id)];
        if (scopeV2) conditions.push(...(await companyScopeConditions(req)));
        const [current] = await db
          .select()
          .from(companies)
          .where(and(...conditions))
          .limit(1);
        if (!current) return res.code(404).send({ error: "No encontrada" });
        const overrides = await catalogExtrasByField((req as any).tenantId);
        const invalidCatalog = findInvalidCompanyCatalogValue(
          body,
          current,
          overrides.extras,
          overrides.excluded,
        );
        if (invalidCatalog) {
          return res.code(400).send({
            error: `Valor inválido para ${invalidCatalog.field}`,
            code: "CATALOG_VALUE_INVALID",
            field: invalidCatalog.field,
          });
        }
        normalizeCompanyCatalogValues(body);
        if (
          scopeV2 &&
          body.propietarioId !== undefined &&
          !(await canAssignOwner(pool, actor, body.propietarioId))
        ) {
          return res.code(403).send({
            error: "Propietario fuera de alcance",
            code: "FORBIDDEN",
          });
        }
        let custom = current.custom as Record<string, unknown>;
        if (customInput !== undefined) {
          const r = await sanitizeCustom("empresa", customInput);
          if (r.errors.length)
            return res.code(400).send({ error: r.errors.join("; ") });
          custom = { ...(current.custom as object), ...r.custom };
        }
        const [company] = await db
          .update(companies)
          .set({
            ...body,
            tenantId: scopeV2
              ? (current.tenantId ?? actor.tenantId)
              : current.tenantId,
            custom,
            updatedAt: new Date(),
          })
          .where(and(...conditions))
          .returning();
        if (!company) return res.code(404).send({ error: "No encontrada" });
        return company;
      },
    );

    app.delete(
      "/api/companies/:id",
      async (req: FastifyRequest<{ Params: CompanyParams }>, res) => {
        const scopeV2 = isAuthScopeV2Enabled();
        const actor = operationalActor(req);
        if (scopeV2 && !canPerformScopeAction(actor, "delete")) {
          return res.code(403).send({
            error: "Acción no permitida para este rol",
            code: "FORBIDDEN",
          });
        }
        const conditions = [eq(companies.id, req.params.id)];
        if (scopeV2) conditions.push(...(await companyScopeConditions(req)));
        const [visibleCompany] = await db
          .select({ id: companies.id })
          .from(companies)
          .where(and(...conditions))
          .limit(1);
        if (scopeV2 && !visibleCompany) {
          return res.code(404).send({ error: "No encontrada" });
        }
        const deleted = await db.transaction(async (tx) => {
          await tx
            .delete(contactCompanies)
            .where(eq(contactCompanies.companyId, req.params.id));
          return tx
            .delete(companies)
            .where(and(...conditions))
            .returning({ id: companies.id });
        });
        if (scopeV2 && !deleted.length) {
          return res.code(404).send({ error: "No encontrada" });
        }
        return { ok: true };
      },
    );

    // Productos / catálogo
    app.get(
      "/api/productos",
      async (
        req: FastifyRequest<{
          Querystring: { q?: string; limit?: string; soloActivos?: string };
        }>,
      ) => {
        const { q, limit = "100", soloActivos } = req.query;
        const conditions = [];
        if (q)
          conditions.push(
            or(
              ilike(productos.nombre, `%${q}%`),
              ilike(productos.sku, `%${q}%`),
            ),
          );
        if (soloActivos === "1") conditions.push(eq(productos.activo, true));
        return db
          .select()
          .from(productos)
          .where(and(...conditions))
          .orderBy(productos.nombre)
          .limit(parseInt(limit));
      },
    );

    app.post("/api/productos", async (req, res) => {
      const body = req.body as {
        nombre?: string;
        sku?: string;
        descripcion?: string;
        precio?: number;
        cobraIva?: boolean;
        activo?: boolean;
      };
      if (!body.nombre)
        return res.code(400).send({ error: "nombre requerido" });
      const [p] = await db
        .insert(productos)
        .values({
          nombre: body.nombre,
          sku: body.sku || null,
          descripcion: body.descripcion || null,
          precio: Math.max(0, Math.round(Number(body.precio) || 0)),
          cobraIva: body.cobraIva ?? false,
          activo: body.activo ?? true,
        })
        .returning();
      return res.code(201).send(p);
    });

    app.put("/api/productos/:id", async (req, res) => {
      const body = stripReadonly(req.body as Record<string, any>);
      if (body.precio !== undefined)
        body.precio = Math.max(0, Math.round(Number(body.precio) || 0));
      const [p] = await db
        .update(productos)
        .set({ ...body, updatedAt: new Date() })
        .where(eq(productos.id, (req as any).params.id))
        .returning();
      if (!p) return res.code(404).send({ error: "No encontrado" });
      return p;
    });

    app.delete("/api/productos/:id", async (req, res) => {
      await db
        .delete(productos)
        .where(eq(productos.id, (req as any).params.id));
      return { ok: true };
    });

    app.get("/api/companies/export", async (req, res) => {
      const conditions = [];
      if (isAuthScopeV2Enabled()) {
        const actor = operationalActor(req);
        if (!canPerformScopeAction(actor, "bulk")) {
          return res.code(403).send({
            error: "Acción masiva no permitida para este rol",
            code: "FORBIDDEN",
          });
        }
        conditions.push(...(await companyScopeConditions(req, req.query)));
      }
      const data = await db
        .select()
        .from(companies)
        .where(and(...conditions))
        .orderBy(desc(companies.createdAt))
        .limit(5000);
      res.header("Content-Type", "text/csv; charset=utf-8");
      res.header("Content-Disposition", 'attachment; filename="empresas.csv"');
      return res.send(
        toCsv(
          [
            "nombre",
            "razonSocial",
            "direccion",
            "ciudad",
            "estado",
            "vertical",
            "giro",
            "origen",
            "condicionesCompra",
            "dominio",
            "propietarioId",
            "tenantId",
          ],
          filtrarExport("empresas", req, data),
        ),
      );
    });

    app.post("/api/companies/import", async (req, res) => {
      if (!requireBulkAccess(req, res)) return;
      const rows = await readImportRows(req, res);
      if (!rows) return;
      let created = 0;
      const errors: string[] = [];
      for (let i = 0; i < rows.length; i++) {
        try {
          const result = await createCommercialCompany(req, rows[i]);
          if (result.status !== 201) {
            throw new Error(result.body.error || "No se pudo crear");
          }
          created++;
        } catch (error: any) {
          errors.push(`Línea ${i + 2}: ${error?.message || "error"}`);
        }
      }
      return {
        created,
        updated: 0,
        errors: errors.slice(0, 50),
        totalErrors: errors.length,
      };
    });

    app.post(
      "/api/companies/bulk",
      async (
        req: FastifyRequest<{
          Body: { ids: string[]; action: string; payload: any };
        }>,
        res,
      ) => {
        if (!requireBulkAccess(req, res)) return;
        const { ids, action, payload } = req.body;
        if (!Array.isArray(ids) || !ids.length) {
          return {
            succeeded: [],
            failed: [{ id: "", error: "No IDs provided" }],
          };
        }
        if (action !== "assign") {
          return res.code(400).send({ error: `Unknown action: ${action}` });
        }
        const actor = operationalActor(req);
        const scopeV2 = isAuthScopeV2Enabled();
        const scopeConditions = scopeV2
          ? await companyScopeConditions(req)
          : [eq(companies.tenantId, actor.tenantId || "default")];
        const ownerId = payload?.propietarioId ?? payload?.assignedTo;
        const succeeded: string[] = [];
        const failed: { id: string; error: string }[] = [];
        for (const id of ids) {
          try {
            if (ownerId === undefined) {
              throw new Error("payload.propietarioId requerido");
            }
            if (scopeV2 && !(await canAssignOwner(pool, actor, ownerId))) {
              throw new Error(
                "Propietario inactivo, de otro tenant o fuera de alcance",
              );
            }
            const updated = await db
              .update(companies)
              .set({ propietarioId: ownerId, updatedAt: new Date() })
              .where(and(eq(companies.id, id), ...scopeConditions))
              .returning({ id: companies.id });
            if (!updated.length) throw new Error("No encontrado o sin acceso");
            succeeded.push(id);
          } catch (error) {
            failed.push({
              id,
              error: error instanceof Error ? error.message : "Unknown error",
            });
          }
        }
        return { succeeded, failed };
      },
    );

    // Campos personalizados: lectura para todos, gestión solo admin
    app.get(
      "/api/custom-fields",
      async (req: FastifyRequest<{ Querystring: { entidad?: string } }>) => {
        const { entidad } = req.query;
        const conds = [eq(customFields.activo, true)];
        if (entidad) conds.push(eq(customFields.entidad, entidad));
        return db
          .select()
          .from(customFields)
          .where(and(...conds))
          .orderBy(customFields.orden);
      },
    );

    app.post(
      "/api/custom-fields",
      { preHandler: requireRole("admin") },
      async (req, res) => {
        const body = req.body as {
          entidad?: string;
          clave?: string;
          etiqueta?: string;
          tipo?: string;
          opciones?: string[];
          requerido?: boolean;
          orden?: number;
        };
        if (
          !body.entidad ||
          !(ENTIDADES as readonly string[]).includes(body.entidad)
        ) {
          return res.code(400).send({
            error: `entidad debe ser una de: ${ENTIDADES.join(", ")}`,
          });
        }
        if (!body.clave || !/^[a-z][a-z0-9_]{1,49}$/.test(body.clave)) {
          return res.code(400).send({
            error: "clave inválida (minúsculas, números, guion bajo)",
          });
        }
        if (!body.etiqueta)
          return res.code(400).send({ error: "etiqueta requerida" });
        if (body.tipo && !(TIPOS as readonly string[]).includes(body.tipo)) {
          return res
            .code(400)
            .send({ error: `tipo debe ser uno de: ${TIPOS.join(", ")}` });
        }
        if (
          body.tipo === "seleccion" &&
          (!body.opciones || body.opciones.length === 0)
        ) {
          return res.code(400).send({ error: "seleccion requiere opciones" });
        }
        try {
          const [f] = await db
            .insert(customFields)
            .values({
              entidad: body.entidad,
              clave: body.clave,
              etiqueta: body.etiqueta,
              tipo: body.tipo || "texto",
              opciones: body.opciones || [],
              requerido: body.requerido ?? false,
              orden: body.orden ?? 0,
            })
            .returning();
          return res.code(201).send(f);
        } catch {
          return res
            .code(409)
            .send({ error: "Ya existe un campo con esa clave en la entidad" });
        }
      },
    );

    app.put(
      "/api/custom-fields/:id",
      { preHandler: requireRole("admin") },
      async (req, res) => {
        const raw = req.body as Record<string, any>;
        delete raw.clave;
        delete raw.entidad;
        const body = stripReadonly(raw);
        const [f] = await db
          .update(customFields)
          .set({ ...body, updatedAt: new Date() })
          .where(eq(customFields.id, (req as any).params.id))
          .returning();
        if (!f) return res.code(404).send({ error: "No encontrado" });
        return f;
      },
    );

    app.delete(
      "/api/custom-fields/:id",
      { preHandler: requireRole("admin") },
      async (req, res) => {
        await db
          .delete(customFields)
          .where(eq(customFields.id, (req as any).params.id));
        return { ok: true };
      },
    );

    app.post(
      "/api/companies/:id/contacts",
      async (req: FastifyRequest<{ Params: CompanyParams }>, res) => {
        const { contactoId } = req.body as { contactoId: string };
        if (!contactoId)
          return res.code(400).send({ error: "contactoId requerido" });
        const scopeV2 = isAuthScopeV2Enabled();
        const actor = operationalActor(req);
        if (scopeV2 && !canPerformScopeAction(actor, "update")) {
          return res.code(403).send({
            error: "Acción no permitida para este rol",
            code: "FORBIDDEN",
          });
        }
        const companyConditions = [eq(companies.id, req.params.id)];
        if (scopeV2)
          companyConditions.push(...(await companyScopeConditions(req)));
        const [company] = await db
          .select()
          .from(companies)
          .where(and(...companyConditions))
          .limit(1);
        if (!company)
          return res.code(404).send({ error: "Empresa no encontrada" });
        const contactConditions = [eq(contactos.id, contactoId)];
        if (scopeV2)
          contactConditions.push(...(await contactScopeConditions(req)));
        const [contacto] = await db
          .select()
          .from(contactos)
          .where(and(...contactConditions))
          .limit(1);
        if (!contacto)
          return res.code(404).send({ error: "Contacto no encontrado" });
        if (
          scopeV2 &&
          company.tenantId &&
          company.tenantId !== contacto.tenantId
        ) {
          return res.code(404).send({ error: "Contacto no encontrado" });
        }
        await db.transaction(async (tx) => {
          if (scopeV2 && !company.tenantId && company.propietarioId) {
            await tx
              .update(companies)
              .set({ tenantId: actor.tenantId, updatedAt: new Date() })
              .where(
                and(
                  eq(companies.id, company.id),
                  sql`${companies.tenantId} IS NULL`,
                ),
              );
          }
          if (
            scopeV2 &&
            !contacto.empresaId &&
            contacto.propietarioId &&
            (company.tenantId || company.propietarioId)
          ) {
            await tx
              .update(contactos)
              .set({
                empresaId: company.id,
                empresa: contacto.empresa ?? company.nombre,
                tenantId: contacto.tenantId ?? actor.tenantId,
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(contactos.id, contacto.id),
                  sql`${contactos.empresaId} IS NULL`,
                ),
              );
          }
          await tx
            .insert(contactCompanies)
            .values({ contactId: contactoId, companyId: req.params.id })
            .onConflictDoNothing();
        });
        return res.code(201).send({ ok: true });
      },
    );

    app.delete(
      "/api/companies/:id/contacts/:contactoId",
      async (req: FastifyRequest<{ Params: CompanyContactParams }>, res) => {
        const scopeV2 = isAuthScopeV2Enabled();
        const actor = operationalActor(req);
        if (scopeV2 && !canPerformScopeAction(actor, "update")) {
          return res.code(403).send({
            error: "Acción no permitida para este rol",
            code: "FORBIDDEN",
          });
        }
        if (
          scopeV2 &&
          !(await contactoVisibleEnScope(req.params.contactoId, req))
        ) {
          return res.code(404).send({ error: "Contacto no encontrado" });
        }
        if (scopeV2) {
          const [company] = await db
            .select({ id: companies.id })
            .from(companies)
            .where(
              and(
                eq(companies.id, req.params.id),
                ...(await companyScopeConditions(req)),
              ),
            )
            .limit(1);
          if (!company)
            return res.code(404).send({ error: "Empresa no encontrada" });
        }
        await db
          .delete(contactCompanies)
          .where(
            and(
              eq(contactCompanies.companyId, req.params.id),
              eq(contactCompanies.contactId, req.params.contactoId),
            ),
          );
        return { ok: true };
      },
    );

    app.get(
      "/api/contactos/:id/companies",
      async (req: FastifyRequest<{ Params: ContactoParams }>, res) => {
        if (
          isAuthScopeV2Enabled() &&
          !(await contactoVisibleEnScope(req.params.id, req))
        ) {
          return res.code(404).send({ error: "Contacto no encontrado" });
        }
        const conditions = [eq(contactCompanies.contactId, req.params.id)];
        if (isAuthScopeV2Enabled()) {
          conditions.push(...(await companyScopeConditions(req)));
        }
        const rows = await db
          .select({ company: companies })
          .from(contactCompanies)
          .innerJoin(companies, eq(contactCompanies.companyId, companies.id))
          .where(and(...conditions));
        return rows.map((r) => r.company);
      },
    );

    // Tareas
    const TAREA_SORT: Record<string, any> = {
      titulo: tareas.titulo,
      vencimiento: tareas.vencimiento,
      estado: tareas.estado,
      createdAt: tareas.createdAt,
    };
    const TAREA_RETENCION_COMPLETADAS_MS = 7 * 24 * 60 * 60 * 1000;
    app.get(
      "/api/tareas",
      async (
        req: FastifyRequest<{
          Querystring: {
            limit?: string;
            offset?: string;
            estado?: string;
            entityType?: string;
            entityId?: string;
            asignadoId?: string;
            sortBy?: string;
            sortDir?: string;
            alcance?: string;
          };
        }>,
      ) => {
        const {
          limit = "50",
          offset = "0",
          estado,
          entityType,
          entityId,
          asignadoId,
          sortBy = "createdAt",
          sortDir = "desc",
          alcance,
        } = req.query;
        const conditions = [];
        if (estado) conditions.push(eq(tareas.estado, estado));
        if (entityType) conditions.push(eq(tareas.entityType, entityType));
        if (entityId) conditions.push(eq(tareas.entityId, entityId));
        if (asignadoId) conditions.push(eq(tareas.asignadoId, asignadoId));
        if (isAuthScopeV2Enabled()) {
          const scope = await resolveVisibilityScope(
            pool,
            {
              id: req.user!.id,
              role: req.user!.role,
              tenantId: req.tenantId || "",
            },
            alcance,
          );
          conditions.push(
            buildOwnerVisibilityCondition(tareas.asignadoId, scope),
          );
        } else {
          const vis = await alcanceIds(req.user!.id, alcance);
          if (vis) conditions.push(inArray(tareas.asignadoId, vis));
        }
        const cutoffCompletadas = new Date(
          Date.now() - TAREA_RETENCION_COMPLETADAS_MS,
        );
        conditions.push(
          or(
            ne(tareas.estado, "completada"),
            gte(tareas.updatedAt, cutoffCompletadas),
          ),
        );
        const col = TAREA_SORT[sortBy] || tareas.createdAt;
        const order = sortDir === "asc" ? asc(col) : desc(col);
        const data = await db
          .select()
          .from(tareas)
          .where(and(...conditions))
          .orderBy(order)
          .limit(parseInt(limit))
          .offset(parseInt(offset));
        const [{ count: total }] = await db
          .select({ count: count() })
          .from(tareas)
          .where(and(...conditions));
        return { data, total: Number(total) };
      },
    );

    app.get("/api/tareas/:id", async (req, res) => {
      const conditions = [eq(tareas.id, (req as any).params.id)];
      if (isAuthScopeV2Enabled()) {
        const scope = await resolveVisibilityScope(pool, {
          id: req.user!.id,
          role: req.user!.role,
          tenantId: req.tenantId || "",
        });
        conditions.push(
          buildOwnerVisibilityCondition(tareas.asignadoId, scope),
        );
      }
      const [task] = await db
        .select()
        .from(tareas)
        .where(and(...conditions))
        .limit(1);
      if (!task) return res.code(404).send({ error: "No encontrada" });
      return task;
    });

    app.post("/api/tareas", async (req, res) => {
      const body = req.body as {
        titulo?: string;
        descripcion?: string;
        estado?: string;
        prioridad?: string;
        vencimiento?: string;
        entityType?: string;
        entityId?: string;
        asignadoId?: string;
      };
      if (!body.titulo)
        return res.code(400).send({ error: "titulo requerido" });
      let asignadoId = body.asignadoId || null;
      if (isAuthScopeV2Enabled()) {
        const scopedAssignee = await resolveCreateOwner(
          pool,
          {
            id: req.user!.id,
            role: req.user!.role,
            tenantId: req.tenantId || "",
          },
          body.asignadoId,
        );
        if (!scopedAssignee) {
          return res.code(403).send({
            error: "Asignado fuera de alcance o acción no permitida",
            code: "FORBIDDEN",
          });
        }
        asignadoId = scopedAssignee;
      }
      const [t] = await db
        .insert(tareas)
        .values({
          titulo: body.titulo,
          descripcion: body.descripcion,
          estado: body.estado || "pendiente",
          prioridad: body.prioridad || "media",
          vencimiento: body.vencimiento ? new Date(body.vencimiento) : null,
          entityType: body.entityType || null,
          entityId: body.entityId || null,
          asignadoId,
          creadoPor: req.user!.id,
        })
        .returning();
      if (
        t.vencimiento &&
        t.estado !== "completada" &&
        t.estado !== "cancelada"
      ) {
        try {
          await scheduleTaskDueReminder(t.id, t.vencimiento, {
            actorId: req.user!.id,
            tenantId: req.tenantId || "",
          });
        } catch (err) {
          console.error("No se pudo agendar vencimiento tarea:", err);
        }
      }
      return res.code(201).send(t);
    });

    app.put("/api/tareas/:id", async (req, res) => {
      const id = (req as any).params.id;
      const body = stripReadonly(req.body as Record<string, any>);
      if (body.vencimiento)
        body.vencimiento = new Date(body.vencimiento as any);
      const scopeV2 = isAuthScopeV2Enabled();
      const actor = {
        id: req.user!.id,
        role: req.user!.role,
        tenantId: req.tenantId || "",
      };
      if (scopeV2 && !canPerformScopeAction(actor, "update")) {
        return res.code(403).send({
          error: "Acción no permitida para este rol",
          code: "FORBIDDEN",
        });
      }
      const conditions = [eq(tareas.id, id)];
      if (scopeV2) {
        const scope = await resolveVisibilityScope(pool, actor);
        conditions.push(
          buildOwnerVisibilityCondition(tareas.asignadoId, scope),
        );
      }
      const [cur] = await db
        .select({
          id: tareas.id,
          asignadoId: tareas.asignadoId,
          creadoPor: tareas.creadoPor,
        })
        .from(tareas)
        .where(and(...conditions))
        .limit(1);
      if (!cur) return res.code(404).send({ error: "No encontrada" });
      // OFF conserva la regla legado asignado/creador/Admin.
      const me = (req as any).user!.id;
      if (
        !scopeV2 &&
        !esAdminReq(req) &&
        cur.asignadoId !== me &&
        cur.creadoPor !== me
      ) {
        return res
          .code(403)
          .send({ error: "Sin acceso a esta tarea", code: "FORBIDDEN" });
      }
      if (
        scopeV2 &&
        body.asignadoId !== undefined &&
        body.asignadoId !== cur.asignadoId &&
        !(await canAssignOwner(pool, actor, body.asignadoId))
      ) {
        return res.code(403).send({
          error: "Asignado fuera de alcance",
          code: "FORBIDDEN",
        });
      }
      const [t] = await db
        .update(tareas)
        .set({ ...body, updatedAt: new Date() })
        .where(and(...conditions))
        .returning();
      if (!t) return res.code(404).send({ error: "No encontrada" });
      try {
        await cancelJob(getTaskQueue(), `task-${t.id}`);
        if (
          t.vencimiento &&
          t.estado !== "completada" &&
          t.estado !== "cancelada"
        ) {
          await scheduleTaskDueReminder(t.id, t.vencimiento, {
            actorId: req.user!.id,
            tenantId: req.tenantId || "",
          });
        }
      } catch (err) {
        console.error("No se pudo re-agendar tarea:", err);
      }
      return t;
    });

    app.delete("/api/tareas/:id", async (req, res) => {
      const id = (req as any).params.id;
      const scopeV2 = isAuthScopeV2Enabled();
      const actor = {
        id: req.user!.id,
        role: req.user!.role,
        tenantId: req.tenantId || "",
      };
      if (scopeV2 && !canPerformScopeAction(actor, "delete")) {
        return res.code(403).send({
          error: "Solo Admin puede eliminar tareas",
          code: "FORBIDDEN",
        });
      }
      const conditions = [eq(tareas.id, id)];
      if (scopeV2) {
        const scope = await resolveVisibilityScope(pool, actor);
        conditions.push(
          buildOwnerVisibilityCondition(tareas.asignadoId, scope),
        );
      }
      const [cur] = await db
        .select({
          id: tareas.id,
          asignadoId: tareas.asignadoId,
          creadoPor: tareas.creadoPor,
        })
        .from(tareas)
        .where(and(...conditions))
        .limit(1);
      if (!cur) return res.code(404).send({ error: "No encontrada" });
      const me = (req as any).user!.id;
      if (
        !scopeV2 &&
        !esAdminReq(req) &&
        cur.asignadoId !== me &&
        cur.creadoPor !== me
      ) {
        return res
          .code(403)
          .send({ error: "Sin acceso a esta tarea", code: "FORBIDDEN" });
      }
      try {
        await cancelJob(getTaskQueue(), `task-${id}`);
      } catch {
        /* noop */
      }
      await db.delete(tareas).where(and(...conditions));
      return { ok: true };
    });

    // Bulk Actions - Tareas
    app.post(
      "/api/tareas/bulk",
      async (
        req: FastifyRequest<{
          Body: { ids: string[]; action: string; payload: any };
        }>,
        res,
      ) => {
        const { ids, action, payload } = req.body;
        const scopeV2 = isAuthScopeV2Enabled();
        const actor = {
          id: req.user!.id,
          role: req.user!.role,
          tenantId: req.tenantId || "",
        };
        if (
          scopeV2 &&
          (!canPerformScopeAction(actor, "bulk") ||
            (action === "delete" && !canPerformScopeAction(actor, "delete")))
        ) {
          return res.code(403).send({
            error: "Acción masiva no permitida para este rol",
            code: "FORBIDDEN",
          });
        }
        if (!ids || !Array.isArray(ids) || ids.length === 0) {
          return {
            succeeded: [],
            failed: [{ id: "", error: "No IDs provided" }],
          };
        }

        const succeeded: string[] = [];
        const failed: { id: string; error: string }[] = [];
        // Ownership: sin tenantId en tareas; solo propias salvo admin.
        const me = (req as any).user!.id;
        const isAdmin = (req as any).user!.role === "admin";
        const ESTADOS = [
          "pendiente",
          "en_progreso",
          "detenida",
          "completada",
          "cancelada",
        ];
        const visibilityScope = scopeV2
          ? await resolveVisibilityScope(pool, actor)
          : null;
        const ownScope = (id: string) => {
          if (visibilityScope) {
            return and(
              eq(tareas.id, id),
              buildOwnerVisibilityCondition(tareas.asignadoId, visibilityScope),
            );
          }
          return isAdmin
            ? eq(tareas.id, id)
            : and(
                eq(tareas.id, id),
                or(eq(tareas.asignadoId, me), eq(tareas.creadoPor, me)),
              );
        };

        for (const id of ids) {
          try {
            switch (action) {
              case "delete": {
                const rows = await db
                  .delete(tareas)
                  .where(ownScope(id))
                  .returning({ id: tareas.id });
                if (!rows.length) throw new Error("No encontrado o sin acceso");
                break;
              }
              case "assign": {
                if (!payload?.asignadoId) {
                  throw new Error("payload.asignadoId requerido");
                }
                if (
                  scopeV2 &&
                  !(await canAssignOwner(pool, actor, payload.asignadoId))
                ) {
                  throw new Error("Asignado fuera de alcance");
                }
                const upd = await db
                  .update(tareas)
                  .set({ asignadoId: payload.asignadoId })
                  .where(ownScope(id))
                  .returning({ id: tareas.id });
                if (!upd.length) throw new Error("No encontrado o sin acceso");
                break;
              }
              case "change_state": {
                if (!ESTADOS.includes(payload?.estado)) {
                  throw new Error(
                    `estado inválido (válidos: ${ESTADOS.join(", ")})`,
                  );
                }
                const upd = await db
                  .update(tareas)
                  .set({ estado: payload.estado })
                  .where(ownScope(id))
                  .returning({ id: tareas.id });
                if (!upd.length) throw new Error("No encontrado o sin acceso");
                break;
              }
              default:
                throw new Error(`Unknown action: ${action}`);
            }
            succeeded.push(id);
          } catch (error) {
            failed.push({
              id,
              error: error instanceof Error ? error.message : "Unknown error",
            });
          }
        }

        return { succeeded, failed };
      },
    );

    // Archivos (MinIO): vinculados a contacto, empresa, oportunidad o cotización
    const ARCHIVO_ENTIDADES = [
      "contacto",
      "empresa",
      "oportunidad",
      "presupuesto",
    ];
    const ARCHIVO_COTIZACION_MIMES = new Set([
      "application/pdf",
      "image/png",
      "image/jpeg",
      "image/webp",
      "image/gif",
    ]);
    app.get(
      "/api/archivos",
      async (
        req: FastifyRequest<{
          Querystring: { entityType?: string; entityId?: string };
        }>,
        res,
      ) => {
        const { entityType, entityId } = req.query;
        if (!entityType || !entityId)
          return res
            .code(400)
            .send({ error: "entityType y entityId requeridos" });
        if (isAuthScopeV2Enabled()) {
          if (!ARCHIVO_ENTIDADES.includes(entityType)) {
            return res.code(400).send({ error: "entityType inválido" });
          }
          const actor = {
            id: req.user!.id,
            role: req.user!.role,
            tenantId: req.tenantId || "",
          };
          if (!(await entidadVisible(actor, entityType, entityId))) {
            return res.code(404).send({ error: "Entidad no encontrada" });
          }
        }
        return db
          .select()
          .from(archivos)
          .where(
            and(
              eq(archivos.entityType, entityType),
              eq(archivos.entityId, entityId),
            ),
          )
          .orderBy(desc(archivos.createdAt));
      },
    );

    app.post("/api/archivos", async (req, res) => {
      let file: any;
      try {
        file = await (req as any).file({
          limits: { fileSize: 25 * 1024 * 1024, files: 1 },
        });
      } catch {
        return res
          .code(400)
          .send({ error: "Archivo requerido (campo file, multipart)" });
      }
      if (!file)
        return res.code(400).send({ error: "Archivo requerido (campo file)" });
      const buf = await file.toBuffer();
      // Leer fields DESPUÉS de toBuffer() para que busboy haya parseado todos los campos
      // (el orden en multipart puede ser file primero, fields después)
      const fields = (file.fields || {}) as Record<string, any>;
      const entityType = fields.entityType?.value;
      const entityId = fields.entityId?.value;
      if (!ARCHIVO_ENTIDADES.includes(entityType) || !entityId) {
        return res.code(400).send({
          error:
            "entityType (contacto|empresa|oportunidad|presupuesto) y entityId requeridos",
        });
      }
      const documentKind = fields.documentKind?.value;
      if (
        documentKind &&
        documentKind !== "cotizacion" &&
        documentKind !== "expediente"
      ) {
        return res.code(400).send({
          error: "documentKind no soportado",
          code: "DOCUMENT_KIND_INVALID",
        });
      }
      if (documentKind && entityType !== "empresa") {
        return res.code(400).send({
          error:
            "Los documentos de cotización o expediente deben pertenecer a una empresa",
          code: "DOCUMENT_ENTITY_INVALID",
        });
      }
      if (documentKind) {
        const validation = validateCompanyDocument({
          filename: file.filename || "",
          mimetype: file.mimetype || "",
          bytes: buf,
        });
        if (!validation.ok) {
          return res.code(400).send({
            error: validation.error,
            code: "FILE_TYPE_INVALID",
          });
        }
      }
      if (
        entityType === "presupuesto" &&
        !ARCHIVO_COTIZACION_MIMES.has(file.mimetype || "")
      ) {
        return res.code(400).send({
          error: "Archivos de cotización: sólo PDF o imagen",
          code: "FILE_TYPE_INVALID",
        });
      }
      if (isAuthScopeV2Enabled()) {
        const actor = {
          id: req.user!.id,
          role: req.user!.role,
          tenantId: req.tenantId || "",
        };
        if (!canPerformScopeAction(actor, "create")) {
          return res.code(403).send({
            error: "Acción no permitida para este rol",
            code: "FORBIDDEN",
          });
        }
        if (!(await entidadVisible(actor, entityType, entityId))) {
          return res.code(404).send({ error: "Entidad no encontrada" });
        }
      }
      const safeName = `${Date.now()}-${(file.filename || "archivo").replace(/[^a-zA-Z0-9._-]/g, "_")}`;
      const clave = `${entityType}/${entityId}/${safeName}`;
      try {
        await storage().putObject(bucketName(), clave, buf, buf.length, {
          "Content-Type": file.mimetype || "application/octet-stream",
        });
      } catch (e: any) {
        return res.code(500).send({
          error: `Error subiendo a almacenamiento: ${e?.message || e}`,
        });
      }
      const [row] = await db
        .insert(archivos)
        .values({
          nombre: file.filename || safeName,
          mime: file.mimetype || null,
          tamano: buf.length,
          clave,
          entityType,
          entityId,
          documentKind: documentKind || null,
          userId: req.user!.id,
        })
        .returning();
      return res.code(201).send(row);
    });

    app.get("/api/archivos/:id/download", async (req, res) => {
      const [row] = await db
        .select()
        .from(archivos)
        .where(eq(archivos.id, (req as any).params.id))
        .limit(1);
      if (!row) return res.code(404).send({ error: "No encontrado" });
      if (isAuthScopeV2Enabled()) {
        const actor = {
          id: req.user!.id,
          role: req.user!.role,
          tenantId: req.tenantId || "",
        };
        if (!(await entidadVisible(actor, row.entityType, row.entityId))) {
          return res.code(404).send({ error: "No encontrado" });
        }
      } else if (row.userId !== req.user!.id && req.user!.role !== "admin") {
        // OFF conserva la autorización legado por uploader/Admin.
        return res.code(404).send({ error: "No encontrado" });
      }
      try {
        // Streaming vía API (no redirect presigned): el storage no es alcanzable
        // desde internet y así se respeta el control de acceso en cada descarga.
        const stat = await storage().statObject(bucketName(), row.clave);
        const filename = String(row.nombre || "archivo").replace(
          /["\r\n]/g,
          "_",
        );
        res.header(
          "Content-Type",
          stat.metaData?.["content-type"] ||
            (row as any).mime ||
            "application/octet-stream",
        );
        res.header("Content-Length", String(stat.size));
        res.header("Content-Disposition", `attachment; filename="${filename}"`);
        const stream = await storage().getObject(bucketName(), row.clave);
        return res.send(stream);
      } catch (e: any) {
        return res
          .code(500)
          .send({ error: `Error generando descarga: ${e?.message || e}` });
      }
    });

    app.delete("/api/archivos/:id", async (req, res) => {
      const scopeV2 = isAuthScopeV2Enabled();
      const actor = {
        id: req.user!.id,
        role: req.user!.role,
        tenantId: req.tenantId || "",
      };
      if (scopeV2 && !canPerformScopeAction(actor, "delete")) {
        return res.code(403).send({
          error: "Solo Admin puede eliminar archivos",
          code: "FORBIDDEN",
        });
      }
      const [row] = await db
        .select()
        .from(archivos)
        .where(eq(archivos.id, (req as any).params.id))
        .limit(1);
      if (!row) return res.code(404).send({ error: "No encontrado" });
      if (
        scopeV2 &&
        !(await entidadVisible(actor, row.entityType, row.entityId))
      ) {
        return res.code(404).send({ error: "No encontrado" });
      }
      try {
        await storage().removeObject(bucketName(), row.clave);
      } catch {
        /* sigue borrando el registro */
      }
      await db.delete(archivos).where(eq(archivos.id, row.id));
      return { ok: true };
    });

    // Equipos (gestión admin; lectura autenticada)
    app.get("/api/equipos", async () => {
      const list = await db.select().from(equipos).orderBy(equipos.nombre);
      const members = await db
        .select({
          equipoId: equipoMiembros.equipoId,
          userId: users.id,
          name: users.name,
          email: users.email,
        })
        .from(equipoMiembros)
        .innerJoin(users, eq(equipoMiembros.userId, users.id));
      return list.map((e) => ({
        ...e,
        miembros: members.filter((m) => m.equipoId === e.id),
      }));
    });

    app.post(
      "/api/equipos",
      { preHandler: requireRole("admin") },
      async (req, res) => {
        const { nombre } = req.body as { nombre?: string };
        if (!nombre) return res.code(400).send({ error: "nombre requerido" });
        const [e] = await db.insert(equipos).values({ nombre }).returning();
        return res.code(201).send(e);
      },
    );

    app.delete(
      "/api/equipos/:id",
      { preHandler: requireRole("admin") },
      async (req, res) => {
        await db
          .delete(equipoMiembros)
          .where(eq(equipoMiembros.equipoId, (req as any).params.id));
        await db.delete(equipos).where(eq(equipos.id, (req as any).params.id));
        return { ok: true };
      },
    );

    app.post(
      "/api/equipos/:id/miembros",
      { preHandler: requireRole("admin") },
      async (req, res) => {
        const { userId } = req.body as { userId?: string };
        if (!userId) return res.code(400).send({ error: "userId requerido" });
        await db
          .insert(equipoMiembros)
          .values({ equipoId: (req as any).params.id, userId })
          .onConflictDoNothing();
        return res.code(201).send({ ok: true });
      },
    );

    app.delete(
      "/api/equipos/:id/miembros/:userId",
      { preHandler: requireRole("admin") },
      async (req, res) => {
        await db
          .delete(equipoMiembros)
          .where(
            and(
              eq(equipoMiembros.equipoId, (req as any).params.id),
              eq(equipoMiembros.userId, (req as any).params.userId),
            ),
          );
        return { ok: true };
      },
    );

    // Resuelve ids de usuario visibles según alcance: mio | equipo | todos
    async function alcanceIds(
      userId: string,
      alcance?: string,
    ): Promise<string[] | null> {
      if (alcance === "mio") return [userId];
      if (alcance === "equipo") {
        const mios = await db
          .select()
          .from(equipoMiembros)
          .where(eq(equipoMiembros.userId, userId));
        const ids = mios.map((m) => m.equipoId);
        if (!ids.length) return [userId];
        const mates = await db
          .select()
          .from(equipoMiembros)
          .where(inArray(equipoMiembros.equipoId, ids));
        return [...new Set(mates.map((m) => m.userId))];
      }
      return null;
    }

    // Vistas guardadas (por usuario)
    app.get(
      "/api/vistas",
      async (req: FastifyRequest<{ Querystring: { entidad?: string } }>) => {
        const conds = [eq(vistasGuardadas.userId, req.user!.id)];
        if (req.query.entidad)
          conds.push(eq(vistasGuardadas.entidad, req.query.entidad));
        return db
          .select()
          .from(vistasGuardadas)
          .where(and(...conds))
          .orderBy(desc(vistasGuardadas.createdAt));
      },
    );

    app.post("/api/vistas", async (req, res) => {
      const { entidad, nombre, filtros } = req.body as {
        entidad?: string;
        nombre?: string;
        filtros?: unknown;
      };
      if (!entidad || !nombre)
        return res.code(400).send({ error: "entidad y nombre requeridos" });
      const [v] = await db
        .insert(vistasGuardadas)
        .values({
          userId: req.user!.id,
          entidad,
          nombre,
          filtros: (filtros as object) || {},
        })
        .returning();
      return res.code(201).send(v);
    });

    app.delete("/api/vistas/:id", async (req, res) => {
      await db
        .delete(vistasGuardadas)
        .where(
          and(
            eq(vistasGuardadas.id, (req as any).params.id),
            eq(vistasGuardadas.userId, req.user!.id),
          ),
        );
      return { ok: true };
    });

    // Timeline unificado: actividades + tareas + archivos de un registro
    app.get(
      "/api/timeline",
      async (
        req: FastifyRequest<{
          Querystring: {
            entityType?: string;
            entityId?: string;
            limit?: string;
          };
        }>,
        res,
      ) => {
        const { entityType, entityId, limit = "100" } = req.query;
        const top = Math.min(Math.max(parseInt(String(limit)) || 100, 1), 200);
        if (!entityType || !entityId)
          return res
            .code(400)
            .send({ error: "entityType y entityId requeridos" });
        const cond = and(
          eq(activities.entityType, entityType),
          eq(activities.entityId, entityId),
        );
        const [acts, tars, files] = await Promise.all([
          db
            .select()
            .from(activities)
            .where(cond)
            .orderBy(desc(activities.createdAt))
            .limit(top),
          db
            .select()
            .from(tareas)
            .where(
              and(
                eq(tareas.entityType, entityType),
                eq(tareas.entityId, entityId),
              ),
            )
            .orderBy(desc(tareas.createdAt))
            .limit(top),
          db
            .select()
            .from(archivos)
            .where(
              and(
                eq(archivos.entityType, entityType),
                eq(archivos.entityId, entityId),
              ),
            )
            .orderBy(desc(archivos.createdAt))
            .limit(top),
        ]);
        const items = [
          ...acts.map((a) => ({
            kind: "actividad",
            fecha: a.createdAt,
            data: a,
          })),
          ...tars.map((t) => ({ kind: "tarea", fecha: t.createdAt, data: t })),
          ...files.map((f) => ({
            kind: "archivo",
            fecha: f.createdAt,
            data: f,
          })),
        ].sort(
          (a, b) =>
            new Date(b.fecha as any).getTime() -
            new Date(a.fecha as any).getTime(),
        );
        return items.slice(0, parseInt(limit));
      },
    );

    // Dashboard stats
    app.get("/api/dashboard/stats", async (req) => {
      // Scoping por alcance: admin = todo, user = solo propias
      const isAdmin = req.user?.role === "admin";
      const ownerCond = isAdmin
        ? undefined
        : eq(oportunidades.propietarioId, req.user!.id);

      const [totalOpps] = await db
        .select({ count: count() })
        .from(oportunidades)
        .where(ownerCond);
      const [totalValor] = await db
        .select({
          sum: sql<number>`coalesce(sum(${oportunidades.importe}), 0)`,
        })
        .from(oportunidades)
        .where(ownerCond);
      const [totalStages] = await db
        .select({ count: count() })
        .from(pipelineStages);
      const [totalUsers] = await db
        .select({ count: count() })
        .from(users)
        .where(eq(users.activo, true));
      return {
        totalOportunidades: Number(totalOpps.count),
        valorTotal: Number(totalValor.sum || 0),
        totalEtapas: Number(totalStages.count),
        totalUsuarios: Number(totalUsers.count),
        alcance: isAdmin ? "todos" : "mio",
      };
    });

    type OperationalFunnelQuery = {
      pipelineId?: string;
      alcance?: string;
      propietarioId?: string;
      period?: string;
      format?: string;
    };
    async function operationalFunnel(
      req: FastifyRequest<{ Querystring: OperationalFunnelQuery }>,
    ) {
      const { pipelineId, alcance, propietarioId, period = "all" } = req.query;
      const tenantId = req.tenantId || "";
      const isAdmin = ["admin", "superadmin"].includes(req.user!.role);
      const legacyAll =
        isAdmin && ["todos", "equipo", "grupo"].includes(alcance || "");
      const legacyScope = legacyAll
        ? alcance === "equipo"
          ? "equipo"
          : "todos"
        : "mio";
      let scope = isAuthScopeV2Enabled()
        ? await resolveVisibilityScope(
            pool,
            {
              id: req.user!.id,
              role: req.user!.role,
              tenantId,
            },
            req.query,
          )
        : {
            tenantId,
            ownerIds: legacyAll ? null : [req.user!.id],
            includeUnassigned: legacyAll,
          };
      if (!isAuthScopeV2Enabled() && propietarioId) {
        const ownerIds = !esUUID(propietarioId)
          ? []
          : scope.ownerIds === null
            ? [propietarioId]
            : scope.ownerIds.filter((id) => id === propietarioId);
        scope = { ...scope, ownerIds, includeUnassigned: false };
      }
      const snapshot = await ReportsService.getFunnelSnapshot(
        tenantId,
        { pipelineId, period },
        scope,
      );
      const total = snapshot.summary?.totalEntered || 0;
      const valorTotal = snapshot.summary?.totalValue || 0;
      const estimadoTotal = snapshot.summary?.estimatedValue || 0;
      return {
        snapshot,
        data: {
          currency: env.CURRENCY,
          total,
          valorTotal,
          estimadoTotal,
          ticketMedio: total ? Math.round(valorTotal / total) : 0,
          etapas: snapshot.stages.map((stage) => ({
            stageId: stage.stageId,
            nombre: stage.nombre,
            color: stage.color,
            orden: stage.orden,
            esFinal: stage.esFinal,
            count: stage.entered,
            importe: stage.value,
            estimado: stage.estimatedValue,
          })),
          oportunidades: snapshot.opportunities,
          alcance: isAuthScopeV2Enabled() ? alcance || "grupo" : legacyScope,
        },
      };
    }

    // Embudo por etapa: una sola foto para pantalla, CSV, PDF y schedules.
    app.get(
      "/api/reportes/embudo",
      async (req: FastifyRequest<{ Querystring: OperationalFunnelQuery }>) =>
        (await operationalFunnel(req)).data,
    );

    app.get(
      "/api/reportes/embudo/export",
      async (
        req: FastifyRequest<{ Querystring: OperationalFunnelQuery }>,
        res: FastifyReply,
      ) => {
        const { snapshot, data } = await operationalFunnel(req);
        if (req.query.format === "csv") {
          res.header("Content-Type", "text/csv; charset=utf-8");
          res.header(
            "Content-Disposition",
            'attachment; filename="reporte-embudo.csv"',
          );
          return res.send(
            toCsv(
              ["id", "stageId", "importe", "probabilidad"],
              snapshot.opportunities,
            ),
          );
        }
        if (req.query.format === "pdf") {
          const buffer = await ReportSchedulerService.generatePDF(
            {
              name: "Embudo",
              reportType: "funnel",
            } as any,
            snapshot,
          );
          res.header("Content-Type", "application/pdf");
          res.header(
            "Content-Disposition",
            'attachment; filename="reporte-embudo.pdf"',
          );
          return res.send(buffer);
        }
        return res.code(400).send({ error: "format debe ser csv o pdf" });
      },
    );

    app.get("/api/reportes/propietarios", async (req) => {
      const actor = {
        id: req.user!.id,
        role: req.user!.role,
        tenantId: req.tenantId || "",
      };
      const scope = await resolveVisibilityScope(pool, actor, req.query);
      return db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          role: users.role,
          activo: users.activo,
        })
        .from(users)
        .where(
          and(
            eq(users.tenantId, actor.tenantId),
            eq(users.activo, true),
            scope.ownerIds ? inArray(users.id, scope.ownerIds) : undefined,
          ),
        )
        .orderBy(asc(users.name));
    });

    // Serie mensual: oportunidades e importe por mes de creación (últimos N meses)
    app.get(
      "/api/reportes/mensual",
      async (
        req: FastifyRequest<{
          Querystring: {
            meses?: string;
            pipelineId?: string;
            alcance?: string;
            propietarioId?: string;
          };
        }>,
      ) => {
        const meses = Math.min(
          24,
          Math.max(3, parseInt(req.query.meses || "12")),
        );
        const { pipelineId } = req.query;
        const conds = [
          sql`${oportunidades.createdAt} >= date_trunc('month', now()) - (${meses} - 1) * interval '1 month'`,
        ];
        if (pipelineId) conds.push(eq(oportunidades.pipelineId, pipelineId));
        if (isAuthScopeV2Enabled()) {
          const scope = await resolveVisibilityScope(
            pool,
            {
              id: req.user!.id,
              role: req.user!.role,
              tenantId: req.tenantId || "",
            },
            req.query,
          );
          conds.push(
            buildOwnerVisibilityCondition(oportunidades.propietarioId, scope),
          );
        }
        const rows = await db
          .select({
            mes: sql<string>`to_char(date_trunc('month', ${oportunidades.createdAt}), 'YYYY-MM')`,
            count: count(),
            importe: sql<number>`coalesce(sum(${oportunidades.importe}), 0)`,
          })
          .from(oportunidades)
          .where(and(...conds))
          .groupBy(sql`date_trunc('month', ${oportunidades.createdAt})`)
          .orderBy(sql`date_trunc('month', ${oportunidades.createdAt})`);
        const map = new Map(
          rows.map((r) => [
            r.mes,
            { count: Number(r.count), importe: Number(r.importe) },
          ]),
        );
        const serie = [];
        const now = new Date();
        for (let i = meses - 1; i >= 0; i--) {
          const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
          const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
          const nombre = d
            .toLocaleDateString("es-MX", { month: "short" })
            .replace(".", "");
          serie.push({
            mes: key,
            nombre,
            ...(map.get(key) || { count: 0, importe: 0 }),
          });
        }
        return { currency: env.CURRENCY, serie };
      },
    );

    // Fase 3 — Reporte de actividad (timeline por tipo + filtros de fecha)
    app.get(
      "/api/reportes/actividad",
      async (
        req: FastifyRequest<{
          Querystring: {
            desde?: string;
            hasta?: string;
            tipo?: string;
            alcance?: string;
            propietarioId?: string;
          };
        }>,
      ) => {
        const conds = [];
        if (isAuthScopeV2Enabled()) {
          const actor = {
            id: req.user!.id,
            role: req.user!.role,
            tenantId: req.tenantId || "",
          };
          const scope = await resolveVisibilityScope(pool, actor, req.query);
          conds.push(
            buildEntityVisibilityCondition(
              activities.entityType,
              activities.entityId,
              actor,
              scope,
            ),
          );
        }
        if (req.query.desde)
          conds.push(
            sql`${activities.createdAt} >= ${new Date(req.query.desde)}`,
          );
        if (req.query.hasta)
          conds.push(
            sql`${activities.createdAt} <= ${new Date(req.query.hasta)}`,
          );
        if (req.query.tipo) conds.push(eq(activities.tipo, req.query.tipo));
        const where = conds.length ? and(...conds) : undefined;

        const [totalRow] = await db
          .select({ count: count() })
          .from(activities)
          .where(where);

        const porTipo = await db
          .select({ tipo: activities.tipo, count: count() })
          .from(activities)
          .where(where)
          .groupBy(activities.tipo)
          .orderBy(desc(count()));

        const recientes = await db
          .select()
          .from(activities)
          .where(where)
          .orderBy(desc(activities.createdAt))
          .limit(20);

        // Serie diaria últimos 30 días (con mismos filtros)
        const serieConds = [
          sql`${activities.createdAt} >= now() - interval '30 days'`,
          ...conds,
        ];
        const serie = await db
          .select({
            dia: sql<string>`to_char(date_trunc('day', ${activities.createdAt}), 'YYYY-MM-DD')`,
            count: count(),
          })
          .from(activities)
          .where(and(...serieConds))
          .groupBy(sql`date_trunc('day', ${activities.createdAt})`)
          .orderBy(sql`date_trunc('day', ${activities.createdAt})`);

        return {
          total: Number(totalRow.count),
          porTipo: porTipo.map((r) => ({
            tipo: r.tipo,
            count: Number(r.count),
          })),
          serie: serie.map((r) => ({ dia: r.dia, count: Number(r.count) })),
          recientes,
        };
      },
    );

    // Fase 3 — Leaderboard de vendedores (oportunidades por propietario)
    app.get(
      "/api/reportes/vendedores",
      async (
        req: FastifyRequest<{
          Querystring: {
            pipelineId?: string;
            desde?: string;
            hasta?: string;
            alcance?: string;
            propietarioId?: string;
          };
        }>,
      ) => {
        const conds = [sql`${oportunidades.propietarioId} is not null`];
        if (isAuthScopeV2Enabled()) {
          const scope = await resolveVisibilityScope(
            pool,
            {
              id: req.user!.id,
              role: req.user!.role,
              tenantId: req.tenantId || "",
            },
            req.query,
          );
          conds.push(
            buildOwnerVisibilityCondition(oportunidades.propietarioId, scope),
          );
        }
        if (req.query.pipelineId)
          conds.push(eq(oportunidades.pipelineId, req.query.pipelineId));
        if (req.query.desde)
          conds.push(
            sql`${oportunidades.createdAt} >= ${new Date(req.query.desde)}`,
          );
        if (req.query.hasta)
          conds.push(
            sql`${oportunidades.createdAt} <= ${new Date(req.query.hasta)}`,
          );

        const rows = await db
          .select({
            propietarioId: oportunidades.propietarioId,
            nombre: users.name,
            email: users.email,
            count: count(),
            valorTotal: sql<number>`coalesce(sum(${oportunidades.importe}), 0)`,
            estimado: sql<number>`coalesce(sum(${oportunidades.importe} * coalesce(${oportunidades.probabilidad}, 50) / 100.0), 0)`,
          })
          .from(oportunidades)
          .leftJoin(users, eq(oportunidades.propietarioId, users.id))
          .where(and(...conds))
          .groupBy(oportunidades.propietarioId, users.name, users.email)
          .orderBy(desc(sql`coalesce(sum(${oportunidades.importe}), 0)`));

        return {
          currency: env.CURRENCY,
          vendedores: rows.map((r) => ({
            propietarioId: r.propietarioId,
            nombre: r.nombre || "(sin asignar)",
            email: r.email || "",
            count: Number(r.count),
            valorTotal: Number(r.valorTotal || 0),
            estimado: Math.round(Number(r.estimado || 0)),
          })),
        };
      },
    );

    // Fase 3 — Reporte agregado de campañas de email
    app.get("/api/reportes/campanas", async () => {
      // Sin ownership persistente del tracking histórico no hay agregado seguro.
      if (isAuthScopeV2Enabled()) {
        return { currency: env.CURRENCY, campanas: [] };
      }
      const camps = await db
        .select()
        .from(emailCampaigns)
        .orderBy(desc(emailCampaigns.createdAt));

      const tracking = await db
        .select({
          campaignId: emailTracking.campaignId,
          tipo: emailTracking.tipo,
          count: count(),
        })
        .from(emailTracking)
        .where(sql`${emailTracking.campaignId} is not null`)
        .groupBy(emailTracking.campaignId, emailTracking.tipo);

      const byCampaign = new Map<
        string,
        { sent: number; opens: number; clicks: number; unsubscribes: number }
      >();
      for (const t of tracking) {
        if (!t.campaignId) continue;
        const e = byCampaign.get(t.campaignId) || {
          sent: 0,
          opens: 0,
          clicks: 0,
          unsubscribes: 0,
        };
        const n = Number(t.count);
        if (t.tipo === "sent") e.sent += n;
        if (t.tipo === "open") e.opens += n;
        if (t.tipo === "click") e.clicks += n;
        if (t.tipo === "unsubscribe") e.unsubscribes += n;
        byCampaign.set(t.campaignId, e);
      }

      return {
        currency: env.CURRENCY,
        campanas: camps.map((c) => {
          const s = byCampaign.get(c.id) || {
            sent: 0,
            opens: 0,
            clicks: 0,
            unsubscribes: 0,
          };
          return {
            id: c.id,
            nombre: c.nombre,
            asunto: c.asunto,
            estado: c.estado,
            programadaPara: c.programadaPara,
            enviadaEn: c.enviadaEn,
            sent: s.sent,
            opens: s.opens,
            clicks: s.clicks,
            unsubscribes: s.unsubscribes,
            openRate: s.sent ? Math.round((s.opens / s.sent) * 100) : 0,
            clickRate: s.sent ? Math.round((s.clicks / s.sent) * 100) : 0,
          };
        }),
      };
    });

    // Fase 3 — Resumen de tareas (pendientes/completadas por prioridad)
    app.get("/api/reportes/tareas", async (req) => {
      const scope = isAuthScopeV2Enabled()
        ? await resolveVisibilityScope(
            pool,
            {
              id: req.user!.id,
              role: req.user!.role,
              tenantId: req.tenantId || "",
            },
            req.query,
          )
        : undefined;
      const visibility = scope
        ? buildOwnerVisibilityCondition(tareas.asignadoId, scope)
        : undefined;
      const porEstado = await db
        .select({ estado: tareas.estado, count: count() })
        .from(tareas)
        .where(visibility)
        .groupBy(tareas.estado);
      const porPrioridad = await db
        .select({ prioridad: tareas.prioridad, count: count() })
        .from(tareas)
        .where(and(sql`${tareas.estado} != 'completada'`, visibility))
        .groupBy(tareas.prioridad);
      const [vencidas] = await db
        .select({ count: count() })
        .from(tareas)
        .where(
          and(
            sql`${tareas.vencimiento} < now()`,
            sql`${tareas.estado} != 'completada'`,
            visibility,
          ),
        );
      return {
        porEstado: porEstado.map((r) => ({
          estado: r.estado,
          count: Number(r.count),
        })),
        porPrioridad: porPrioridad.map((r) => ({
          prioridad: r.prioridad,
          count: Number(r.count),
        })),
        vencidas: Number(vencidas.count),
      };
    });

    const { registerLeadScoringRoutes } =
      await import("../routes/leadScoring.js");
    await registerLeadScoringRoutes(app);

    // Automatizaciones
    app.get("/api/automatizaciones", async (req) =>
      visibleOperationalRows(
        await db
          .select()
          .from(automatizaciones)
          .orderBy(desc(automatizaciones.createdAt)),
        "automatizacion",
        req,
      ),
    );
    app.post("/api/automatizaciones", async (req, res) => {
      const [auto] = await db
        .insert(automatizaciones)
        .values(req.body as any)
        .returning();
      await registerOperationalResource(
        "automatizacion",
        auto.id,
        operationalActor(req),
      );
      return res.code(201).send(auto);
    });
    app.put(
      "/api/automatizaciones/:id",
      {
        schema: {
          params: {
            type: "object",
            properties: { id: { type: "string" } },
            required: ["id"],
          },
        },
      },
      async (req, res) => {
        const body = stripReadonly(req.body as Record<string, any>);
        const [auto] = await db
          .update(automatizaciones)
          .set({ ...body, updatedAt: new Date() })
          .where(eq(automatizaciones.id, (req as any).params.id))
          .returning();
        return auto;
      },
    );

    app.delete(
      "/api/automatizaciones/:id",
      {
        schema: {
          params: {
            type: "object",
            properties: { id: { type: "string" } },
            required: ["id"],
          },
        },
      },
      async (req, res) => {
        await db
          .delete(automatizaciones)
          .where(eq(automatizaciones.id, (req as any).params.id));
        return { ok: true };
      },
    );

    // Email templates
    app.get("/api/email-templates", async (req) =>
      visibleOperationalRows(
        await db
          .select()
          .from(emailTemplates)
          .orderBy(desc(emailTemplates.createdAt)),
        "email-template",
        req,
      ),
    );
    app.post("/api/email-templates", async (req, res) => {
      const [tpl] = await db
        .insert(emailTemplates)
        .values(req.body as any)
        .returning();
      await registerOperationalResource(
        "email-template",
        tpl.id,
        operationalActor(req),
      );
      return res.code(201).send(tpl);
    });
    app.put(
      "/api/email-templates/:id",
      async (
        req: FastifyRequest<{
          Params: EmailTemplateParams;
          Body: Record<string, any>;
        }>,
        res,
      ) => {
        const body = stripReadonly(req.body);
        const [tpl] = await db
          .update(emailTemplates)
          .set({ ...body, updatedAt: new Date() })
          .where(eq(emailTemplates.id, req.params.id))
          .returning();
        if (!tpl) return res.code(404).send({ error: "No encontrada" });
        return tpl;
      },
    );
    app.delete(
      "/api/email-templates/:id",
      async (req: FastifyRequest<{ Params: EmailTemplateParams }>, res) => {
        await db
          .delete(emailTemplates)
          .where(eq(emailTemplates.id, req.params.id));
        return { ok: true };
      },
    );

    // Email campaigns
    app.get("/api/email-campaigns", async (req) =>
      visibleOperationalRows(
        await db
          .select()
          .from(emailCampaigns)
          .orderBy(desc(emailCampaigns.createdAt)),
        "email-campaign",
        req,
      ),
    );
    app.post("/api/email-campaigns", async (req, res) => {
      const [campaign] = await db
        .insert(emailCampaigns)
        .values(req.body as any)
        .returning();
      await registerOperationalResource(
        "email-campaign",
        campaign.id,
        operationalActor(req),
      );
      // Fase 2: si tiene fecha futura, encolar envío diferido
      if (campaign.programadaPara && campaign.estado !== "enviada") {
        try {
          const when =
            campaign.programadaPara instanceof Date
              ? campaign.programadaPara
              : new Date(campaign.programadaPara);
          await scheduleCampaignSend(campaign.id, when, {
            actorId: req.user!.id,
            tenantId: req.tenantId || "",
          });
        } catch (err) {
          console.error("No se pudo agendar campaña:", err);
        }
      }
      return res.code(201).send(campaign);
    });
    app.post(
      "/api/email-campaigns/:id/send",
      async (req: FastifyRequest<{ Params: EmailCampaignParams }>, res) => {
        if (isAuthScopeV2Enabled()) {
          try {
            return await sendCampaignEmail(req.params.id, {
              actorId: req.user!.id,
              tenantId: req.tenantId || "",
              listaId: (req.body as any)?.listaId,
            });
          } catch (error: any) {
            if (error?.code === "WORKER_UNAUTHORIZED") {
              return res
                .code(403)
                .send({ error: "Actor no autorizado", code: "FORBIDDEN" });
            }
            if (
              ["CAMPAIGN_NOT_FOUND", "LIST_NOT_FOUND"].includes(error?.message)
            ) {
              return res.code(404).send({ error: "No encontrada" });
            }
            throw error;
          }
        }
        const [campaign] = await db
          .select()
          .from(emailCampaigns)
          .where(eq(emailCampaigns.id, req.params.id))
          .limit(1);
        if (!campaign)
          return res.code(404).send({ error: "Campaña no encontrada" });
        if (!campaign.templateId)
          return res
            .code(400)
            .send({ error: "Campaña sin plantilla asignada" });

        const [tpl] = await db
          .select()
          .from(emailTemplates)
          .where(eq(emailTemplates.id, campaign.templateId))
          .limit(1);
        if (!tpl)
          return res.code(400).send({ error: "Plantilla no encontrada" });

        // Obtener contactos: si hay listaId, usar miembros de la lista; sino todos
        // Excluir contactos con suscripción cancelada (estado = 'cancelado')
        let contacts;
        if (campaign.listaId) {
          // Usar miembros de la lista
          const members = await db
            .select({
              id: contactos.id,
              nombre: contactos.nombre,
              email: contactos.email,
            })
            .from(contactListMembers)
            .innerJoin(
              contactos,
              eq(contactListMembers.contactoId, contactos.id),
            )
            .where(eq(contactListMembers.listId, campaign.listaId));
          contacts = members;
        } else {
          // Todos los contactos, pero excluir suscripciones canceladas
          const subs = await db
            .select({ contactoId: emailSubscriptions.contactoId })
            .from(emailSubscriptions)
            .where(eq(emailSubscriptions.estado, "cancelado"));
          const canceledIds = new Set(subs.map((s) => s.contactoId));
          const allContacts = await db.select().from(contactos);
          contacts = allContacts.filter((c) => !canceledIds.has(c.id));
        }

        let sent = 0;
        for (const contact of contacts) {
          if (contact.email) {
            const html = renderTemplate(tpl.contenidoHtml, {
              nombre: contact.nombre,
              email: contact.email,
            });
            const text = renderTemplate(tpl.contenidoTexto || "", {
              nombre: contact.nombre,
              email: contact.email,
            });
            await sendEmail({
              to: contact.email,
              subject: campaign.asunto,
              html,
              text,
              from: `"${campaign.remitenteNombre}" <${campaign.remitenteEmail}>`,
              campaignId: campaign.id,
              contactoId: contact.id,
            });
            await logActivity(
              "email_sent",
              `Email campaña: ${campaign.nombre}`,
              "contacto",
              contact.id,
              req.user?.id,
              {
                campaignId: campaign.id,
                template: tpl.nombre,
                to: contact.email,
              },
            );
            sent++;
          }
        }

        await db
          .update(emailCampaigns)
          .set({
            estado: "enviada",
            enviadaEn: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(emailCampaigns.id, campaign.id));

        return { ok: true, sent };
      },
    );

    app.put(
      "/api/email-campaigns/:id",
      async (
        req: FastifyRequest<{
          Params: EmailCampaignParams;
          Body: Record<string, any>;
        }>,
        res,
      ) => {
        const body = stripReadonly(req.body);
        const [campaign] = await db
          .update(emailCampaigns)
          .set({ ...body, updatedAt: new Date() })
          .where(eq(emailCampaigns.id, req.params.id))
          .returning();
        if (!campaign) return res.code(404).send({ error: "No encontrada" });
        // Re-agendar / cancelar envío programado
        try {
          await cancelJob(getCampaignQueue(), `campaign-${campaign.id}`);
          if (
            campaign.programadaPara &&
            campaign.estado !== "enviada" &&
            new Date(campaign.programadaPara).getTime() > Date.now()
          ) {
            await scheduleCampaignSend(
              campaign.id,
              new Date(campaign.programadaPara),
              { actorId: req.user!.id, tenantId: req.tenantId || "" },
            );
          }
        } catch (err) {
          console.error("No se pudo re-agendar campaña:", err);
        }
        return campaign;
      },
    );

    app.delete(
      "/api/email-campaigns/:id",
      async (req: FastifyRequest<{ Params: EmailCampaignParams }>, res) => {
        await db
          .delete(emailCampaigns)
          .where(eq(emailCampaigns.id, req.params.id));
        return { ok: true };
      },
    );

    // Bulk Actions - Email Campaigns
    app.post(
      "/api/email-campaigns/bulk",
      async (
        req: FastifyRequest<{
          Body: { ids: string[]; action: string; payload: any };
        }>,
      ) => {
        const { ids, action, payload } = req.body;
        if (!ids || !Array.isArray(ids) || ids.length === 0) {
          return {
            succeeded: [],
            failed: [{ id: "", error: "No IDs provided" }],
          };
        }

        const succeeded: string[] = [];
        const failed: { id: string; error: string }[] = [];
        // NOTA: email_campaigns no tiene tenantId ni owner (igual que las
        // rutas single): el límite es el permiso de módulo campañas:w +
        // existencia. Endurecer a ownership es decisión de producto.
        const inScope = (id: string) => eq(emailCampaigns.id, id);

        for (const id of ids) {
          try {
            switch (action) {
              case "delete": {
                const rows = await db
                  .delete(emailCampaigns)
                  .where(inScope(id))
                  .returning({ id: emailCampaigns.id });
                if (!rows.length) throw new Error("No encontrado");
                break;
              }
              case "send": {
                const upd = await db
                  .update(emailCampaigns)
                  .set({ estado: "enviando", enviadaEn: new Date() })
                  .where(inScope(id))
                  .returning({ id: emailCampaigns.id });
                if (!upd.length) throw new Error("No encontrado");
                break;
              }
              case "duplicate":
                throw new Error("No implementado: duplicate");
              default:
                throw new Error(`Unknown action: ${action}`);
            }
            succeeded.push(id);
          } catch (error) {
            failed.push({
              id,
              error: error instanceof Error ? error.message : "Unknown error",
            });
          }
        }

        return { succeeded, failed };
      },
    );

    // Contact Lists
    app.get("/api/contact-lists", async (req) =>
      visibleOperationalRows(
        await db
          .select()
          .from(contactLists)
          .orderBy(desc(contactLists.createdAt)),
        "contact-list",
        req,
      ),
    );
    app.post("/api/contact-lists", async (req, res) => {
      const [list] = await db
        .insert(contactLists)
        .values(req.body as any)
        .returning();
      await registerOperationalResource(
        "contact-list",
        list.id,
        operationalActor(req),
      );
      return res.code(201).send(list);
    });
    app.get(
      "/api/contact-lists/:id",
      async (req: FastifyRequest<{ Params: ContactListParams }>, res) => {
        const [list] = await db
          .select()
          .from(contactLists)
          .where(eq(contactLists.id, req.params.id))
          .limit(1);
        if (!list) return res.code(404).send({ error: "No encontrada" });
        return list;
      },
    );

    app.put(
      "/api/contact-lists/:id",
      async (
        req: FastifyRequest<{
          Params: ContactListParams;
          Body: Record<string, any>;
        }>,
        res,
      ) => {
        const body = stripReadonly(req.body);
        const [list] = await db
          .update(contactLists)
          .set({ ...body, updatedAt: new Date() })
          .where(eq(contactLists.id, req.params.id))
          .returning();
        if (!list) return res.code(404).send({ error: "No encontrada" });
        return list;
      },
    );

    app.delete(
      "/api/contact-lists/:id",
      async (req: FastifyRequest<{ Params: ContactListParams }>, res) => {
        await db.delete(contactLists).where(eq(contactLists.id, req.params.id));
        return { ok: true };
      },
    );

    app.get(
      "/api/contact-lists/:id/members",
      async (req: FastifyRequest<{ Params: ContactListParams }>) => {
        if (isAuthScopeV2Enabled()) {
          const actor = operationalActor(req);
          if (!canPerformScopeAction(actor, "read_unassigned")) return [];
          return db
            .select({
              id: contactListMembers.id,
              listId: contactListMembers.listId,
              contactoId: contactListMembers.contactoId,
              addedAt: contactListMembers.addedAt,
            })
            .from(contactListMembers)
            .innerJoin(
              contactos,
              eq(contactListMembers.contactoId, contactos.id),
            )
            .where(
              and(
                eq(contactListMembers.listId, req.params.id),
                eq(contactos.tenantId, actor.tenantId),
              ),
            );
        }
        return db
          .select()
          .from(contactListMembers)
          .where(eq(contactListMembers.listId, req.params.id));
      },
    );
    app.post(
      "/api/contact-lists/:id/members",
      async (req: FastifyRequest<{ Params: ContactListParams }>, res) => {
        const [member] = await db
          .insert(contactListMembers)
          .values({
            listId: req.params.id,
            contactoId: (req.body as any).contactoId,
          })
          .returning();
        return res.code(201).send(member);
      },
    );
    app.delete(
      "/api/contact-lists/:id/members/:contactoId",
      async (req, res) => {
        await db
          .delete(contactListMembers)
          .where(
            and(
              eq(contactListMembers.listId, (req as any).params.id),
              eq(contactListMembers.contactoId, (req as any).params.contactoId),
            ),
          );
        return { ok: true };
      },
    );

    // Email Subscriptions (Double Opt-in) - admin only
    // Alta manual de suscripciones: solo admin (crea contactos y dispara emails).
    app.post(
      "/api/email-subscriptions",
      { preHandler: requireRole("admin") },
      async (req, res) => {
        const body = req.body as Record<string, any>;
        const { contactoId, listaId, email, nombre } = body;
        const scopeV2 = isAuthScopeV2Enabled();
        // Si no se proporciona contactoId, crear/obtener contacto por email.
        // Las altas nuevas comparten exactamente el contrato de POST /contactos.
        let finalContactoId = contactoId;
        if (!finalContactoId && email) {
          const normalizedEmail = String(email).trim().toLowerCase();
          const conditions = [eq(contactos.email, normalizedEmail)];
          if (scopeV2) conditions.push(...(await contactScopeConditions(req)));
          const [existing] = await db
            .select()
            .from(contactos)
            .where(and(...conditions))
            .limit(1);
          if (existing) {
            finalContactoId = existing.id;
          } else {
            const created = await createCommercialContact(req, {
              ...body,
              nombre: nombre || normalizedEmail,
              email: normalizedEmail,
            });
            if (created.status !== 201) {
              return res.code(created.status).send(created.body);
            }
            finalContactoId = created.contacto!.id;
          }
        }
        if (!finalContactoId) {
          return res.code(400).send({ error: "contactoId o email requeridos" });
        }
        if (scopeV2 && !(await contactoVisibleEnScope(finalContactoId, req))) {
          return res.code(404).send({ error: "Contacto no encontrado" });
        }
        const { randomUUID } = await import("crypto");
        const token = randomUUID();
        const [sub] = await db
          .insert(emailSubscriptions)
          .values({
            tenantId: req.tenantId ?? "default",
            contactoId: finalContactoId,
            listaId,
            token,
            estado: "pendiente",
          })
          .returning();

        // Enviar correo de confirmación (double opt-in)
        const FE = process.env.FRONTEND_URL || "http://localhost:8081";
        const confirmUrl = `${FE}/api/email-subscriptions/confirm/${token}`;
        const [contact] = await db
          .select()
          .from(contactos)
          .where(eq(contactos.id, finalContactoId))
          .limit(1);
        if (contact?.email) {
          await sendEmail({
            to: contact.email,
            subject: "Confirma tu suscripción",
            html: `
            <p>Hola ${contact.nombre || ""},</p>
            <p>Gracias por suscribirte. Por favor confirma tu suscripción haciendo clic en el siguiente enlace:</p>
            <p><a href="${confirmUrl}">${confirmUrl}</a></p>
            <p>Si no solicitaste esta suscripción, ignora este correo.</p>
          `,
            text: `Confirma tu suscripción: ${confirmUrl}`,
            from: `"${env.CURRENCY === "MXN" ? "CRM" : "CRM"}" <noreply@${new URL(FE).hostname}>`,
          });
          await logActivity(
            "subscription_confirmation_sent",
            "Correo de confirmación de suscripción enviado",
            "contacto",
            finalContactoId,
            undefined,
            { token, listaId },
          );
        }
        return res.code(201).send({ ...sub, token: undefined }); // No devolver token en respuesta
      },
    );

    // Email Tracking
    app.get(
      "/api/email-tracking",
      async (
        req: FastifyRequest<{
          Querystring: {
            campaignId?: string;
            contactoId?: string;
            tipo?: string;
            limit?: string;
          };
        }>,
      ) => {
        const { campaignId, contactoId, tipo, limit = "100" } = req.query;
        if (isAuthScopeV2Enabled()) return [];
        const conditions = [];
        if (campaignId)
          conditions.push(eq(emailTracking.campaignId, campaignId));
        if (contactoId)
          conditions.push(eq(emailTracking.contactoId, contactoId));
        if (tipo) conditions.push(eq(emailTracking.tipo, tipo));
        return db
          .select()
          .from(emailTracking)
          .where(and(...conditions))
          .orderBy(desc(emailTracking.createdAt))
          .limit(parseInt(limit));
      },
    );
    app.get(
      "/api/email-tracking/stats/:campaignId",
      async (req: FastifyRequest<{ Params: { campaignId: string } }>, res) => {
        if (isAuthScopeV2Enabled()) {
          return res.code(404).send({ error: "No encontrado" });
        }
        const tipoMap: Record<string, keyof typeof stats> = {
          sent: "sent",
          open: "opens",
          click: "clicks",
          unsubscribe: "unsubscribes",
          bounce: "bounces",
        };
        const tracking = await db
          .select()
          .from(emailTracking)
          .where(eq(emailTracking.campaignId, req.params.campaignId));
        const stats = {
          sent: 0,
          opens: 0,
          clicks: 0,
          unsubscribes: 0,
          bounces: 0,
        };
        for (const t of tracking) {
          const key = tipoMap[t.tipo];
          if (key) stats[key]++;
        }
        return stats;
      },
    );

    // Activities
    app.get(
      "/api/activities",
      async (
        req: FastifyRequest<{
          Querystring: {
            limit?: string;
            offset?: string;
            entityType?: string;
            entityId?: string;
          };
        }>,
      ) => {
        const { limit = "50", offset = "0", entityType, entityId } = req.query;
        const conditions = [];
        if (entityType) conditions.push(eq(activities.entityType, entityType));
        if (entityId) conditions.push(eq(activities.entityId, entityId));
        if (isAuthScopeV2Enabled()) {
          const actor = {
            id: req.user!.id,
            role: req.user!.role,
            tenantId: req.tenantId || "",
          };
          const scope = await resolveVisibilityScope(pool, actor);
          conditions.push(
            buildEntityVisibilityCondition(
              activities.entityType,
              activities.entityId,
              actor,
              scope,
            ),
          );
        }
        const data = await db
          .select({
            id: activities.id,
            tipo: activities.tipo,
            titulo: activities.titulo,
            descripcion: activities.descripcion,
            entityType: activities.entityType,
            entityId: activities.entityId,
            userId: activities.userId,
            metadata: activities.metadata,
            createdAt: activities.createdAt,
            autorNombre: users.name,
            autorEmail: users.email,
          })
          .from(activities)
          .leftJoin(users, eq(activities.userId, users.id))
          .where(and(...conditions))
          .orderBy(desc(activities.createdAt))
          .limit(parseInt(limit))
          .offset(parseInt(offset));
        const [{ count: total }] = await db
          .select({ count: count() })
          .from(activities)
          .where(and(...conditions));
        return { data, total: Number(total) };
      },
    );

    // Activities: alta manual de notas (las automáticas las escribe el sistema).
    // La nota se vincula a su autor como entidad (entityType/entityId NOT NULL).
    app.post(
      "/api/activities",
      async (
        req: FastifyRequest<{
          Body: {
            titulo?: string;
            descripcion?: string;
            entityType?: string;
            entityId?: string;
          };
        }>,
        reply: FastifyReply,
      ) => {
        const titulo = (req.body?.titulo || "").trim();
        const descripcion = (req.body?.descripcion || "").trim();
        if (!titulo || titulo.length > 200) {
          return reply
            .status(400)
            .send({ error: "titulo es requerido (máx. 200 caracteres)" });
        }
        if (descripcion.length > 2000) {
          return reply
            .status(400)
            .send({ error: "descripcion supera 2000 caracteres" });
        }
        const authorId = req.user!.id;
        let entityType = "nota";
        let entityId = authorId;
        const hasEntityLink =
          req.body.entityType !== undefined || req.body.entityId !== undefined;
        if (isAuthScopeV2Enabled() && hasEntityLink) {
          if (
            typeof req.body.entityType !== "string" ||
            typeof req.body.entityId !== "string" ||
            ![
              "oportunidad",
              "tarea",
              "presupuesto",
              "contacto",
              "empresa",
            ].includes(req.body.entityType)
          ) {
            return reply.status(400).send({
              error: "entityType/entityId inválidos para comentar",
            });
          }
          const actor = {
            id: req.user!.id,
            role: req.user!.role,
            tenantId: req.tenantId || "",
          };
          if (
            !(await entidadVisible(
              actor,
              req.body.entityType,
              req.body.entityId,
            ))
          ) {
            return reply.status(404).send({ error: "Entidad no encontrada" });
          }
          entityType = req.body.entityType;
          entityId = req.body.entityId;
        }
        const [row] = await db
          .insert(activities)
          .values({
            tipo: "nota",
            titulo,
            descripcion: descripcion || null,
            entityType,
            entityId,
            userId: authorId,
          })
          .returning();
        return reply.status(201).send(row);
      },
    );

    // Timeline: correos y actividad vinculada a un contacto u oportunidad
    app.get(
      "/api/contactos/:id/timeline",
      async (
        req: FastifyRequest<{
          Params: ContactoParams;
          Querystring: { limit?: string };
        }>,
        res,
      ) => {
        const { limit = "50" } = req.query;
        if (
          isAuthScopeV2Enabled() &&
          !(await contactoVisibleEnScope(req.params.id, req))
        ) {
          return res.code(404).send({ error: "Contacto no encontrado" });
        }
        return db
          .select()
          .from(activities)
          .where(
            and(
              eq(activities.entityType, "contacto"),
              eq(activities.entityId, req.params.id),
            ),
          )
          .orderBy(desc(activities.createdAt))
          .limit(parseInt(limit));
      },
    );

    app.get(
      "/api/oportunidades/:id/timeline",
      async (
        req: FastifyRequest<{
          Params: OportunidadParams;
          Querystring: { limit?: string };
        }>,
        res,
      ) => {
        const { limit = "50" } = req.query;
        if (isAuthScopeV2Enabled()) {
          const scope = await resolveVisibilityScope(pool, {
            id: req.user!.id,
            role: req.user!.role,
            tenantId: req.tenantId || "",
          });
          const [parent] = await db
            .select({ id: oportunidades.id })
            .from(oportunidades)
            .where(
              and(
                eq(oportunidades.id, req.params.id),
                buildOwnerVisibilityCondition(
                  oportunidades.propietarioId,
                  scope,
                ),
              ),
            )
            .limit(1);
          if (!parent) return res.code(404).send({ error: "No encontrada" });
        }
        return db
          .select()
          .from(activities)
          .where(
            and(
              eq(activities.entityType, "oportunidad"),
              eq(activities.entityId, req.params.id),
            ),
          )
          .orderBy(desc(activities.createdAt))
          .limit(parseInt(limit));
      },
    );

    // SSO Routes (SAML/OIDC)
    await registerSamlRoutes(app);
    await registerOidcRoutes(app);

    // SCIM Routes (require separate auth via bearer token)
    await registerSCIMRoutes(app);

    // Load tenant SSO configs on startup
    await loadTenantSSOConfigs(app);

    // Field Permission Routes
    await registerFieldPermissionRoutes(app);

    // Reports Routes
    async function reportsVisibilityScope(request: FastifyRequest) {
      if (!isAuthScopeV2Enabled()) return undefined;
      return resolveVisibilityScope(
        pool,
        {
          id: request.user!.id,
          role: request.user!.role,
          tenantId: request.tenantId || "",
        },
        request.query,
      );
    }

    app.get(
      "/api/reportes/funnel",
      async (request: FastifyRequest, reply: FastifyReply) => {
        const tenantId = request.tenantId || "default";
        const { pipelineId, period = "30d" } = request.query as {
          pipelineId?: string;
          period?: string;
        };
        const data = await ReportsService.getFunnelMetrics(
          tenantId,
          { pipelineId, period },
          await reportsVisibilityScope(request),
        );
        return data;
      },
    );

    app.get(
      "/api/reportes/velocity",
      async (request: FastifyRequest, reply: FastifyReply) => {
        const tenantId = request.tenantId || "default";
        const { period = "12w" } = request.query as { period?: string };
        const data = await ReportsService.getVelocity(
          tenantId,
          { period },
          await reportsVisibilityScope(request),
        );
        return data;
      },
    );

    app.get(
      "/api/reportes/forecast",
      async (request: FastifyRequest, reply: FastifyReply) => {
        const tenantId = request.tenantId || "default";
        const { period = "6m" } = request.query as { period?: string };
        const data = await ReportsService.getForecast(
          tenantId,
          { period },
          await reportsVisibilityScope(request),
        );
        return data;
      },
    );

    app.get(
      "/api/reportes/rep-performance",
      async (request: FastifyRequest, reply: FastifyReply) => {
        const tenantId = request.tenantId || "default";
        const { period = "4w" } = request.query as { period?: string };
        const data = await ReportsService.getRepPerformance(
          tenantId,
          { period },
          await reportsVisibilityScope(request),
        );
        return data;
      },
    );

    app.get(
      "/api/reportes/cohort-retention",
      async (request: FastifyRequest, reply: FastifyReply) => {
        const tenantId = request.tenantId || "default";
        const { months = "12" } = request.query as { months?: string };
        const data = await ReportsService.getCohortRetention(
          tenantId,
          { months: parseInt(months) },
          await reportsVisibilityScope(request),
        );
        return data;
      },
    );

    app.get(
      "/api/reportes/schedule",
      async (request: FastifyRequest, reply: FastifyReply) => {
        const tenantId = request.tenantId || "default";
        const data = await ReportsService.listSchedules(
          tenantId,
          request.user?.id,
        );
        return data;
      },
    );

    app.post(
      "/api/reportes/schedule",
      async (request: FastifyRequest, reply: FastifyReply) => {
        try {
          const tenantId = request.tenantId || "default";
          const data = await ReportsService.createSchedule({
            ...(request.body as any),
            tenantId,
            userId: request.user?.id,
          });
          return reply.code(201).send(data);
        } catch (err: any) {
          return reply
            .code(400)
            .send({ error: err?.message || "Datos inválidos" });
        }
      },
    );

    // Ownership: un schedule solo lo ve/modifica su dueño o un admin del mismo tenant.
    // Se responde 404 (no 403) para no revelar existencia ajena.
    async function schedulePropio(
      request: FastifyRequest,
      reply: FastifyReply,
      id: string,
    ) {
      const data = await ReportsService.getSchedule(id);
      const tenantId = request.tenantId || "default";
      const isAdmin = request.user?.role === "admin";
      if (
        !data ||
        data.tenantId !== tenantId ||
        (!isAdmin && data.userId !== request.user?.id)
      ) {
        reply.code(404).send({ error: "No encontrado" });
        return null;
      }
      return data;
    }
    app.get(
      "/api/reportes/schedule/:id",
      async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const data = await schedulePropio(request, reply, id);
        if (!data) return;
        return data;
      },
    );

    app.put(
      "/api/reportes/schedule/:id",
      async (request: FastifyRequest, reply: FastifyReply) => {
        try {
          const { id } = request.params as { id: string };
          const own = await schedulePropio(request, reply, id);
          if (!own) return;
          const { tenantId, userId, ...body } = request.body as any;
          void tenantId;
          void userId;
          const data = await ReportsService.updateSchedule(id, body);
          if (!data) return reply.code(404).send({ error: "No encontrado" });
          return data;
        } catch (err: any) {
          return reply
            .code(400)
            .send({ error: err?.message || "Datos inválidos" });
        }
      },
    );

    app.delete(
      "/api/reportes/schedule/:id",
      async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const own = await schedulePropio(request, reply, id);
        if (!own) return;
        await ReportsService.deleteSchedule(id);
        return { ok: true };
      },
    );

    app.post(
      "/api/reportes/refresh",
      async (request: FastifyRequest, reply: FastifyReply) => {
        const tenantId = request.tenantId || "default";
        const data = await ReportsService.refreshAll(tenantId);
        return data;
      },
    );

    // ── Meeting Scheduler ──
    app.get(
      "/api/reuniones/tipos",
      async (request: FastifyRequest, reply: FastifyReply) => {
        const tenantId = request.tenantId || "default";
        const userId = request.user?.id;
        const { soloActivos } = request.query as { soloActivos?: string };
        const data = await MeetingSchedulerService.listMeetingTypes(
          tenantId,
          userId,
          soloActivos === "true",
        );
        return { data };
      },
    );

    // Los tipos los gestiona el admin (la UI los oculta al resto: "reuniones"
    // no está en MODULOS). Lecturas autenticadas con scope de tenant (404 si es ajeno).
    async function tipoPropio(
      request: FastifyRequest,
      reply: FastifyReply,
      id: string,
    ) {
      const data = await MeetingSchedulerService.getMeetingType(id);
      const tenantId = request.tenantId || "default";
      if (!data || (data as any).tenantId !== tenantId) {
        reply.status(404).send({ error: "No encontrado" });
        return null;
      }
      return data;
    }
    const EMAIL_REUNION = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

    app.get(
      "/api/reuniones/tipos/:id",
      async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const data = await tipoPropio(request, reply, id);
        if (!data) return;
        return data;
      },
    );

    app.post(
      "/api/reuniones/tipos",
      { preHandler: requireRole("admin") },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const tenantId = request.tenantId || "default";
        const userId = request.user?.id;
        if (!userId) return reply.status(401).send({ error: "No autenticado" });
        const body = request.body as any;
        const slug = String(body?.slug || "").trim();
        if (!slug) return reply.status(400).send({ error: "slug requerido" });
        const existente =
          await MeetingSchedulerService.getMeetingTypeBySlug(slug);
        if (existente && (existente as any).tenantId === tenantId) {
          return reply.status(409).send({ error: "slug en uso" });
        }
        try {
          const data = await MeetingSchedulerService.createMeetingType(
            { ...body, slug },
            userId,
            tenantId,
          );
          return reply.code(201).send(data);
        } catch (err: any) {
          return reply
            .status(400)
            .send({ error: err?.message || "Datos inválidos" });
        }
      },
    );

    app.put(
      "/api/reuniones/tipos/:id",
      { preHandler: requireRole("admin") },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const own = await tipoPropio(request, reply, id);
        if (!own) return;
        const { tenantId, userId, ...body } = request.body as any;
        void tenantId;
        void userId;
        if (body.slug !== undefined && !String(body.slug).trim()) {
          return reply.status(400).send({ error: "slug requerido" });
        }
        const data = await MeetingSchedulerService.updateMeetingType(id, body);
        if (!data) return reply.status(404).send({ error: "No encontrado" });
        return data;
      },
    );

    app.delete(
      "/api/reuniones/tipos/:id",
      { preHandler: requireRole("admin") },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const own = await tipoPropio(request, reply, id);
        if (!own) return;
        await MeetingSchedulerService.deleteMeetingType(id);
        return { ok: true };
      },
    );

    app.post(
      "/api/reuniones/tipos/:id/generar-slots",
      { preHandler: requireRole("admin") },
      async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const own = await tipoPropio(request, reply, id);
        if (!own) return;
        const { inicio, fin, daysAhead } = request.body as {
          inicio: string;
          fin: string;
          daysAhead?: number;
        };
        if (
          !inicio ||
          !fin ||
          Number.isNaN(new Date(inicio).getTime()) ||
          Number.isNaN(new Date(fin).getTime())
        ) {
          return reply
            .status(400)
            .send({ error: "inicio y fin válidos requeridos" });
        }
        const data = await MeetingSchedulerService.generateSlots(
          { meetingTypeId: id, inicio: new Date(inicio), fin: new Date(fin) },
          daysAhead,
        );
        return data;
      },
    );

    app.get(
      "/api/reuniones/tipos/:id/slots",
      async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const own = await tipoPropio(request, reply, id);
        if (!own) return;
        const { from, to } = request.query as { from: string; to: string };
        if (!from || !to)
          return reply.status(400).send({ error: "from y to son requeridos" });
        const data = await MeetingSchedulerService.getAvailableSlots(
          id,
          new Date(from),
          new Date(to),
        );
        return { data };
      },
    );

    app.post(
      "/api/reuniones/slots/:slotId/reservar",
      async (request: FastifyRequest, reply: FastifyReply) => {
        try {
          const { slotId } = request.params as { slotId: string };
          const email = String(
            (request.body as any)?.invitadoEmail || "",
          ).trim();
          if (!EMAIL_REUNION.test(email)) {
            return reply.status(400).send({ error: "invitadoEmail inválido" });
          }
          const data = await MeetingSchedulerService.bookSlot(
            slotId,
            request.body as any,
            {
              tenantId: (request as any).tenantId,
              userId: (request as any).user?.id,
            },
          );
          return data;
        } catch (err: any) {
          return reply
            .status(400)
            .send({ error: err?.message || "No se pudo reservar" });
        }
      },
    );

    app.post(
      "/api/reuniones/slots/:slotId/cancelar",
      async (request: FastifyRequest, reply: FastifyReply) => {
        const { slotId } = request.params as { slotId: string };
        const data = await MeetingSchedulerService.cancelSlot(
          slotId,
          (request as any).tenantId,
        );
        return data;
      },
    );

    app.get(
      "/api/reuniones/mis-reservas",
      async (request: FastifyRequest, reply: FastifyReply) => {
        const userId = request.user?.id;
        if (!userId) return reply.status(401).send({ error: "No autenticado" });
        const data = await MeetingSchedulerService.getUserBookings(userId);
        return { data };
      },
    );

    // ── Push Notifications (requieren sesión; la clave pública está en /api/push/vapid-key público) ──
    app.post(
      "/api/push/subscribe",
      async (request: FastifyRequest, reply: FastifyReply) => {
        const userId = request.user?.id;
        const tenantId = request.tenantId || "default";
        if (!userId) return reply.status(401).send({ error: "No autenticado" });

        const { endpoint, keys } = request.body as {
          endpoint: string;
          keys: { p256dh: string; auth: string };
        };

        // Store in DB
        const { pushSubscriptions } = await import("../db/schema.js");
        const { db } = await import("../db/index.js");
        const { eq, and } = await import("drizzle-orm");

        // Check if already exists
        const [existing] = await db
          .select()
          .from(pushSubscriptions)
          .where(eq(pushSubscriptions.endpoint, endpoint))
          .limit(1);

        if (existing) {
          await db
            .update(pushSubscriptions)
            .set({
              p256dh: keys.p256dh,
              auth: keys.auth,
              userId,
              tenantId,
              updatedAt: new Date(),
            })
            .where(eq(pushSubscriptions.endpoint, endpoint));
        } else {
          await db.insert(pushSubscriptions).values({
            endpoint,
            p256dh: keys.p256dh,
            auth: keys.auth,
            userId,
            tenantId,
          });
        }

        return { ok: true };
      },
    );

    app.post(
      "/api/push/unsubscribe",
      async (request: FastifyRequest, reply: FastifyReply) => {
        const userId = request.user?.id;
        if (!userId) return reply.status(401).send({ error: "No autenticado" });

        const { endpoint } = request.body as { endpoint: string };

        const { pushSubscriptions } = await import("../db/schema.js");
        const { db } = await import("../db/index.js");
        const { eq, and } = await import("drizzle-orm");

        await db
          .delete(pushSubscriptions)
          .where(
            and(
              eq(pushSubscriptions.endpoint, endpoint),
              eq(pushSubscriptions.userId, userId),
            ),
          );

        return { ok: true };
      },
    );

    // Send push notification (admin only)
    app.post(
      "/api/push/send",
      async (request: FastifyRequest, reply: FastifyReply) => {
        const userId = request.user?.id;
        if (!userId || request.user?.role !== "admin")
          return reply.status(403).send({ error: "Solo admins" });

        const { userIds, title, body, data, icon } = request.body as {
          userIds?: string[];
          title: string;
          body: string;
          data?: any;
          icon?: string;
        };

        const { pushSubscriptions } = await import("../db/schema.js");
        const { db } = await import("../db/index.js");
        const { eq, inArray } = await import("drizzle-orm");

        const conditions =
          userIds && userIds.length > 0
            ? inArray(pushSubscriptions.userId, userIds)
            : undefined;

        const subscriptions = await db
          .select()
          .from(pushSubscriptions)
          .where(conditions);

        const webPush = await getWebPush();
        const vapid = await getVapidKeys();
        webPush.setVapidDetails(
          env.VAPID_SUBJECT,
          vapid.publicKey,
          vapid.privateKey,
        );

        const results = await Promise.allSettled(
          subscriptions.map(async (sub) => {
            try {
              await webPush.sendNotification(
                {
                  endpoint: sub.endpoint,
                  keys: { p256dh: sub.p256dh, auth: sub.auth },
                },
                JSON.stringify({
                  title,
                  body,
                  data,
                  icon: icon || "/icon.svg",
                }),
              );
              return { endpoint: sub.endpoint, success: true };
            } catch (error: any) {
              if (error.statusCode === 410 || error.statusCode === 404) {
                // Subscription expired, remove it
                await db
                  .delete(pushSubscriptions)
                  .where(eq(pushSubscriptions.endpoint, sub.endpoint));
              }
              return {
                endpoint: sub.endpoint,
                success: false,
                error: error.message,
              };
            }
          }),
        );

        return { results };
      },
    );
  });
}
