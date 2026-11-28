import { db, pool } from "../db/index.js";
import {
  contactListMembers,
  contactLists,
  contactos,
  emailCampaigns,
  emailSubscriptions,
  emailTemplates,
  emailTracking,
} from "../db/schema.js";
import { and, eq, inArray } from "drizzle-orm";
import { sendEmail } from "./email.js";
import { logActivity, renderTemplate } from "./automatizaciones.js";
import {
  filterMailingContacts,
  findOperationalResource,
  resolveOperationalExecution,
  type OperationalExecutionContext,
} from "./operationalScope.js";
import { isAuthScopeV2Enabled } from "./scope.js";

export class WorkerAuthorizationError extends Error {
  readonly code = "WORKER_UNAUTHORIZED";

  constructor(message = "WORKER_UNAUTHORIZED") {
    super(message);
    this.name = "WorkerAuthorizationError";
  }
}

export interface CampaignSendOptions {
  actorId?: string;
  tenantId?: string;
  listaId?: string;
}

async function eligibleContactIds(
  execution: OperationalExecutionContext,
  contactIds: string[],
  listaId?: string,
): Promise<Set<string>> {
  if (!contactIds.length) return new Set();
  const subscriptions = await db
    .select({ contactoId: emailSubscriptions.contactoId })
    .from(emailSubscriptions)
    .where(
      and(
        eq(emailSubscriptions.tenantId, execution.actor.tenantId),
        eq(emailSubscriptions.estado, "confirmado"),
        inArray(emailSubscriptions.contactoId, contactIds),
      ),
    );
  const eligible = new Set(subscriptions.map((row) => row.contactoId));
  if (listaId) {
    const members = await db
      .select({ contactoId: contactListMembers.contactoId })
      .from(contactListMembers)
      .where(
        and(
          eq(contactListMembers.listId, listaId),
          inArray(contactListMembers.contactoId, contactIds),
        ),
      );
    const memberIds = new Set(members.map((row) => row.contactoId));
    for (const id of eligible) {
      if (!memberIds.has(id)) eligible.delete(id);
    }
  }
  return eligible;
}

async function sendCampaignEmailLocked(
  campaignId: string,
  options: CampaignSendOptions = {},
): Promise<{ ok: true; sent: number; failed: number }> {
  const scoped = isAuthScopeV2Enabled();
  let execution: OperationalExecutionContext | null = null;
  if (scoped) {
    execution = await resolveOperationalExecution(
      options.actorId,
      options.tenantId,
      "send",
    );
    if (!execution) throw new WorkerAuthorizationError();
  }

  const [campaign] = await db
    .select()
    .from(emailCampaigns)
    .where(eq(emailCampaigns.id, campaignId))
    .limit(1);
  if (!campaign) throw new Error("CAMPAIGN_NOT_FOUND");
  if (campaign.estado === "enviada") return { ok: true, sent: 0, failed: 0 };
  if (execution) {
    const visible = await findOperationalResource(
      [campaign],
      "email-campaign",
      execution.actor,
    );
    if (!visible) throw new Error("CAMPAIGN_NOT_FOUND");
  }
  if (!campaign.templateId) throw new Error("Campaña sin plantilla");

  const [template] = await db
    .select()
    .from(emailTemplates)
    .where(eq(emailTemplates.id, campaign.templateId))
    .limit(1);
  if (!template) throw new Error("Plantilla no encontrada");
  if (execution) {
    const visible = await findOperationalResource(
      [template],
      "email-template",
      execution.actor,
    );
    if (!visible) throw new Error("Plantilla no encontrada");
  }

  if (execution && options.listaId) {
    const [list] = await db
      .select({ id: contactLists.id })
      .from(contactLists)
      .where(eq(contactLists.id, options.listaId))
      .limit(1);
    if (
      !list ||
      !(await findOperationalResource([list], "contact-list", execution.actor))
    ) {
      throw new Error("LIST_NOT_FOUND");
    }
  }

  let recipients = await db.select().from(contactos);
  if (execution) {
    recipients = await filterMailingContacts(execution.actor, recipients);
  }

  if (options.listaId) {
    const members = await db
      .select({ contactoId: contactListMembers.contactoId })
      .from(contactListMembers)
      .where(eq(contactListMembers.listId, options.listaId));
    const memberIds = new Set(members.map((row) => row.contactoId));
    recipients = recipients.filter((contact) => memberIds.has(contact.id));
  }

  if (execution) {
    const eligible = await eligibleContactIds(
      execution,
      recipients.map((contact) => contact.id),
      options.listaId,
    );
    recipients = recipients.filter((contact) => eligible.has(contact.id));
  }

  let sent = 0;
  let failed = 0;
  for (const contact of recipients) {
    if (!contact.email) continue;
    const [alreadySent] = await db
      .select({ id: emailTracking.id })
      .from(emailTracking)
      .where(
        and(
          eq(emailTracking.campaignId, campaign.id),
          eq(emailTracking.contactoId, contact.id),
          eq(emailTracking.tipo, "sent"),
        ),
      )
      .limit(1);
    if (alreadySent) continue;
    if (execution) {
      // No se reutiliza el actor ni una suscripción cacheada entre destinatarios.
      execution = await resolveOperationalExecution(
        options.actorId,
        options.tenantId,
        "send",
      );
      if (!execution) throw new WorkerAuthorizationError();
      const [freshContact] = await db
        .select()
        .from(contactos)
        .where(eq(contactos.id, contact.id))
        .limit(1);
      const allowed = freshContact
        ? await filterMailingContacts(execution.actor, [freshContact])
        : [];
      const eligible = allowed.length
        ? await eligibleContactIds(execution, [contact.id], options.listaId)
        : new Set<string>();
      if (!allowed.length || !eligible.has(contact.id)) continue;
    }
    try {
      const html = renderTemplate(template.contenidoHtml, {
        nombre: contact.nombre,
        email: contact.email,
      });
      const text = renderTemplate(template.contenidoTexto || "", {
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
        execution?.actor.id,
        {
          campaignId: campaign.id,
          template: template.nombre,
          to: contact.email,
        },
      );
      sent++;
    } catch (error) {
      failed++;
      console.error(
        `Campaña ${campaign.id}; envío fallido:`,
        (error as Error)?.message || error,
      );
    }
  }

  if (execution) {
    execution = await resolveOperationalExecution(
      options.actorId,
      options.tenantId,
      "send",
    );
    if (!execution) throw new WorkerAuthorizationError();
  }
  await db
    .update(emailCampaigns)
    .set({
      estado: failed > 0 ? "error" : "enviada",
      enviadaEn: failed > 0 ? null : new Date(),
      updatedAt: new Date(),
    })
    .where(eq(emailCampaigns.id, campaign.id));
  return { ok: true, sent, failed };
}

export async function sendCampaignEmail(
  campaignId: string,
  options: CampaignSendOptions = {},
): Promise<{ ok: true; sent: number; failed: number }> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Un solo worker ejecuta una campaña; el tracking por contacto cubre crashes/reintentos.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      `email-campaign:${campaignId}`,
    ]);
    return await sendCampaignEmailLocked(campaignId, options);
  } finally {
    try {
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
  }
}
