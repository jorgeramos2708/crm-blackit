import { db, pool } from "../db/index.js";
import { tareas } from "../db/schema.js";
import { and, eq } from "drizzle-orm";
import { sendCampaignEmail, WorkerAuthorizationError } from "./campaigns.js";
import { processSequenceStep } from "./emailSequences.js";
import { logActivity } from "./automatizaciones.js";
import { resolveExecutionActor } from "./operationalScope.js";
import {
  buildOwnerVisibilityCondition,
  isAuthScopeV2Enabled,
  resolveVisibilityScope,
} from "./scope.js";
import type { JobActorContext } from "./queues.js";

export interface ScopedJobData extends Partial<JobActorContext> {
  campaignId?: string;
  enrollmentId?: string;
  taskId?: string;
  listaId?: string;
}

function requireJobActor(data: ScopedJobData): JobActorContext {
  if (!isAuthScopeV2Enabled()) return { actorId: "", tenantId: "" };
  if (!data.actorId || !data.tenantId) throw new WorkerAuthorizationError();
  return { actorId: data.actorId, tenantId: data.tenantId };
}

export async function processCampaignJob(data: ScopedJobData) {
  if (!data.campaignId) throw new Error("campaignId requerido");
  if (!isAuthScopeV2Enabled()) {
    return sendCampaignEmail(data.campaignId, {});
  }
  const actor = requireJobActor(data);
  return sendCampaignEmail(data.campaignId, {
    actorId: actor.actorId,
    tenantId: actor.tenantId,
    ...(data.listaId ? { listaId: data.listaId } : {}),
  });
}

export async function processSequenceJob(data: ScopedJobData) {
  if (!data.enrollmentId) throw new Error("enrollmentId requerido");
  if (!isAuthScopeV2Enabled()) return processSequenceStep(data.enrollmentId);
  const actor = requireJobActor(data);
  return processSequenceStep(data.enrollmentId, actor);
}

export async function processTaskDueJob(data: ScopedJobData) {
  if (!data.taskId) throw new Error("taskId requerido");
  let visibility;
  let activityActorId: string | undefined;
  if (isAuthScopeV2Enabled()) {
    const jobActor = requireJobActor(data);
    const actor = await resolveExecutionActor(
      jobActor.actorId,
      jobActor.tenantId,
    );
    if (!actor) throw new WorkerAuthorizationError();
    const scope = await resolveVisibilityScope(pool, actor);
    visibility = buildOwnerVisibilityCondition(tareas.asignadoId, scope);
    activityActorId = actor.id;
  }

  const [task] = await db
    .select()
    .from(tareas)
    .where(and(eq(tareas.id, data.taskId), visibility))
    .limit(1);
  // No existe o ya no está en alcance: se omite sin oráculo ni side effects.
  if (!task || task.estado === "completada" || task.estado === "cancelada") {
    return { skipped: true };
  }
  await logActivity(
    "task_due",
    `Tarea por vencer: ${task.titulo}`,
    task.entityType || "tarea",
    task.entityId || task.id,
    isAuthScopeV2Enabled() ? activityActorId : task.asignadoId || undefined,
    { prioridad: task.prioridad, vencimiento: task.vencimiento },
  );
  console.log(`Recordatorio tarea ${task.titulo}`);
  return { skipped: false };
}
