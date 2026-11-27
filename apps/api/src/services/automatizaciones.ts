import { db, pool } from "../db/index.js";
import {
  automatizaciones,
  oportunidades,
  pipelineStages,
  emailTemplates,
  users,
  contactos,
  activities,
  tareas,
  emailSubscriptions,
  presupuestos,
} from "../db/schema.js";
import { eq, and } from "drizzle-orm";
import { sendEmail } from "./email.js";
import { scheduleAction } from "./queues.js";
import {
  buildOwnerVisibilityCondition,
  canAssignOwner,
  isAuthScopeV2Enabled,
  resolveVisibilityScope,
} from "./scope.js";
import { isAdminRole } from "./roles.js";
import { transitionOpportunityStage } from "./pipelineStages.js";
import {
  filterMailingContacts,
  findOperationalResource,
  getOperationalOwnership,
  resolveExecutionActor,
  resolveOperationalExecution,
  type OperationalExecutionContext,
} from "./operationalScope.js";

interface AuthorizedAutomationExecution {
  trigger: { id: string; role: string; tenantId: string };
  owner: OperationalExecutionContext;
  automation: typeof automatizaciones.$inferSelect;
  opportunity: typeof oportunidades.$inferSelect;
}

function automationUnauthorized(): Error {
  return new Error("WORKER_UNAUTHORIZED");
}

async function resolveAutomationExecution(
  context: TriggerContext,
): Promise<AuthorizedAutomationExecution> {
  if (!context.automatizacionId || !context.userId || !context.tenantId) {
    throw automationUnauthorized();
  }
  const trigger = await resolveExecutionActor(context.userId, context.tenantId);
  const ownership = await getOperationalOwnership(
    "automatizacion",
    context.automatizacionId,
  );
  if (!trigger || !ownership || ownership.tenantId !== context.tenantId) {
    throw automationUnauthorized();
  }
  const owner = await resolveOperationalExecution(
    ownership.actorId,
    ownership.tenantId,
    "execute",
  );
  if (!owner) throw automationUnauthorized();
  const [automation] = await db
    .select()
    .from(automatizaciones)
    .where(
      and(
        eq(automatizaciones.id, context.automatizacionId),
        eq(automatizaciones.activo, true),
        eq(automatizaciones.evento, context.evento),
      ),
    )
    .limit(1);
  if (!automation || !context.oportunidadId) throw automationUnauthorized();

  const triggerScope = await resolveVisibilityScope(pool, trigger);
  const [opportunity] = await db
    .select()
    .from(oportunidades)
    .where(
      and(
        eq(oportunidades.id, context.oportunidadId),
        buildOwnerVisibilityCondition(
          oportunidades.propietarioId,
          triggerScope,
        ),
        buildOwnerVisibilityCondition(oportunidades.propietarioId, owner.scope),
      ),
    )
    .limit(1);
  if (!opportunity) throw automationUnauthorized();
  return { trigger, owner, automation, opportunity };
}

interface Condition {
  campo: string;
  operador: string;
  valor: any;
}

interface Action {
  tipo: string;
  [key: string]: any;
}

interface TriggerContext {
  evento: string;
  oportunidadId?: string;
  stageId?: string;
  oldStageId?: string;
  userId?: string;
  tenantId?: string;
  automatizacionId?: string;
  [key: string]: any;
}

const operators: Record<string, (a: any, b: any) => boolean> = {
  equals: (a, b) => a === b,
  not_equals: (a, b) => a !== b,
  contains: (a, b) => String(a).toLowerCase().includes(String(b).toLowerCase()),
  not_contains: (a, b) =>
    !String(a).toLowerCase().includes(String(b).toLowerCase()),
  greater_than: (a, b) => Number(a) > Number(b),
  less_than: (a, b) => Number(a) < Number(b),
  greater_equal: (a, b) => Number(a) >= Number(b),
  less_equal: (a, b) => Number(a) <= Number(b),
  in: (a, b) => Array.isArray(b) && b.includes(a),
  not_in: (a, b) => Array.isArray(b) && !b.includes(a),
};

function evaluateCondition(cond: Condition, context: TriggerContext): boolean {
  const { campo, operador, valor } = cond;
  const fn = operators[operador];
  if (!fn) return false;

  let fieldValue: any;
  const parts = campo.split(".");

  // Navigate nested object properties
  fieldValue = context;
  for (const part of parts) {
    if (fieldValue && typeof fieldValue === "object" && part in fieldValue) {
      fieldValue = fieldValue[part];
    } else {
      fieldValue = undefined;
      break;
    }
  }

  return fn(fieldValue, valor);
}

