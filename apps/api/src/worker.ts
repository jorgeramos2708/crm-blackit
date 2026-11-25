import "dotenv/config";
import { db, connectDB, closeDB } from "./db/index.js";
import { redis, connectRedis, closeRedis } from "./services/redis.js";
import {
  microsoftGraphSubscriptions,
  apiTokens,
  archivos,
  emailTracking,
  tareas,
  contactos,
  oportunidades,
  pipelineStages,
  users,
} from "./db/schema.js";
import { eq, lt, and, ilike, sql, isNull, gte } from "drizzle-orm";
import { storage, bucketName } from "./services/storage.js";
import {
  getUserGraphClient,
  renewUserSubscription,
} from "./services/microsoftGraph.js";
import { logActivity, executeAction } from "./services/automatizaciones.js";
import { sendEmail } from "./services/email.js";
import { emitEvent } from "./services/webhooks.js";
import { QUEUES, createWorker, closeQueues } from "./services/queues.js";
import { processInboundEmail } from "./services/emailInbound.js";
import {
  processCampaignJob,
  processSequenceJob,
  processTaskDueJob,
} from "./services/jobProcessors.js";
import { ReportSchedulerService } from "./services/reportScheduler.js";
import { shouldRunLegacyWorkerLoops } from "./services/workerPolicy.js";
import os from "os";

const STREAM = "graph:notifications";
const GROUP = "crm-workers";
const CONSUMER = `${os.hostname()}-${process.pid}`;
const IDEMPOTENCY_TTL_SECONDS = 600;
const RENEW_INTERVAL_MS = 30 * 60 * 1000;
const RENEW_AHEAD_MS = 24 * 60 * 60 * 1000;

let running = true;

async function ensureGroup() {
  try {
    await redis.xgroup("CREATE", STREAM, GROUP, "$", "MKSTREAM");
    console.log(`👷 Stream group ${GROUP} listo`);
  } catch (err: any) {
    if (!String(err?.message || err).includes("BUSYGROUP")) throw err;
  }
}

async function processNotification(fields: Record<string, string>) {
  const { subscriptionId, changeType, resourceDataId } = fields;
  if (!subscriptionId) return;

  // Idempotencia: Graph reintenta notificaciones; ignorar repetidas 10 min
  const dedupKey = `graph:notif:${subscriptionId}:${resourceDataId || "noid"}:${changeType || "nochange"}`;
  let fresh = false;
  try {
    fresh =
      (await redis.set(dedupKey, "1", "EX", IDEMPOTENCY_TTL_SECONDS, "NX")) ===
      "OK";
  } catch {
    fresh = true; // sin Redis no se puede deducir: procesar
  }
  if (!fresh) {
    console.log(`⏭️ Notificación duplicada ignorada: ${dedupKey}`);
    return;
  }

  const [sub] = await db
    .select()
    .from(microsoftGraphSubscriptions)
    .where(eq(microsoftGraphSubscriptions.subscriptionId, subscriptionId))
    .limit(1);
  if (!sub) return;
  const userId = sub.userId;

  // Solo mensajes crean/actualizan timeline; el resto solo se notifica
  if (
    resourceDataId &&
    (changeType === "created" || changeType === "updated")
  ) {
    try {
      const client = await getUserGraphClient(userId);
      if (!client) return;
      const msg: any = await client
        .api(`/me/messages/${resourceDataId}`)
        .select("id,subject,from,receivedDateTime,bodyPreview")
        .get();
      const fromAddr: string = msg?.from?.emailAddress?.address || "";
      const subject: string = msg?.subject || "(sin asunto)";

      let contactoId: string | undefined;
      if (fromAddr) {
        const [c] = await db
          .select()
          .from(contactos)
          .where(ilike(contactos.email, fromAddr))
          .limit(1);
        if (c) {
          contactoId = c.id;
          await logActivity(
            "email_recibido",
            `Email Outlook: ${subject}`,
            "contacto",
            c.id,
            userId,
            {
              via: "graph-webhook",
              messageId: msg.id,
              from: fromAddr,
            },
          );
        }
      }
      await redis.publish(
        `user:${userId}:events`,
        JSON.stringify({
          type: "mail.received",
          messageId: msg.id,
          subject,
          from: fromAddr,
          contactoId,
        }),
      );
      emitEvent("microsoft.correo_recibido", {
        messageId: msg.id,
        subject,
        from: fromAddr,
        contactoId,
        userId,
      }).catch(() => {});
    } catch (err) {
      console.error(
        `Worker: no se pudo obtener mensaje ${resourceDataId}:`,
        (err as Error)?.message || err,
      );
    }
  } else {
    await redis.publish(
      `user:${userId}:events`,
      JSON.stringify({
        type: "graph.change",
        changeType,
        resourceDataId,
      }),
    );
  }
}

