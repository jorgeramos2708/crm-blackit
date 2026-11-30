import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import pg from "pg";
import bcrypt from "bcryptjs";

const command = process.argv[2];
const credentialsFile = process.env.CRM_E2E_CREDENTIALS_FILE;
if (!credentialsFile || !process.env.DATABASE_URL) {
  throw new Error("CRM_E2E_CREDENTIALS_FILE y DATABASE_URL son obligatorios");
}
if (!["provision", "cleanup"].includes(command || "")) {
  throw new Error("Uso: e2e-admin.ts provision|cleanup");
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  if (command === "provision") {
    const email = `t014-e2e-${randomUUID()}@test.local`;
    const password = randomBytes(24).toString("hex");
    const tenant = await pool.query(
      "SELECT id FROM tenants WHERE subdominio = 'default' LIMIT 1",
    );
    if (!tenant.rows[0]) throw new Error("No existe tenant para E2E");
    const hash = await bcrypt.hash(password, 12);
    await pool.query(
      `INSERT INTO users(id, email, password_hash, name, role, tenant_id, activo)
       VALUES (gen_random_uuid(), $1, $2, 'T014 E2E Admin', 'superadmin', $3, true)`,
      [email, hash, tenant.rows[0].id],
    );
    writeFileSync(
      credentialsFile,
      `CRM_TEST_ADMIN_EMAIL=${email}\nCRM_TEST_ADMIN_PASSWORD=${password}\n`,
      { mode: 0o600 },
    );
    console.log(JSON.stringify({ provisioned: true, email }));
  } else {
    const values = Object.fromEntries(
      readFileSync(credentialsFile, "utf8")
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => [line.split("=")[0], line.slice(line.indexOf("=") + 1)]),
    );
    const deleted = await pool.query(
      "DELETE FROM users WHERE email = $1 AND name = 'T014 E2E Admin'",
      [values.CRM_TEST_ADMIN_EMAIL],
    );
    unlinkSync(credentialsFile);
    console.log(JSON.stringify({ removed: deleted.rowCount }));
  }
} finally {
  await pool.end();
}