function evaluateConditions(
  conditions: Condition[] | null | undefined,
  context: TriggerContext,
): boolean {
  if (!conditions || conditions.length === 0) return true;
  return conditions.every((cond) => evaluateCondition(cond, context));
}

async function executeAction(
  action: Action,
  context: TriggerContext,
): Promise<void> {
  const { tipo, ...params } = action;
  const execution = isAuthScopeV2Enabled()
    ? await resolveAutomationExecution(context)
    : null;
  if (execution) {
    if (
      tipo === "update_field" &&
      ![
        "nombre",
        "descripcion",
        "importe",
        "probabilidad",
        "ivaIncluido",
        "fechaCierreEstimada",
      ].includes(params.campo)
    ) {
      throw automationUnauthorized();
    }
    if (tipo === "webhook" && !isAdminRole(execution.owner.actor.role)) {
      throw automationUnauthorized();
    }
  }

  switch (tipo) {
    case "send_email": {
      const { template, destinatario, emailCustom } = params;
      if (template) {
        const [tpl] = await db
          .select()
          .from(emailTemplates)
          .where(eq(emailTemplates.id, template))
          .limit(1);
        const visibleTemplate =
          execution && tpl
            ? await findOperationalResource(
                [tpl],
                "email-template",
                execution.owner.actor,
              )
            : tpl;
        if (visibleTemplate) {
          let toEmail = "";
          if (destinatario === "propietario" && context.oportunidadId) {
            const [opp] = await db
              .select({ propietarioId: oportunidades.propietarioId })
              .from(oportunidades)
              .where(eq(oportunidades.id, context.oportunidadId))
              .limit(1);
            if (opp?.propietarioId) {
              const [user] = await db
                .select({
                  email: users.email,
                  name: users.name,
                  activo: users.activo,
                  tenantId: users.tenantId,
                })
                .from(users)
                .where(eq(users.id, opp.propietarioId))
                .limit(1);
              if (
                !execution ||
                (user?.activo &&
                  user.tenantId === execution.owner.actor.tenantId)
              ) {
                toEmail = user?.email || "";
              }
            }
          } else if (destinatario === "contacto" && context.oportunidadId) {
            const [opp] = await db
              .select({ contactoId: oportunidades.contactoId })
              .from(oportunidades)
              .where(eq(oportunidades.id, context.oportunidadId))
              .limit(1);
            if (opp?.contactoId) {
              const [contacto] = await db
                .select({
                  email: contactos.email,
                  tenantId: contactos.tenantId,
                })
                .from(contactos)
                .where(eq(contactos.id, opp.contactoId))
                .limit(1);
              let contactAllowed = true;
              if (execution && contacto) {
                const allowed = await filterMailingContacts(
                  execution.owner.actor,
                  [{ tenantId: contacto.tenantId }],
                );
                const [subscription] = await db
                  .select({ id: emailSubscriptions.id })
                  .from(emailSubscriptions)
                  .where(
                    and(
                      eq(emailSubscriptions.contactoId, opp.contactoId!),
                      eq(
                        emailSubscriptions.tenantId,
                        execution.owner.actor.tenantId,
                      ),
                      eq(emailSubscriptions.estado, "confirmado"),
                    ),
                  )
                  .limit(1);
                contactAllowed = allowed.length > 0 && !!subscription;
              }
              if (contactAllowed) toEmail = contacto?.email || "";
            }
          }

          if (toEmail) {
            const html = renderTemplate(tpl.contenidoHtml, {
              ...context,
              ...emailCustom,
            });
            const text = renderTemplate(tpl.contenidoTexto || "", {
              ...context,
              ...emailCustom,
            });
            await sendEmail({ to: toEmail, subject: tpl.asunto, html, text });
            await logActivity(
              "email_sent",
              `Email enviado: ${tpl.nombre}`,
              "oportunidad",
              context.oportunidadId || "",
              context.userId,
              { template: tpl.nombre, to: toEmail },
            );
          }
        }
      }
      break;
    }

    case "create_task": {
      const { titulo, descripcion, asignadoA, prioridad, vencimientoDias } =
        params;
      if (context.oportunidadId) {
        const asignadoId = asignadoA || context.userId;
        if (
          execution &&
          !(await canAssignOwner(pool, execution.owner.actor, asignadoId))
        ) {
          throw automationUnauthorized();
        }
        const vencimiento = vencimientoDias
          ? new Date(Date.now() + vencimientoDias * 24 * 60 * 60 * 1000)
          : undefined;
        await db.insert(tareas).values({
          titulo,
          descripcion: descripcion || "",
          estado: "pendiente",
          prioridad: prioridad || "media",
          vencimiento,
          entityType: "oportunidad",
          entityId: context.oportunidadId,
          asignadoId,
          creadoPor: context.userId,
        });
        // Also log activity for audit trail
        await logActivity(
          "task_created",
          titulo,
          "oportunidad",
          context.oportunidadId || "",
          context.userId,
          { descripcion, asignadoA, prioridad, vencimientoDias },
        );
      }
      break;
    }

    case "update_field": {
      const { campo, valor } = params;
      if (context.oportunidadId) {
        const changes: Record<string, any> = {
          [campo]: valor,
          updatedAt: new Date(),
        };
        if (campo === "importe") {
          const [currentQuote] = await db
            .select({ id: presupuestos.id })
            .from(presupuestos)
            .where(
              and(
                eq(presupuestos.oportunidadId, context.oportunidadId),
                eq(presupuestos.esVigente, true),
              ),
            )
            .limit(1);
          if (currentQuote) throw new Error("VALUE_MANAGED_BY_QUOTE");
          changes.importeManual = valor;
        }
        await db
          .update(oportunidades)
          .set(changes)
          .where(eq(oportunidades.id, context.oportunidadId));
      }
      break;
    }

    case "move_stage": {
      const { stageId } = params;
      if (context.oportunidadId && stageId) {
        await transitionOpportunityStage(pool, context.oportunidadId, stageId, {
          userId: context.userId,
        });
      }
      break;
    }

    case "webhook": {
      const { url, method = "POST", headers = {}, body } = params;
      try {
        await fetch(url, {
          method,
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify(body || context),
        });
      } catch (e) {
        console.error("Webhook error:", e);
      }
      break;
    }

    case "notify": {
      const { mensaje, tipo = "info" } = params;
      await logActivity(
        "notification",
        mensaje,
        "oportunidad",
        context.oportunidadId || "",
        context.userId,
        { tipo },
      );
      break;
    }
  }
}