async function consumeLoop() {
  while (running) {
    let res: any;
    try {
      res = await redis.xreadgroup(
        "GROUP",
        GROUP,
        CONSUMER,
        "COUNT",
        10,
        "BLOCK",
        5000,
        "STREAMS",
        STREAM,
        ">",
      );
    } catch (err) {
      console.error("Worker xreadgroup error:", (err as Error)?.message || err);
      await new Promise((r) => setTimeout(r, 2000));
      continue;
    }
    if (!res) continue;
    for (const [, messages] of res as any[]) {
      for (const [id, fields] of messages as any[]) {
        const obj: Record<string, string> = {};
        for (let i = 0; i < fields.length; i += 2)
          obj[fields[i]] = fields[i + 1];
        try {
          await processNotification(obj);
        } catch (err) {
          console.error(
            `Worker: error procesando ${id}:`,
            (err as Error)?.message || err,
          );
        }
        try {
          await redis.xack(STREAM, GROUP, id);
        } catch {
          /* noop */
        }
      }
    }
  }
}

async function renewLoop() {
  while (running) {
    try {
      const soon = new Date(Date.now() + RENEW_AHEAD_MS);
      const expiring = await db
        .select()
        .from(microsoftGraphSubscriptions)
        .where(lt(microsoftGraphSubscriptions.expiresAt, soon));
      for (const s of expiring) {
        try {
          const ok = await renewUserSubscription(s.subscriptionId);
          console.log(
            `🔄 Renovación ${s.subscriptionId}: ${ok ? "ok" : "falló"}`,
          );
        } catch (err) {
          console.error(
            `🔄 Renovación ${s.subscriptionId} error:`,
            (err as Error)?.message || err,
          );
        }
      }
    } catch (err) {
      console.error("Worker renewLoop error:", (err as Error)?.message || err);
    }
    await new Promise((r) => setTimeout(r, RENEW_INTERVAL_MS));
  }
}

// ── BullMQ workers: acciones diferidas + campañas + vencimientos + secuencias ──
// OJO: queues.ts solo expone createWorker/closeQueues; los processors viven aquí
// para que el worker sea el único consumidor (evita doble procesamiento).
async function startBullWorkers() {
  // Acción diferida de automatizaciones
  createWorker(QUEUES.ACTION, async (job) => {
    const { action, context } = job.data as any;
    console.log(`BullMQ action ${job.id}: ${action?.tipo}`);
    await executeAction(action, context);
  });

  // Los processors revalidan actor/tenant y consultan sólo el alcance actual.
  createWorker(QUEUES.CAMPAIGN, async (job) => {
    console.log(`BullMQ campaign send ${(job.data as any).campaignId}`);
    await processCampaignJob(job.data as any);
  });

  createWorker(QUEUES.TASK_DUE, async (job) => {
    await processTaskDueJob(job.data as any);
  });

  createWorker(QUEUES.SEQUENCE, async (job) => {
    const { enrollmentId, sequenceId, stepIndex } = job.data as any;
    console.log(
      `BullMQ sequence step ${sequenceId}/${enrollmentId}#${stepIndex}`,
    );
    await processSequenceJob(job.data as any);
  });

  console.log("BullMQ workers activos (action, campaign, task-due, sequence)");
}

