import { randomUUID } from "node:crypto";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import pg from "pg";
import { sendCampaignEmail } from "../services/campaigns.js";

const command = process.argv[2];
const file = process.env.T014_CONCURRENCY_FILE;
if (!file || !process.env.DATABASE_URL) {
  throw new Error("T014_CONCURRENCY_FILE y DATABASE_URL son obligatorios");
}
if (command === "send" && process.env.SMTP_HOST) {
  throw new Error(
    "La prueba T014 solo puede ejecutarse sin SMTP_HOST (dry-run)",
  );
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tag = `t014-concurrency-${randomUUID().slice(0, 8)}`;

try {
  if (command === "setup") {
    const tenant = await pool.query(
      "SELECT id FROM tenants WHERE subdominio = 'default' LIMIT 1",
    );
    const tenantId = tenant.rows[0].id;
    const actorId = randomUUID();
    const companyId = randomUUID();
    const contactId = randomUUID();
    const campaignId = randomUUID();
    const templateId = randomUUID();
    const listId = randomUUID();
    await pool.query(
      "INSERT INTO email_templates(id,nombre,asunto,contenido_html) VALUES ($1,$2,'T014 concurrency','<p>Hola {{nombre}}</p>')",
      [templateId, tag],
    );
    await pool.query(
      "INSERT INTO users(id,email,password_hash,name,role,tenant_id,activo) VALUES ($1,$2,'not-used','T014 concurrency admin','admin',$3,true)",
      [actorId, `${tag}@test.local`, tenantId],
    );
    await pool.query(
      "INSERT INTO companies(id,tenant_id,propietario_id,nombre) VALUES ($1,$2,$3,$4)",
      [companyId, tenantId, actorId, tag],
    );
    await pool.query(
      "INSERT INTO contactos(id,tenant_id,empresa_id,propietario_id,nombre,cargo,email,telefono) VALUES ($1,$2,$3,$4,$5,'CTO',$6,'+525551234567')",
      [contactId, tenantId, companyId, actorId, tag, `${tag}@test.local`],
    );
    await pool.query(
      "INSERT INTO email_subscriptions(id,tenant_id,contacto_id,token,estado) VALUES ($1,$2,$3,$4,'confirmed')",
      [randomUUID(), tenantId, contactId, randomUUID()],
    );
    await pool.query("INSERT INTO contact_lists(id,nombre) VALUES ($1,$2)", [
      listId,
      tag,
    ]);
    await pool.query(
      "INSERT INTO contact_list_members(list_id,contacto_id) VALUES ($1,$2)",
      [listId, contactId],
    );
    await pool.query(
      "INSERT INTO email_campaigns(id,nombre,template_id,remitente_nombre,remitente_email,asunto) VALUES ($1,$2,$3,'CRM','crm@example.test','T014 concurrency')",
      [campaignId, tag, templateId],
    );
    writeFileSync(
      file,
      JSON.stringify({
        tenantId,
        actorId,
        companyId,
        contactId,
        campaignId,
        templateId,
        listId,
        tag,
      }),
    );
    console.log(JSON.stringify({ campaignId, contactId }));
  } else if (command === "send") {
    const fixture = JSON.parse(readFileSync(file, "utf8"));
    await new Promise((resolve) =>
      setTimeout(resolve, Number(process.env.T014_SEND_DELAY_MS || 0)),
    );
    const result = await sendCampaignEmail(fixture.campaignId, {
      listaId: fixture.listId,
    });
    if (result.sent > 1) throw new Error(`Fan-out inesperado: ${result.sent}`);
    console.log(JSON.stringify(result));
  } else if (command === "verify") {
    const fixture = JSON.parse(readFileSync(file, "utf8"));
    const result = await pool.query(
      "SELECT count(*)::int AS count, count(DISTINCT contacto_id)::int AS contacts FROM email_tracking WHERE campaign_id = $1 AND tipo = 'sent'",
      [fixture.campaignId],
    );
    if (result.rows[0].count !== 1 || result.rows[0].contacts !== 1) {
      throw new Error(`Tracking inesperado: ${JSON.stringify(result.rows[0])}`);
    }
    console.log(
      JSON.stringify({
        sentEvents: result.rows[0].count,
        contacts: result.rows[0].contacts,
      }),
    );
  } else if (command === "cleanup") {
    const fixture = JSON.parse(readFileSync(file, "utf8"));
    await pool.query(
      "DELETE FROM activities WHERE metadata->>'campaignId' = $1",
      [fixture.campaignId],
    );
    await pool.query("DELETE FROM email_tracking WHERE campaign_id = $1", [
      fixture.campaignId,
    ]);
    await pool.query("DELETE FROM email_campaigns WHERE id = $1", [
      fixture.campaignId,
    ]);
    await pool.query("DELETE FROM email_templates WHERE id = $1", [
      fixture.templateId,
    ]);
    await pool.query("DELETE FROM contact_list_members WHERE list_id = $1", [
      fixture.listId,
    ]);
    await pool.query("DELETE FROM contact_lists WHERE id = $1", [
      fixture.listId,
    ]);
    await pool.query("DELETE FROM email_subscriptions WHERE contacto_id = $1", [
      fixture.contactId,
    ]);
    await pool.query("DELETE FROM contactos WHERE id = $1", [
      fixture.contactId,
    ]);
    await pool.query("DELETE FROM companies WHERE id = $1", [
      fixture.companyId,
    ]);
    await pool.query("DELETE FROM users WHERE id = $1", [fixture.actorId]);
    unlinkSync(file);
    console.log(JSON.stringify({ cleaned: true }));
  } else {
    throw new Error("Uso: setup|send|verify|cleanup");
  }
} catch (error) {
  if (command === "setup") {
    await pool.query("DELETE FROM email_campaigns WHERE nombre = $1", [tag]);
    await pool.query("DELETE FROM email_templates WHERE nombre = $1", [tag]);
    await pool.query(
      "DELETE FROM contact_list_members WHERE list_id IN (SELECT id FROM contact_lists WHERE nombre = $1)",
      [tag],
    );
    await pool.query("DELETE FROM contact_lists WHERE nombre = $1", [tag]);
    await pool.query(
      "DELETE FROM email_subscriptions WHERE contacto_id IN (SELECT id FROM contactos WHERE nombre = $1)",
      [tag],
    );
    await pool.query("DELETE FROM contactos WHERE nombre = $1", [tag]);
    await pool.query("DELETE FROM companies WHERE nombre = $1", [tag]);
    await pool.query("DELETE FROM users WHERE email = $1", [
      `${tag}@test.local`,
    ]);
  }
  throw error;
} finally {
  await pool.end();
}