function renderTemplate(template: string, data: Record<string, any>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => data[key] || "");
}

async function logActivity(
  tipo: string,
  titulo: string,
  entityType: string,
  entityId: string,
  userId?: string,
  metadata?: any,
): Promise<void> {
  await db.insert(activities).values({
    tipo,
    titulo,
    entityType,
    entityId,
    userId,
    metadata: metadata || {},
  });
}

export async function processAutomatizaciones(
  context: TriggerContext,
): Promise<void> {
  console.log(
    "[AUTOMATIZACIONES] Processing event:",
    context.evento,
    "for oportunidad:",
    context.oportunidadId,
  );
  const autos = await db
    .select()
    .from(automatizaciones)
    .where(
      and(
        eq(automatizaciones.evento, context.evento),
        eq(automatizaciones.activo, true),
      ),
    );
  console.log(
    "[AUTOMATIZACIONES] Found",
    autos.length,
    "active automatizaciones for event",
  );

  for (const auto of autos) {
    const actionContext: TriggerContext = isAuthScopeV2Enabled()
      ? { ...context, automatizacionId: auto.id }
      : context;
    if (isAuthScopeV2Enabled()) {
      try {
        // No se evalúan condiciones ni se encola nada sin los tres requisitos:
        // trigger activo, dueño operativo y target visible para ambos.
        await resolveAutomationExecution(actionContext);
      } catch {
        continue;
      }
    }
    const conditions = auto.condiciones as Condition[];
    const matches = evaluateConditions(conditions, actionContext);
    console.log(
      "[AUTOMATIZACIONES] Automation",
      auto.nombre,
      "conditions match:",
      matches,
    );
    if (matches) {
      const actions = auto.acciones as Action[];
      for (const action of actions) {
        if (action.tipo && action.delay) {
          // Persistir en BullMQ: sobrevive reinicios, con reintentos
          try {
            await scheduleAction(action, actionContext, Number(action.delay));
            console.log(
              "[AUTOMATIZACIONES] Queued delayed action:",
              action.tipo,
              "delay(s):",
              action.delay,
            );
          } catch (err) {
            console.error(
              "[AUTOMATIZACIONES] Queue failed, running inline:",
              (err as Error)?.message || err,
            );
            setTimeout(
              () => executeAction(action, actionContext),
              action.delay * 1000,
            );
          }
        } else {
          console.log("[AUTOMATIZACIONES] Executing action:", action.tipo);
          await executeAction(action, actionContext);
        }
      }
    }
  }
}

export {
  evaluateCondition,
  evaluateConditions,
  executeAction,
  renderTemplate,
  sendEmail,
  logActivity,
};