const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const STALLED_INTERVAL_MS = 60 * 60 * 1000; // revisión horaria de tratos quietos

// Umbrales por categoría de etapa. Espejo de apps/web/src/utils/salud.js:
// temprana 3d (Prospección, Calificación), media 7d (Reunión, Propuesta),
// tardía 15d (Negociación, Postventa). Finales exentas (null).
function umbralEtapa(nombre: string | null | undefined): number | null {
  const n = (nombre || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  if (["ganado", "won", "closed", "perdido", "lost", "perdida"].includes(n)) {
    return null;
  }
  if (["prospeccion", "calificacion"].includes(n)) return 3;
  if (
    [
      "reunion",
      "reunion/demostracion",
      "demostracion",
      "demo",
      "propuesta",
    ].includes(n)
  ) {
    return 7;
  }
  if (["negociacion", "postventa", "post-venta"].includes(n)) return 15;
  return 7;
}

async function stalledLoop() {
  while (running) {
    try {
      const abiertas = await db
        .select({
          id: oportunidades.id,
          nombre: oportunidades.nombre,
          importe: oportunidades.importe,
          updatedAt: oportunidades.updatedAt,
          propietarioId: oportunidades.propietarioId,
          stageId: oportunidades.stageId,
          stageNombre: pipelineStages.nombre,
        })
        .from(oportunidades)
        .leftJoin(pipelineStages, eq(oportunidades.stageId, pipelineStages.id))
        .where(isNull(oportunidades.completadoEn));
      const ahora = Date.now();
      let alertadas = 0;
      for (const o of abiertas) {
        try {
          const umbral = umbralEtapa(o.stageNombre);
          if (umbral == null) continue;
          const dias = Math.max(
            0,
            Math.floor((ahora - new Date(o.updatedAt).getTime()) / 86400000),
          );
          if (dias < umbral) continue;
          // Anti-spam: si ya hay alerta reciente, no duplicar.
          const [reciente] = await db
            .select({ id: tareas.id })
            .from(tareas)
            .where(
              and(
                eq(tareas.entityType, "oportunidad"),
                eq(tareas.entityId, o.id),
                ilike(tareas.titulo, "Seguimiento urgente%"),
                gte(tareas.createdAt, new Date(ahora - umbral * 86400000)),
              ),
            )
            .limit(1);
          if (reciente) continue;
          await db.insert(tareas).values({
            titulo: `Seguimiento urgente: ${o.nombre} (${dias}d sin movimiento)`,
            descripcion: `El trato lleva ${dias} días quieto en etapa "${o.stageNombre || "?"}". Llamar de urgencia para seguimiento.`,
            estado: "pendiente",
            prioridad: "alta",
            vencimiento: new Date(ahora + 86400000),
            entityType: "oportunidad",
            entityId: o.id,
            asignadoId: o.propietarioId,
          });
          if (o.propietarioId) {
            const [dueno] = await db
              .select({ email: users.email, name: users.name })
              .from(users)
              .where(eq(users.id, o.propietarioId))
              .limit(1);
            if (dueno?.email) {
              await sendEmail({
                to: dueno.email,
                subject: `Trato frío: ${o.nombre} (${dias}d sin movimiento)`,
                html: `<p>Hola ${dueno.name || ""},</p><p>El trato <strong>${o.nombre}</strong> lleva <strong>${dias} días</strong> sin movimiento en etapa "${o.stageNombre || "?"}".</p><p>Se creó una tarea urgente de seguimiento en el CRM.</p>`,
                text: `El trato ${o.nombre} lleva ${dias} días sin movimiento. Se creó tarea urgente en el CRM.`,
              });
            }
          }
          alertadas++;
        } catch (err) {
          console.error(
            "Worker stalled opp error:",
            (err as Error)?.message || err,
          );
        }
      }
      if (alertadas > 0)
        console.log(`?? Stalled: ${alertadas} alertas creadas`);
    } catch (err) {
      console.error("Worker stalled error:", (err as Error)?.message || err);
    }
    await new Promise((r) => setTimeout(r, STALLED_INTERVAL_MS));
  }
}

async function cleanupLoop() {
  while (running) {
    try {
      const gone = await db
        .delete(apiTokens)
        .where(lt(apiTokens.expiraEn, new Date()));
      void gone;
      console.log("🧹 Limpieza: tokens expirados eliminados");
    } catch (err) {
      console.error(
        "Worker cleanup tokens error:",
        (err as Error)?.message || err,
      );
    }
    try {
      const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const purgadas = await db
        .delete(tareas)
        .where(
          and(eq(tareas.estado, "completada"), lt(tareas.updatedAt, cutoff)),
        );
      void purgadas;
      console.log("🧹 Limpieza: completadas con más de 7 días eliminadas");
    } catch (err) {
      console.error(
        "Worker cleanup tareas error:",
        (err as Error)?.message || err,
      );
    }
    try {
      const rows = await db.select({ clave: archivos.clave }).from(archivos);
      const validas = new Set(rows.map((r) => r.clave));
      const limite = Date.now() - 60 * 60 * 1000;
      const stream = storage().listObjectsV2(bucketName(), "", true);
      for await (const obj of stream as any) {
        try {
          if (
            !validas.has(obj.name) &&
            new Date(obj.lastModified).getTime() < limite
          ) {
            await storage().removeObject(bucketName(), obj.name);
            console.log(`🧹 Huérfano MinIO eliminado: ${obj.name}`);
          }
        } catch {
          /* sigue con el siguiente */
        }
      }
    } catch (err) {
      console.error(
        "Worker cleanup MinIO error:",
        (err as Error)?.message || err,
      );
    }
    await new Promise((r) => setTimeout(r, CLEANUP_INTERVAL_MS));
  }
}

async function main() {
  await connectDB();
  await connectRedis();
  await ensureGroup();
  try {
    await startBullWorkers();
  } catch (err) {
    console.error("Worker BullMQ start error:", (err as Error)?.message || err);
  }
  // Start report scheduler
  try {
    await ReportSchedulerService.startScheduler();
  } catch (err) {
    console.error(
      "Report scheduler start error:",
      (err as Error)?.message || err,
    );
  }
  console.log(
    `?? Worker ${CONSUMER} iniciado (consume + renovador + limpieza + alertas + bullmq + reportes)`,
  );
  if (shouldRunLegacyWorkerLoops()) {
    // Renovación inicial al arrancar (sin bloquear el consumo)
    renewLoop();
    cleanupLoop();
    stalledLoop();
    await consumeLoop();
  } else {
    console.log(
      "🔒 Graph consume/renew, stalled y cleanup deshabilitados: no tienen actor de ejecución V2",
    );
  }
}

process.on("SIGTERM", async () => {
  running = false;
  try {
    await closeQueues();
  } catch {
    /* noop */
  }
  await closeRedis();
  await closeDB();
  process.exit(0);
});
process.on("SIGINT", async () => {
  running = false;
  try {
    await closeQueues();
  } catch {
    /* noop */
  }
  await closeRedis();
  await closeDB();
  process.exit(0);
});

main().catch(async (err) => {
  console.error("Worker fatal:", err);
  try {
    await closeQueues();
  } catch {
    /* noop */
  }
  try {
    await closeRedis();
  } catch {
    /* noop */
  }
  try {
    await closeDB();
  } catch {
    /* noop */
  }
  process.exit(1);
});
