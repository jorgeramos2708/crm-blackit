import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;
const apiRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const tsxCli = resolve(apiRoot, "node_modules", "tsx", "dist", "cli.mjs");

if (databaseUrl && new URL(databaseUrl).pathname !== "/crm_migration_test") {
  throw new Error(
    "Las pruebas de migración solo pueden ejecutarse contra crm_migration_test",
  );
}

interface MigrationResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function startMigration(
  superadminEmail = "",
  extraEnv: Record<string, string> = {},
) {
  let finished = false;
  const result = new Promise<MigrationResult>((resolveResult, reject) => {
    const child = spawn(process.execPath, [tsxCli, "src/migrate.ts"], {
      cwd: apiRoot,
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        SUPERADMIN_EMAIL: superadminEmail,
        ...extraEnv,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      finished = true;
      resolveResult({ code, stdout, stderr });
    });
  });
  return { result, hasFinished: () => finished };
}

function runMigration(
  superadminEmail = "",
  extraEnv: Record<string, string> = {},
): Promise<MigrationResult> {
  return startMigration(superadminEmail, extraEnv).result;
}

function runSeed(
  extraEnv: Record<string, string> = {},
): Promise<MigrationResult> {
  return new Promise((resolveResult, reject) => {
    const child = spawn(process.execPath, [tsxCli, "src/seed.ts"], {
      cwd: apiRoot,
      env: { ...process.env, DATABASE_URL: databaseUrl, ...extraEnv },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolveResult({ code, stdout, stderr }));
  });
}

const describeMigration = databaseUrl ? describe : describe.skip;
const pool = new pg.Pool({ connectionString: databaseUrl });

async function allowLegacyCommercialRows() {
  await pool.query(
    "DELETE FROM public.schema_migrations WHERE version = '003'",
  );
  await pool.query(
    "ALTER TABLE public.contactos DROP CONSTRAINT IF EXISTS contactos_commercial_required_check",
  );
  await pool.query(
    "ALTER TABLE public.companies DROP CONSTRAINT IF EXISTS companies_commercial_required_check",
  );
  await allowLegacyCommercialRelations(false);
}

async function allowLegacyCommercialRelations(removeHistory = true) {
  if (removeHistory) {
    await pool.query(
      "DELETE FROM public.schema_migrations WHERE version = '004'",
    );
  }
  await pool.query(
    "ALTER TABLE public.oportunidades DROP CONSTRAINT IF EXISTS oportunidades_empresa_required_check",
  );
  await pool.query(
    "ALTER TABLE public.presupuestos DROP CONSTRAINT IF EXISTS presupuestos_opportunity_required_check",
  );
  await pool.query(
    "ALTER TABLE public.presupuestos DROP CONSTRAINT IF EXISTS presupuestos_current_state_check",
  );
  await pool.query(
    "DROP INDEX IF EXISTS public.presupuestos_one_current_per_opportunity_idx",
  );
  await pool.query(
    "DROP INDEX IF EXISTS public.oportunidades_one_principal_open_idx",
  );
  await pool.query(
    "DROP TRIGGER IF EXISTS oportunidades_empresa_required_insert ON public.oportunidades",
  );
  await pool.query(
    "DROP TRIGGER IF EXISTS presupuestos_opportunity_required_insert ON public.presupuestos",
  );
}

async function allowLegacyPipelineStages() {
  await pool.query(
    "DELETE FROM public.schema_migrations WHERE version = '005'",
  );
  await pool.query(
    "ALTER TABLE public.oportunidades DROP CONSTRAINT IF EXISTS oportunidades_stage_pipeline_fkey",
  );
  await pool.query(
    "ALTER TABLE public.pipeline_stages DROP CONSTRAINT IF EXISTS pipeline_stages_outcome_check",
  );
  await pool.query(
    "ALTER TABLE public.pipeline_stages DROP CONSTRAINT IF EXISTS pipeline_stages_key_check",
  );
  await pool.query(
    "DROP INDEX IF EXISTS public.pipeline_stages_pipeline_key_idx",
  );
  await pool.query(
    "DROP INDEX IF EXISTS public.pipeline_stages_pipeline_orden_idx",
  );
  await pool.query(
    "DROP INDEX IF EXISTS public.pipeline_stages_one_initial_idx",
  );
  await pool.query(
    "DROP INDEX IF EXISTS public.pipeline_stages_id_pipeline_idx",
  );
  await pool.query("DROP TABLE IF EXISTS public.pipeline_stage_migration_map");
  await pool.query(
    "ALTER TABLE public.pipeline_stages DROP COLUMN IF EXISTS key, DROP COLUMN IF EXISTS outcome, DROP COLUMN IF EXISTS activo",
  );
}

describeMigration("historial del bootstrap", () => {
  beforeEach(async () => {
    await pool.query("DROP SCHEMA public CASCADE");
    await pool.query("CREATE SCHEMA public");
  });

  afterAll(async () => {
    await pool.end();
  });

  it("registra el bootstrap y la segunda ejecución es un no-op", async () => {
    const first = await runMigration();
    expect(first.code, first.stderr).toBe(0);

    const historyTable = await pool.query(
      "SELECT to_regclass('public.schema_migrations') AS name",
    );
    expect(historyTable.rows[0].name).toBe("schema_migrations");

    const history = await pool.query(
      `SELECT version, name, checksum, applied_at
       FROM public.schema_migrations
       ORDER BY version`,
    );
    expect(history.rows).toHaveLength(13);
    expect(history.rows[0]).toMatchObject({
      version: "001",
      name: "bootstrap",
    });
    expect(history.rows[1]).toMatchObject({
      version: "002",
      name: "roles_hierarchy",
    });
    expect(history.rows[2]).toMatchObject({
      version: "003",
      name: "commercial_fields_ownership",
    });
    expect(history.rows[3]).toMatchObject({
      version: "004",
      name: "commercial_relations",
    });
    expect(history.rows[4]).toMatchObject({
      version: "005",
      name: "pipeline_stages",
    });
    expect(history.rows[5]).toMatchObject({
      version: "006",
      name: "attendance",
    });
    expect(history.rows[6]).toMatchObject({
      version: "007",
      name: "pipeline_customer_stages",
    });
    for (const row of history.rows) {
      expect(row.checksum).toMatch(/^[a-f0-9]{64}$/);
      expect(row.applied_at).toBeInstanceOf(Date);
    }

    const second = await runMigration();
    expect(second.code, second.stderr).toBe(0);
    expect(second.stdout).toMatch(/sin cambios/i);

    const afterSecond = await pool.query(
      `SELECT version, name, checksum, applied_at
       FROM public.schema_migrations
       ORDER BY version`,
    );
    expect(afterSecond.rows).toEqual(history.rows);

    const usersColumns = await pool.query(
      `SELECT column_name, is_nullable, column_default
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'users'
         AND column_name IN ('manager_id', 'role')
       ORDER BY column_name`,
    );
    expect(usersColumns.rows).toEqual([
      {
        column_name: "manager_id",
        is_nullable: "YES",
        column_default: null,
      },
      {
        column_name: "role",
        is_nullable: "NO",
        column_default: "'ventas'::character varying",
      },
    ]);
    const managerObjects = await pool.query(
      `SELECT
         to_regclass('public.users_manager_id_idx') AS index_name,
         (SELECT confdeltype FROM pg_constraint
          WHERE conname = 'users_manager_id_fkey') AS delete_action`,
    );
    expect(managerObjects.rows[0]).toEqual({
      index_name: "users_manager_id_idx",
      delete_action: "r",
    });
  }, 120_000);

  it("expande contactos y companies sin NOT NULL destructivo y restringe altas nuevas", async () => {
    const migrated = await runMigration();
    expect(migrated.code, migrated.stderr).toBe(0);

    const columns = await pool.query(
      `SELECT table_name, column_name, is_nullable
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND ((table_name = 'contactos' AND column_name IN ('empresa_id', 'propietario_id'))
           OR (table_name = 'companies' AND column_name IN ('tenant_id', 'propietario_id')))
       ORDER BY table_name, column_name`,
    );
    expect(columns.rows).toEqual([
      {
        table_name: "companies",
        column_name: "propietario_id",
        is_nullable: "YES",
      },
      { table_name: "companies", column_name: "tenant_id", is_nullable: "YES" },
      {
        table_name: "contactos",
        column_name: "empresa_id",
        is_nullable: "YES",
      },
      {
        table_name: "contactos",
        column_name: "propietario_id",
        is_nullable: "YES",
      },
    ]);

    const constraints = await pool.query(
      `SELECT conname, convalidated FROM pg_constraint
       WHERE conname IN (
         'contactos_commercial_required_check',
         'companies_commercial_required_check'
       ) ORDER BY conname`,
    );
    expect(constraints.rows).toEqual([
      { conname: "companies_commercial_required_check", convalidated: false },
      { conname: "contactos_commercial_required_check", convalidated: false },
    ]);
    await expect(
      pool.query(
        "INSERT INTO public.companies(nombre) VALUES ('Nueva incompleta')",
      ),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      pool.query(
        "INSERT INTO public.contactos(nombre) VALUES ('Nuevo incompleto')",
      ),
    ).rejects.toMatchObject({ code: "23514" });

    const tenant = await pool.query<{ id: string }>(
      "INSERT INTO public.tenants(nombre, subdominio) VALUES ('Constraints', 'constraints') RETURNING id",
    );
    const owner = await pool.query<{ id: string }>(
      `INSERT INTO public.users(email, password_hash, name, role, tenant_id)
       VALUES ('constraints@test.local', 'hash', 'Constraints', 'admin', $1)
       RETURNING id`,
      [tenant.rows[0].id],
    );
    const company = await pool.query<{ id: string }>(
      `INSERT INTO public.companies(tenant_id, propietario_id, nombre)
       VALUES ($1, $2, 'Constraints') RETURNING id`,
      [tenant.rows[0].id, owner.rows[0].id],
    );
    for (const field of ["cargo", "email", "telefono"] as const) {
      const values: Record<typeof field, string | null> = {
        cargo: "CTO",
        email: "constraints-contact@test.local",
        telefono: "+525512345678",
      };
      values[field] = null;
      await expect(
        pool.query(
          `INSERT INTO public.contactos(
             tenant_id, empresa_id, propietario_id, nombre, cargo, email, telefono
           ) VALUES ($1, $2, $3, 'Constraints', $4, $5, $6)`,
          [
            tenant.rows[0].id,
            company.rows[0].id,
            owner.rows[0].id,
            values.cargo,
            values.email,
            values.telefono,
          ],
        ),
      ).rejects.toMatchObject({ code: "23514" });
    }
  }, 120_000);

  it("siembra solo admin@blackit.com.mx como superadmin activo una sola vez", async () => {
    const migrated = await runMigration();
    expect(migrated.code, migrated.stderr).toBe(0);
    const first = await runSeed();
    expect(first.code, first.stderr).toBe(0);
    const second = await runSeed();
    expect(second.code, second.stderr).toBe(0);

    const seeded = await pool.query(
      `SELECT email, role, activo, tenant_id, count(*) OVER()::int AS total
       FROM public.users WHERE email = 'admin@blackit.com.mx'`,
    );
    expect(seeded.rows).toHaveLength(1);
    expect(seeded.rows[0]).toMatchObject({
      email: "admin@blackit.com.mx",
      role: "superadmin",
      activo: true,
      total: 1,
    });
    expect(seeded.rows[0].tenant_id).not.toBeNull();
    const legacy = await pool.query(
      "SELECT count(*)::int AS count FROM public.users WHERE email = 'admin@crm.local'",
    );
    expect(legacy.rows[0].count).toBe(0);
  }, 120_000);

  it("exige contraseña explícita del SuperAdmin al sembrar en producción", async () => {
    const migrated = await runMigration();
    expect(migrated.code, migrated.stderr).toBe(0);
    const rejected = await runSeed({
      NODE_ENV: "production",
      SUPERADMIN_PASSWORD: "",
    });
    expect(rejected.code).not.toBe(0);
    expect(rejected.stderr).toMatch(/SUPERADMIN_PASSWORD/);
    const accepted = await runSeed({
      NODE_ENV: "production",
      SUPERADMIN_PASSWORD: "production-seed-password-not-for-chat",
    });
    expect(accepted.code, accepted.stderr).toBe(0);
  }, 120_000);

  it("adopta objetos existentes sin perder datos y registra el bootstrap", async () => {
    await pool.query("CREATE EXTENSION pgcrypto WITH SCHEMA public");
    await pool.query(`
      CREATE TABLE public.companies (
        id uuid DEFAULT gen_random_uuid() NOT NULL,
        nombre character varying(100) NOT NULL,
        dominio character varying(100),
        created_at timestamp with time zone DEFAULT now() NOT NULL,
        updated_at timestamp with time zone DEFAULT now() NOT NULL,
        custom jsonb DEFAULT '{}'::jsonb NOT NULL
      )
    `);
    await pool.query(
      "ALTER TABLE public.companies ADD CONSTRAINT companies_pkey PRIMARY KEY (id)",
    );
    await pool.query("INSERT INTO public.companies(nombre) VALUES ($1)", [
      "T003B empresa existente",
    ]);

    const adopted = await runMigration();
    expect(adopted.code, adopted.stderr).toBe(0);
    expect(adopted.stdout).toMatch(/[1-9][0-9]* ya existían/);

    const preserved = await pool.query(
      "SELECT count(*)::int AS count FROM public.companies WHERE nombre = $1",
      ["T003B empresa existente"],
    );
    expect(preserved.rows[0].count).toBe(1);
    expect(
      (
        await pool.query(
          "SELECT to_regclass('public.report_schedules') AS name",
        )
      ).rows[0].name,
    ).toBe("report_schedules");
    const history = await pool.query(
      "SELECT count(*)::int AS count FROM public.schema_migrations",
    );
    expect(history.rows[0].count).toBe(13);
  }, 120_000);

  it("exige el admin explícito, mapea legado y audita roles desconocidos", async () => {
    const initial = await runMigration();
    expect(initial.code, initial.stderr).toBe(0);
    await pool.query(
      "ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_catalog_check",
    );
    await pool.query(
      "DELETE FROM public.schema_migrations WHERE version = '002'",
    );

    for (const [email, role] of [
      ["admin@crm.local", "admin"],
      ["legacy-user@crm.local", "user"],
      ["legacy-manager@crm.local", "manager"],
      ["unknown@crm.local", "contractor"],
    ]) {
      await pool.query(
        `INSERT INTO public.users(email, password_hash, name, role)
         VALUES ($1, 'test-hash', $1, $2)`,
        [email, role],
      );
    }
    const legacyUser = await pool.query(
      "SELECT id FROM public.users WHERE email = 'legacy-user@crm.local'",
    );
    await pool.query(
      `INSERT INTO public.permisos(user_id, modulo, r, w, x)
       VALUES ($1, 'contactos', true, true, true)`,
      [legacyUser.rows[0].id],
    );

    const rejected = await runMigration();
    expect(rejected.code).not.toBe(0);
    expect(rejected.stderr).toMatch(/SUPERADMIN_EMAIL/);
    const afterRejected = await pool.query(
      `SELECT
         (SELECT role FROM public.users WHERE email = 'admin@crm.local') AS admin_role,
         (SELECT role FROM public.users WHERE email = 'legacy-user@crm.local') AS legacy_role,
         (SELECT count(*)::int FROM public.schema_migrations WHERE version = '002') AS registered`,
    );
    expect(afterRejected.rows[0]).toEqual({
      admin_role: "admin",
      legacy_role: "user",
      registered: 0,
    });

    const promoted = await runMigration("Admin@CRM.local");
    expect(promoted.code, promoted.stderr).toBe(0);
    const roles = await pool.query(
      `SELECT email, role FROM public.users
       WHERE email IN (
         'admin@crm.local', 'legacy-user@crm.local',
         'legacy-manager@crm.local', 'unknown@crm.local'
       ) ORDER BY email`,
    );
    expect(roles.rows).toEqual([
      { email: "admin@crm.local", role: "superadmin" },
      { email: "legacy-manager@crm.local", role: "gerencial" },
      { email: "legacy-user@crm.local", role: "ventas" },
      { email: "unknown@crm.local", role: "contractor" },
    ]);
    const preservedPermissions = await pool.query(
      `SELECT modulo, r, w, x FROM public.permisos
       WHERE user_id = $1`,
      [legacyUser.rows[0].id],
    );
    expect(preservedPermissions.rows).toEqual([
      { modulo: "contactos", r: true, w: true, x: true },
    ]);
    const audited = await pool.query(
      `SELECT email, previous_role, migration_version
       FROM public.role_migration_audit`,
    );
    expect(audited.rows).toEqual([
      {
        email: "unknown@crm.local",
        previous_role: "contractor",
        migration_version: "002",
      },
    ]);
    const roleConstraint = await pool.query(
      `SELECT convalidated FROM pg_constraint
       WHERE conname = 'users_role_catalog_check'`,
    );
    expect(roleConstraint.rows).toEqual([{ convalidated: false }]);
    await expect(
      pool.query(
        `INSERT INTO public.users(email, password_hash, name, role)
         VALUES ('new-unknown@crm.local', 'test-hash', 'Unknown', 'contractor')`,
      ),
    ).rejects.toMatchObject({ code: "23514" });

    const historyBefore = await pool.query(
      "SELECT version, checksum, applied_at FROM public.schema_migrations ORDER BY version",
    );
    const second = await runMigration("Admin@CRM.local");
    expect(second.code, second.stderr).toBe(0);
    expect(second.stdout).toMatch(/sin cambios/i);
    const historyAfter = await pool.query(
      "SELECT version, checksum, applied_at FROM public.schema_migrations ORDER BY version",
    );
    expect(historyAfter.rows).toEqual(historyBefore.rows);
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS count FROM public.role_migration_audit",
        )
      ).rows[0].count,
    ).toBe(1);
  }, 120_000);

  it("revierte los objetos y el historial si el bootstrap falla", async () => {
    await pool.query(
      "CREATE VIEW public.activities AS SELECT 1::integer AS id",
    );

    const failed = await runMigration();
    expect(failed.code).not.toBe(0);
    expect(failed.stderr).toMatch(/activities/);

    const remaining = await pool.query(
      `SELECT
         to_regclass('public._audit_marca_log') AS bootstrap_table,
         to_regclass('public.schema_migrations') AS history_table`,
    );
    expect(remaining.rows[0].bootstrap_table).toBeNull();
    expect(remaining.rows[0].history_table).toBeNull();
  }, 120_000);

  it("espera el advisory lock antes de crear objetos", async () => {
    const lockKey = 1937077377;
    const locker = await pool.connect();
    await locker.query("SELECT pg_advisory_lock($1)", [lockKey]);

    const migration = startMigration();
    let waitingForLock = false;
    const deadline = Date.now() + 30_000;
    while (
      !waitingForLock &&
      !migration.hasFinished() &&
      Date.now() < deadline
    ) {
      const waiting = await pool.query(
        `SELECT count(*)::int AS count
         FROM pg_locks AS locks
         JOIN pg_stat_activity AS activity ON activity.pid = locks.pid
         WHERE locks.locktype = 'advisory'
           AND NOT locks.granted
           AND activity.datname = current_database()`,
      );
      waitingForLock = waiting.rows[0].count > 0;
      if (!waitingForLock) {
        await new Promise((resolveWait) => setTimeout(resolveWait, 50));
      }
    }

    await locker.query("SELECT pg_advisory_unlock($1)", [lockKey]);
    locker.release();
    const result = await migration.result;

    expect(waitingForLock).toBe(true);
    expect(result.code, result.stderr).toBe(0);
  }, 120_000);

  it("backfill 003 sólo infiere relaciones unívocas, registra ambiguos y es idempotente", async () => {
    expect((await runMigration()).code).toBe(0);
    await allowLegacyCommercialRows();

    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const ownerA = randomUUID();
    const ownerA2 = randomUUID();
    const ownerB = randomUUID();
    for (const [id, label] of [
      [tenantA, "a"],
      [tenantB, "b"],
    ] as const) {
      await pool.query(
        "INSERT INTO public.tenants(id, nombre, subdominio) VALUES ($1, $2, $3)",
        [id, `T007 ${label}`, `t007-${label}-${id.slice(0, 8)}`],
      );
    }
    for (const [id, tenantId, label] of [
      [ownerA, tenantA, "a"],
      [ownerA2, tenantA, "a2"],
      [ownerB, tenantB, "b"],
    ] as const) {
      await pool.query(
        `INSERT INTO public.users(id, email, password_hash, name, role, tenant_id)
         VALUES ($1, $2, 'unused', $2, 'ventas', $3)`,
        [id, `${label}-${id}@test.local`, tenantId],
      );
    }

    const ids = Object.fromEntries(
      [
        "uniqueCompany",
        "nameCompany",
        "ambiguousCompany1",
        "ambiguousCompany2",
        "duplicateCompany1",
        "duplicateCompany2",
        "crossCompany",
        "ownerAmbCompany",
        "mixedOwnerCompany",
        "crossOwnerCompany",
        "orphanCompany",
        "uniqueContact",
        "nameContact",
        "ambiguousContact",
        "duplicateContact",
        "crossContactA",
        "crossContactB",
        "ownerAmbContact",
        "mixedOwnerContact",
        "crossOwnerContact",
        "orphanContact",
        "pipeline",
        "stage",
      ].map((key) => [key, randomUUID()]),
    );
    for (const [key, nombre] of [
      ["uniqueCompany", "Unique relation"],
      ["nameCompany", "Exact unique"],
      ["ambiguousCompany1", "Ambiguous one"],
      ["ambiguousCompany2", "Ambiguous two"],
      ["duplicateCompany1", "Duplicate exact"],
      ["duplicateCompany2", "Duplicate exact"],
      ["crossCompany", "Cross tenant"],
      ["ownerAmbCompany", "Owner ambiguous"],
      ["mixedOwnerCompany", "Mixed owner"],
      ["crossOwnerCompany", "Cross owner"],
      ["orphanCompany", "Orphan"],
    ] as const) {
      await pool.query(
        "INSERT INTO public.companies(id, nombre) VALUES ($1, $2)",
        [ids[key], nombre],
      );
    }
    for (const [key, tenantId, nombre, empresa] of [
      ["uniqueContact", tenantA, "Unique contact", "Legacy text"],
      ["nameContact", tenantA, "Name contact", "Exact unique"],
      ["ambiguousContact", tenantA, "Ambiguous contact", "Ambiguous one"],
      ["duplicateContact", tenantA, "Duplicate contact", "Duplicate exact"],
      ["crossContactA", tenantA, "Cross A", "Cross tenant"],
      ["crossContactB", tenantB, "Cross B", "Cross tenant"],
      ["ownerAmbContact", tenantA, "Owner ambiguous", "Owner ambiguous"],
      ["mixedOwnerContact", tenantA, "Mixed owner", "Mixed owner"],
      ["crossOwnerContact", tenantA, "Cross owner", "Cross owner"],
      ["orphanContact", tenantA, "Orphan contact", null],
    ] as const) {
      await pool.query(
        `INSERT INTO public.contactos(id, tenant_id, nombre, empresa, email)
         VALUES ($1, $2, $3, $4, $5)`,
        [ids[key], tenantId, nombre, empresa, `${ids[key]}@test.local`],
      );
    }
    for (const [contactKey, companyKey] of [
      ["uniqueContact", "uniqueCompany"],
      ["ambiguousContact", "ambiguousCompany1"],
      ["ambiguousContact", "ambiguousCompany2"],
      ["crossContactA", "crossCompany"],
      ["crossContactB", "crossCompany"],
      ["ownerAmbContact", "ownerAmbCompany"],
      ["mixedOwnerContact", "mixedOwnerCompany"],
      ["crossOwnerContact", "crossOwnerCompany"],
    ] as const) {
      await pool.query(
        "INSERT INTO public.contact_companies(contact_id, company_id) VALUES ($1, $2)",
        [ids[contactKey], ids[companyKey]],
      );
    }
    await pool.query(
      "INSERT INTO public.pipelines(id, nombre) VALUES ($1, 'T007')",
      [ids.pipeline],
    );
    await pool.query(
      "INSERT INTO public.pipeline_stages(id, pipeline_id, nombre) VALUES ($1, $2, 'Nuevo')",
      [ids.stage, ids.pipeline],
    );
    for (const [contactKey, ownerId] of [
      ["uniqueContact", ownerA],
      ["nameContact", ownerA],
      ["ownerAmbContact", ownerA],
      ["ownerAmbContact", ownerA2],
      ["mixedOwnerContact", ownerA],
      ["mixedOwnerContact", null],
      ["crossOwnerContact", ownerB],
    ] as const) {
      await pool.query(
        `INSERT INTO public.oportunidades(id, nombre, pipeline_id, stage_id, contacto_id, propietario_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          randomUUID(),
          `Opp ${contactKey} ${ownerId}`,
          ids.pipeline,
          ids.stage,
          ids[contactKey],
          ownerId,
        ],
      );
    }

    const migrated = await runMigration("", {
      COMMERCIAL_BACKFILL_BATCH_SIZE: "2",
    });
    expect(migrated.code, migrated.stderr).toBe(0);

    const contacts = Object.fromEntries(
      (
        await pool.query(
          "SELECT id, empresa_id, propietario_id, empresa FROM public.contactos WHERE id = ANY($1::uuid[])",
          [
            [
              ids.uniqueContact,
              ids.nameContact,
              ids.ambiguousContact,
              ids.duplicateContact,
              ids.crossContactA,
              ids.crossContactB,
              ids.ownerAmbContact,
              ids.mixedOwnerContact,
              ids.crossOwnerContact,
              ids.orphanContact,
            ],
          ],
        )
      ).rows.map((row) => [row.id, row]),
    );
    expect(contacts[ids.uniqueContact]).toMatchObject({
      empresa_id: ids.uniqueCompany,
      propietario_id: ownerA,
      empresa: "Legacy text",
    });
    expect(contacts[ids.nameContact]).toMatchObject({
      empresa_id: ids.nameCompany,
      propietario_id: ownerA,
      empresa: "Exact unique",
    });
    for (const id of [
      ids.ambiguousContact,
      ids.duplicateContact,
      ids.crossContactA,
      ids.crossContactB,
      ids.ownerAmbContact,
      ids.mixedOwnerContact,
      ids.crossOwnerContact,
      ids.orphanContact,
    ]) {
      expect(contacts[id].propietario_id).toBeNull();
    }
    for (const id of [
      ids.ambiguousContact,
      ids.duplicateContact,
      ids.crossContactA,
      ids.crossContactB,
      ids.orphanContact,
    ]) {
      expect(contacts[id].empresa_id).toBeNull();
    }

    const companies = Object.fromEntries(
      (
        await pool.query(
          "SELECT id, tenant_id, propietario_id FROM public.companies WHERE id = ANY($1::uuid[])",
          [
            [
              ids.uniqueCompany,
              ids.nameCompany,
              ids.crossCompany,
              ids.ownerAmbCompany,
              ids.mixedOwnerCompany,
              ids.crossOwnerCompany,
              ids.orphanCompany,
            ],
          ],
        )
      ).rows.map((row) => [row.id, row]),
    );
    expect(companies[ids.uniqueCompany]).toMatchObject({
      tenant_id: tenantA,
      propietario_id: ownerA,
    });
    expect(companies[ids.nameCompany]).toMatchObject({
      tenant_id: tenantA,
      propietario_id: ownerA,
    });
    expect(companies[ids.crossCompany]).toMatchObject({
      tenant_id: null,
      propietario_id: null,
    });
    expect(companies[ids.ownerAmbCompany].propietario_id).toBeNull();
    expect(companies[ids.mixedOwnerCompany]).toMatchObject({
      tenant_id: tenantA,
      propietario_id: null,
    });
    expect(companies[ids.crossOwnerCompany].propietario_id).toBeNull();
    expect(companies[ids.orphanCompany]).toMatchObject({
      tenant_id: null,
      propietario_id: null,
    });
    expect(
      (
        await pool.query(
          "SELECT 1 FROM public.contact_companies WHERE contact_id = $1 AND company_id = $2",
          [ids.nameContact, ids.nameCompany],
        )
      ).rowCount,
    ).toBe(1);

    const conflictRows = (
      await pool.query(
        `SELECT entity_type, entity_id, conflict_type, tenant_id, status
         FROM public.commercial_backfill_conflicts ORDER BY id`,
      )
    ).rows;
    expect(conflictRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          entity_type: "contacto",
          entity_id: ids.ambiguousContact,
          conflict_type: "company_ambiguous",
          tenant_id: tenantA,
          status: "pending",
        }),
        expect.objectContaining({
          entity_type: "contacto",
          entity_id: ids.duplicateContact,
          conflict_type: "company_name_ambiguous",
          tenant_id: tenantA,
        }),
        expect.objectContaining({
          entity_type: "contacto",
          entity_id: ids.ownerAmbContact,
          conflict_type: "owner_ambiguous",
        }),
        expect.objectContaining({
          entity_type: "contacto",
          entity_id: ids.mixedOwnerContact,
          conflict_type: "owner_ambiguous",
        }),
        expect.objectContaining({
          entity_type: "company",
          entity_id: ids.mixedOwnerCompany,
          conflict_type: "owner_ambiguous",
        }),
        expect.objectContaining({
          entity_type: "contacto",
          entity_id: ids.crossOwnerContact,
          conflict_type: "owner_cross_tenant",
        }),
        expect.objectContaining({
          entity_type: "company",
          entity_id: ids.crossCompany,
          conflict_type: "tenant_ambiguous",
          tenant_id: tenantA,
        }),
        expect.objectContaining({
          entity_type: "company",
          entity_id: ids.crossCompany,
          conflict_type: "tenant_ambiguous",
          tenant_id: tenantB,
        }),
      ]),
    );
    expect(
      conflictRows.filter((row) => row.entity_id === ids.orphanCompany),
    ).toEqual([]);

    await pool.query(
      "DELETE FROM public.schema_migrations WHERE version = '003'",
    );
    expect((await runMigration()).code).toBe(0);
    const conflictsAfter = (
      await pool.query(
        `SELECT entity_type, entity_id, conflict_type, tenant_id, status
         FROM public.commercial_backfill_conflicts ORDER BY id`,
      )
    ).rows;
    expect(conflictsAfter).toEqual(conflictRows);
  }, 120_000);

  it("backfill 003 confirma lotes y reanuda tras un fallo", async () => {
    expect((await runMigration()).code).toBe(0);
    await allowLegacyCommercialRows();
    const tenantId = randomUUID();
    const ownerId = randomUUID();
    const firstContact = "00000000-0000-4000-8000-000000000001";
    const secondContact = "00000000-0000-4000-8000-000000000002";
    const firstCompany = randomUUID();
    const secondCompany = randomUUID();
    await pool.query(
      "INSERT INTO public.tenants(id, nombre, subdominio) VALUES ($1, 'T007 resume', $2)",
      [tenantId, `t007-resume-${tenantId.slice(0, 8)}`],
    );
    await pool.query(
      `INSERT INTO public.users(id, email, password_hash, name, role, tenant_id)
       VALUES ($1, $2, 'unused', 'Owner', 'ventas', $3)`,
      [ownerId, `resume-${ownerId}@test.local`, tenantId],
    );
    for (const [contactId, companyId] of [
      [firstContact, firstCompany],
      [secondContact, secondCompany],
    ] as const) {
      await pool.query(
        "INSERT INTO public.companies(id, nombre) VALUES ($1, $2)",
        [companyId, `Company ${contactId}`],
      );
      await pool.query(
        "INSERT INTO public.contactos(id, tenant_id, nombre, email) VALUES ($1, $2, $3, $4)",
        [
          contactId,
          tenantId,
          `Contact ${contactId}`,
          `${contactId}@test.local`,
        ],
      );
      await pool.query(
        "INSERT INTO public.contact_companies(contact_id, company_id) VALUES ($1, $2)",
        [contactId, companyId],
      );
    }
    await pool.query(`
      CREATE FUNCTION public.fail_t007_backfill() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.id = '${secondContact}'::uuid
          AND NEW.empresa_id IS DISTINCT FROM OLD.empresa_id THEN
          RAISE EXCEPTION 'forced T007 batch failure';
        END IF;
        RETURN NEW;
      END;
      $$;
      CREATE TRIGGER fail_t007_backfill
      BEFORE UPDATE ON public.contactos
      FOR EACH ROW EXECUTE FUNCTION public.fail_t007_backfill()
    `);

    const failed = await runMigration("", {
      COMMERCIAL_BACKFILL_BATCH_SIZE: "1",
    });
    expect(failed.code).not.toBe(0);
    expect(failed.stderr).toMatch(/forced T007 batch failure/);
    const partial = await pool.query(
      `SELECT
         (SELECT empresa_id FROM public.contactos WHERE id = $1) AS first_company,
         (SELECT empresa_id FROM public.contactos WHERE id = $2) AS second_company,
         (SELECT count(*)::int FROM public.schema_migrations WHERE version = '003') AS registered`,
      [firstContact, secondContact],
    );
    expect(partial.rows[0]).toEqual({
      first_company: firstCompany,
      second_company: null,
      registered: 0,
    });

    await pool.query("DROP TRIGGER fail_t007_backfill ON public.contactos");
    await pool.query("DROP FUNCTION public.fail_t007_backfill()");
    const resumed = await runMigration("", {
      COMMERCIAL_BACKFILL_BATCH_SIZE: "1",
    });
    expect(resumed.code, resumed.stderr).toBe(0);
    const completed = await pool.query(
      `SELECT
         (SELECT empresa_id FROM public.contactos WHERE id = $1) AS first_company,
         (SELECT empresa_id FROM public.contactos WHERE id = $2) AS second_company,
         (SELECT count(*)::int FROM public.schema_migrations WHERE version = '003') AS registered`,
      [firstContact, secondContact],
    );
    expect(completed.rows[0]).toEqual({
      first_company: firstCompany,
      second_company: secondCompany,
      registered: 1,
    });
    expect((await runMigration()).code).toBe(0);
  }, 120_000);

  it("backfill 004 vincula sólo empresas unívocas, hereda cotizaciones y registra ambiguos sin duplicarlos", async () => {
    expect((await runMigration()).code).toBe(0);
    await allowLegacyCommercialRelations();
    const tenantId = randomUUID();
    const ownerId = randomUUID();
    const companyA = randomUUID();
    const companyB = randomUUID();
    const contactA = randomUUID();
    const pipelineId = randomUUID();
    const stageId = randomUUID();
    const uniqueOpp = randomUUID();
    const ambiguousOpp = randomUUID();
    const missingOpp = randomUUID();
    await pool.query(
      "INSERT INTO public.tenants(id, nombre, subdominio) VALUES ($1, 'T009 relations', $2)",
      [tenantId, `t009-${tenantId.slice(0, 8)}`],
    );
    await pool.query(
      `INSERT INTO public.users(id, email, password_hash, name, role, tenant_id)
       VALUES ($1, $2, 'unused', 'Owner', 'admin', $3)`,
      [ownerId, `t009-${ownerId}@test.local`, tenantId],
    );
    for (const [id, nombre] of [
      [companyA, "Company A"],
      [companyB, "Company B"],
    ] as const) {
      await pool.query(
        "INSERT INTO public.companies(id, tenant_id, propietario_id, nombre) VALUES ($1, $2, $3, $4)",
        [id, tenantId, ownerId, nombre],
      );
    }
    await pool.query(
      `INSERT INTO public.contactos(id, tenant_id, empresa_id, propietario_id, nombre, cargo, email, telefono)
       VALUES ($1, $2, $3, $4, 'Contact A', 'CTO', $5, '+525****5678')`,
      [contactA, tenantId, companyA, ownerId, `${contactA}@test.local`],
    );
    await pool.query(
      "INSERT INTO public.contact_companies(contact_id, company_id) VALUES ($1, $2)",
      [contactA, companyA],
    );
    await pool.query(
      "INSERT INTO public.pipelines(id, nombre) VALUES ($1, 'T009')",
      [pipelineId],
    );
    await pool.query(
      "INSERT INTO public.pipeline_stages(id, pipeline_id, nombre) VALUES ($1, $2, 'Nuevo')",
      [stageId, pipelineId],
    );
    for (const [id, contactId, importe] of [
      [uniqueOpp, contactA, 100],
      [ambiguousOpp, null, 200],
      [missingOpp, null, 300],
    ] as const) {
      await pool.query(
        `INSERT INTO public.oportunidades(id, nombre, pipeline_id, stage_id, contacto_id, propietario_id, importe, importe_manual)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
        [id, `Opp ${id}`, pipelineId, stageId, contactId, ownerId, importe],
      );
    }
    await pool.query(
      "INSERT INTO public.presupuestos(folio, oportunidad_id, total) VALUES ('T009-INHERIT', $1, 120)",
      [uniqueOpp],
    );
    for (const [folio, companyId] of [
      ["T009-AMBIG-A", companyA],
      ["T009-AMBIG-B", companyB],
    ] as const) {
      await pool.query(
        "INSERT INTO public.presupuestos(folio, oportunidad_id, empresa_id, total) VALUES ($1, $2, $3, 200)",
        [folio, ambiguousOpp, companyId],
      );
    }

    const migrated = await runMigration("", {
      COMMERCIAL_BACKFILL_BATCH_SIZE: "1",
    });
    expect(migrated.code, migrated.stderr).toBe(0);
    const opportunities = Object.fromEntries(
      (
        await pool.query(
          "SELECT id, empresa_id, importe, importe_manual FROM public.oportunidades WHERE id = ANY($1::uuid[])",
          [[uniqueOpp, ambiguousOpp, missingOpp]],
        )
      ).rows.map((row) => [row.id, row]),
    );
    expect(opportunities[uniqueOpp]).toMatchObject({
      empresa_id: companyA,
      importe: 100,
      importe_manual: 100,
    });
    expect(opportunities[ambiguousOpp].empresa_id).toBeNull();
    expect(opportunities[missingOpp].empresa_id).toBeNull();
    const inherited = await pool.query(
      "SELECT empresa_id, contacto_id FROM public.presupuestos WHERE folio = 'T009-INHERIT'",
    );
    expect(inherited.rows[0]).toEqual({
      empresa_id: companyA,
      contacto_id: contactA,
    });
    const conflicts = (
      await pool.query(
        "SELECT entity_type, entity_id, conflict_type, tenant_id FROM public.commercial_backfill_conflicts WHERE migration_version = '004' ORDER BY entity_id, conflict_type",
      )
    ).rows;
    expect(conflicts).toEqual(
      expect.arrayContaining([
        {
          entity_type: "oportunidad",
          entity_id: ambiguousOpp,
          conflict_type: "opportunity_company_ambiguous",
          tenant_id: tenantId,
        },
        {
          entity_type: "oportunidad",
          entity_id: missingOpp,
          conflict_type: "opportunity_company_missing",
          tenant_id: tenantId,
        },
      ]),
    );
    expect(conflicts.filter((row) => row.entity_id === uniqueOpp)).toEqual([]);

    await expect(
      pool.query(
        "INSERT INTO public.oportunidades(nombre, pipeline_id, stage_id) VALUES ('Missing company', $1, $2)",
        [pipelineId, stageId],
      ),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      pool.query(
        "INSERT INTO public.presupuestos(folio) VALUES ('T009-NO-PARENT')",
      ),
    ).rejects.toMatchObject({ code: "23514" });
    await pool.query(
      "DELETE FROM public.schema_migrations WHERE version = '004'",
    );
    expect((await runMigration()).code).toBe(0);
    const afterSecond = (
      await pool.query(
        "SELECT entity_type, entity_id, conflict_type, tenant_id FROM public.commercial_backfill_conflicts WHERE migration_version = '004' ORDER BY entity_id, conflict_type",
      )
    ).rows;
    expect(afterSecond).toEqual(conflicts);
  }, 120_000);

  it("backfill 004 deja una sola principal y cotización vigente, y reconcilia importes sin elegir entre ambiguos", async () => {
    expect((await runMigration()).code).toBe(0);
    await allowLegacyCommercialRelations();
    const tenantId = randomUUID();
    const ownerId = randomUUID();
    const companyId = randomUUID();
    const contactId = randomUUID();
    const ids = Object.fromEntries(
      [
        "pipelineValue",
        "pipelineDuplicate",
        "pipelineQuotes",
        "stageValue",
        "stageDuplicate",
        "stageQuotes",
        "single",
        "duplicateA",
        "duplicateB",
        "multipleQuotes",
      ].map((key) => [key, randomUUID()]),
    );
    await pool.query(
      "INSERT INTO public.tenants(id, nombre, subdominio) VALUES ($1, 'T009 current', $2)",
      [tenantId, `t009-current-${tenantId.slice(0, 8)}`],
    );
    await pool.query(
      "INSERT INTO public.users(id, email, password_hash, name, role, tenant_id) VALUES ($1, $2, 'unused', 'Owner', 'admin', $3)",
      [ownerId, `t009-current-${ownerId}@test.local`, tenantId],
    );
    await pool.query(
      "INSERT INTO public.companies(id, tenant_id, propietario_id, nombre) VALUES ($1, $2, $3, 'Current company')",
      [companyId, tenantId, ownerId],
    );
    await pool.query(
      "INSERT INTO public.contactos(id, tenant_id, empresa_id, propietario_id, nombre, cargo, email, telefono) VALUES ($1, $2, $3, $4, 'Contact', 'CTO', $5, '+525****5678')",
      [contactId, tenantId, companyId, ownerId, `${contactId}@test.local`],
    );
    for (const key of [
      "pipelineValue",
      "pipelineDuplicate",
      "pipelineQuotes",
    ] as const) {
      await pool.query(
        "INSERT INTO public.pipelines(id, nombre) VALUES ($1, $2)",
        [ids[key], `T009 ${key}`],
      );
    }
    for (const [stageKey, pipelineKey] of [
      ["stageValue", "pipelineValue"],
      ["stageDuplicate", "pipelineDuplicate"],
      ["stageQuotes", "pipelineQuotes"],
    ] as const) {
      await pool.query(
        "INSERT INTO public.pipeline_stages(id, pipeline_id, nombre) VALUES ($1, $2, 'Nuevo')",
        [ids[stageKey], ids[pipelineKey]],
      );
    }
    for (const [key, pipelineKey, stageKey, importe] of [
      ["single", "pipelineValue", "stageValue", 100],
      ["duplicateA", "pipelineDuplicate", "stageDuplicate", 40],
      ["duplicateB", "pipelineDuplicate", "stageDuplicate", 60],
      ["multipleQuotes", "pipelineQuotes", "stageQuotes", 50],
    ] as const) {
      await pool.query(
        "INSERT INTO public.oportunidades(id, nombre, pipeline_id, stage_id, empresa_id, contacto_id, propietario_id, importe, importe_manual) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)",
        [
          ids[key],
          `Opp ${key}`,
          ids[pipelineKey],
          ids[stageKey],
          companyId,
          contactId,
          ownerId,
          importe,
        ],
      );
    }
    await pool.query(
      "INSERT INTO public.presupuestos(folio, oportunidad_id, empresa_id, contacto_id, total, estado) VALUES ('T009-CURRENT', $1, $2, $3, 130, 'aceptado')",
      [ids.single, companyId, contactId],
    );
    for (const [folio, total] of [
      ["T009-CURRENT-A", 200],
      ["T009-CURRENT-B", 220],
    ] as const) {
      await pool.query(
        "INSERT INTO public.presupuestos(folio, oportunidad_id, empresa_id, contacto_id, total, estado) VALUES ($1, $2, $3, $4, $5, 'aceptado')",
        [folio, ids.multipleQuotes, companyId, contactId, total],
      );
    }

    expect((await runMigration()).code).toBe(0);
    const opportunities = Object.fromEntries(
      (
        await pool.query(
          "SELECT id, es_principal, importe, importe_manual FROM public.oportunidades WHERE id = ANY($1::uuid[])",
          [[ids.single, ids.duplicateA, ids.duplicateB, ids.multipleQuotes]],
        )
      ).rows.map((row) => [row.id, row]),
    );
    expect(opportunities[ids.single]).toMatchObject({
      es_principal: true,
      importe: 130,
      importe_manual: 100,
    });
    expect(opportunities[ids.duplicateA].es_principal).toBe(false);
    expect(opportunities[ids.duplicateB].es_principal).toBe(false);
    expect(opportunities[ids.multipleQuotes]).toMatchObject({
      es_principal: true,
      importe: 50,
      importe_manual: 50,
    });
    expect(
      (
        await pool.query(
          "SELECT es_vigente FROM public.presupuestos WHERE folio = 'T009-CURRENT'",
        )
      ).rows[0].es_vigente,
    ).toBe(true);
    expect(
      (
        await pool.query(
          "SELECT es_vigente FROM public.presupuestos WHERE folio IN ('T009-CURRENT-A', 'T009-CURRENT-B') ORDER BY folio",
        )
      ).rows,
    ).toEqual([{ es_vigente: false }, { es_vigente: false }]);
    const conflicts = (
      await pool.query(
        "SELECT entity_id, conflict_type FROM public.commercial_backfill_conflicts WHERE migration_version = '004' ORDER BY entity_id, conflict_type",
      )
    ).rows;
    expect(conflicts).toEqual(
      expect.arrayContaining([
        {
          entity_id: ids.duplicateA,
          conflict_type: "principal_open_ambiguous",
        },
        {
          entity_id: ids.duplicateB,
          conflict_type: "principal_open_ambiguous",
        },
        {
          entity_id: ids.multipleQuotes,
          conflict_type: "quote_current_ambiguous",
        },
      ]),
    );
    await expect(
      pool.query(
        "INSERT INTO public.oportunidades(nombre, pipeline_id, stage_id, empresa_id, propietario_id, es_principal) VALUES ('Second principal', $1, $2, $3, $4, true)",
        [ids.pipelineValue, ids.stageValue, companyId, ownerId],
      ),
    ).rejects.toMatchObject({ code: "23505" });
    await expect(
      pool.query(
        "INSERT INTO public.presupuestos(folio, oportunidad_id, empresa_id, contacto_id, estado, es_vigente) VALUES ('T009-SECOND-CURRENT', $1, $2, $3, 'aceptado', true)",
        [ids.single, companyId, contactId],
      ),
    ).rejects.toMatchObject({ code: "23505" });
    await pool.query(
      "DELETE FROM public.schema_migrations WHERE version = '004'",
    );
    expect((await runMigration()).code).toBe(0);
    const afterSecond = (
      await pool.query(
        "SELECT entity_id, conflict_type FROM public.commercial_backfill_conflicts WHERE migration_version = '004' ORDER BY entity_id, conflict_type",
      )
    ).rows;
    expect(afterSecond).toEqual(conflicts);
  }, 120_000);

  it("005 mapea legado conservando IDs, remapea duplicados y no deshace rename/reorder", async () => {
    expect((await runMigration()).code).toBe(0);
    await allowLegacyPipelineStages();
    await pool.query("DELETE FROM public.oportunidades");
    await pool.query("DELETE FROM public.pipeline_stages");
    await pool.query("DELETE FROM public.pipelines");

    const pipelineId = randomUUID();
    const ids = Object.fromEntries(
      [
        "prospeccion",
        "calificacion",
        "reunion",
        "propuesta",
        "negociacion",
        "ganado",
        "ganadoDuplicado",
        "perdido",
        "postventa",
      ].map((key) => [key, randomUUID()]),
    );
    await pool.query(
      "INSERT INTO public.pipelines(id, nombre) VALUES ($1, 'T010 legacy')",
      [pipelineId],
    );
    const legacy = [
      ["prospeccion", "Prospección", 1, true, false],
      ["calificacion", "Calificación", 2, false, false],
      ["reunion", "Reunión/Demostración", 3, false, false],
      ["propuesta", "Propuesta", 4, false, false],
      ["negociacion", "Negociación", 5, false, false],
      ["ganado", "Ganado", 6, false, true],
      ["perdido", "Perdido", 7, false, true],
      ["postventa", "Postventa", 8, false, false],
      ["ganadoDuplicado", "Ganado", 6, true, true],
    ] as const;
    for (const [key, nombre, orden, esInicial, esFinal] of legacy) {
      await pool.query(
        `INSERT INTO public.pipeline_stages(
           id, pipeline_id, nombre, orden, es_inicial, es_final, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          ids[key],
          pipelineId,
          nombre,
          orden,
          esInicial,
          esFinal,
          key === "ganado"
            ? new Date("2024-01-01T00:00:00Z")
            : new Date("2024-02-01T00:00:00Z"),
        ],
      );
    }

    const tenantId = randomUUID();
    const ownerId = randomUUID();
    const companyId = randomUUID();
    const opportunityId = randomUUID();
    await pool.query(
      "INSERT INTO public.tenants(id, nombre, subdominio) VALUES ($1, 'T010', $2)",
      [tenantId, `t010-${tenantId.slice(0, 8)}`],
    );
    await pool.query(
      `INSERT INTO public.users(id, email, password_hash, name, role, tenant_id)
       VALUES ($1, $2, 'unused', 'T010', 'admin', $3)`,
      [ownerId, `t010-${ownerId}@test.local`, tenantId],
    );
    await pool.query(
      "INSERT INTO public.companies(id, tenant_id, propietario_id, nombre) VALUES ($1, $2, $3, 'T010')",
      [companyId, tenantId, ownerId],
    );
    await pool.query(
      `INSERT INTO public.oportunidades(
         id, nombre, pipeline_id, stage_id, empresa_id, propietario_id,
         importe, importe_manual, estado_cierre, es_principal
       ) VALUES ($1, 'T010 duplicate', $2, $3, $4, $5, 500, 500, 'abierto', true)`,
      [opportunityId, pipelineId, ids.ganadoDuplicado, companyId, ownerId],
    );

    const migrated = await runMigration();
    expect(migrated.code, migrated.stderr).toBe(0);

    const stages = (
      await pool.query(
        `SELECT id, nombre, key, outcome, orden, activo, es_inicial, es_final
         FROM public.pipeline_stages WHERE pipeline_id = $1 ORDER BY orden`,
        [pipelineId],
      )
    ).rows;
    expect(stages.map((row) => row.key)).toEqual([
      "nuevo",
      "todo",
      "contactado",
      "presentacion",
      "levantamiento_preventa",
      "cotizacion",
      "evaluacion",
      "cierre",
      "caido",
      "postventa",
      `legacy_cierre_${ids.ganadoDuplicado.replaceAll("-", "").slice(0, 12)}`,
    ]);
    expect(stages.map((row) => row.id)).toEqual([
      ids.prospeccion,
      expect.any(String),
      expect.any(String),
      ids.reunion,
      ids.calificacion,
      ids.propuesta,
      ids.negociacion,
      ids.ganado,
      ids.perdido,
      ids.postventa,
      ids.ganadoDuplicado,
    ]);
    expect(stages.find((row) => row.key === "cierre")).toMatchObject({
      nombre: "Cierre",
      outcome: "won",
      es_final: true,
      activo: true,
    });
    expect(stages.find((row) => row.key === "caido")).toMatchObject({
      nombre: "Caído",
      outcome: "lost",
      es_final: true,
      activo: true,
    });
    expect(stages.at(-1)).toMatchObject({
      nombre: "Ganado",
      activo: false,
      outcome: "won",
    });

    const mappings = (
      await pool.query(
        `SELECT old_stage_id, new_stage_id FROM public.pipeline_stage_migration_map
         WHERE pipeline_id = $1 AND reason = 'migration_005'`,
        [pipelineId],
      )
    ).rows;
    expect(mappings).toHaveLength(11);
    expect(
      mappings.find((row) => row.old_stage_id === ids.ganadoDuplicado)
        ?.new_stage_id,
    ).toBe(ids.ganado);
    for (const key of [
      "prospeccion",
      "calificacion",
      "reunion",
      "propuesta",
      "negociacion",
      "ganado",
      "perdido",
      "postventa",
    ] as const) {
      expect(
        mappings.find((row) => row.old_stage_id === ids[key])?.new_stage_id,
      ).toBe(ids[key]);
    }

    expect(
      (
        await pool.query(
          `SELECT stage_id, estado_cierre, probabilidad, es_principal,
                cerrado_en IS NOT NULL AS cerrado, completado_en IS NOT NULL AS completado,
                importe
         FROM public.oportunidades WHERE id = $1`,
          [opportunityId],
        )
      ).rows[0],
    ).toEqual({
      stage_id: ids.ganado,
      estado_cierre: "ganado",
      probabilidad: 100,
      es_principal: false,
      cerrado: true,
      completado: true,
      importe: 500,
    });

    await pool.query(
      "UPDATE public.pipeline_stages SET nombre = 'Nuevo renombrado', orden = 42 WHERE id = $1",
      [ids.prospeccion],
    );
    await pool.query(
      "DELETE FROM public.schema_migrations WHERE version = '005'",
    );
    expect((await runMigration()).code).toBe(0);
    expect(
      (
        await pool.query(
          "SELECT nombre, key, outcome, orden FROM public.pipeline_stages WHERE id = $1",
          [ids.prospeccion],
        )
      ).rows[0],
    ).toEqual({
      nombre: "Nuevo renombrado",
      key: "nuevo",
      outcome: "open",
      orden: 42,
    });
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS count FROM public.pipeline_stages WHERE pipeline_id = $1",
          [pipelineId],
        )
      ).rows[0].count,
    ).toBe(11);
    expect((await runMigration()).code).toBe(0);
  }, 120_000);

  it("006 crea perfiles, kioskos y una sola jornada por empleado y día", async () => {
    const migrated = await runMigration();
    expect(migrated.code, migrated.stderr).toBe(0);

    const objects = await pool.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name IN ('attendance_profiles', 'attendance_devices', 'attendance_days')
       ORDER BY table_name`,
    );
    expect(objects.rows.map((row) => row.table_name)).toEqual([
      "attendance_days",
      "attendance_devices",
      "attendance_profiles",
    ]);

    const tenant = await pool.query<{ id: string }>(
      "INSERT INTO public.tenants(nombre, subdominio) VALUES ('Asistencia', 'asistencia-006') RETURNING id",
    );
    const user = await pool.query<{ id: string }>(
      `INSERT INTO public.users(email, password_hash, name, role, tenant_id)
       VALUES ('asistencia-006@test.local', 'hash', 'Empleado Uno', 'ventas', $1)
       RETURNING id`,
      [tenant.rows[0].id],
    );
    await pool.query(
      `INSERT INTO public.attendance_profiles(user_id, tenant_id, display_name, normalized_name)
       VALUES ($1, $2, 'Empleado Uno', 'empleado uno')`,
      [user.rows[0].id, tenant.rows[0].id],
    );
    await expect(
      pool.query(
        `INSERT INTO public.attendance_profiles(user_id, tenant_id, display_name, normalized_name)
         VALUES ($1, $2, 'Empleado Uno', 'empleado uno')`,
        [user.rows[0].id, tenant.rows[0].id],
      ),
    ).rejects.toMatchObject({ code: "23505" });

    const device = await pool.query<{ id: string }>(
      `INSERT INTO public.attendance_devices(tenant_id, nombre, token_hash)
       VALUES ($1, 'Recepción', 'hash-006') RETURNING id`,
      [tenant.rows[0].id],
    );
    const requestId = randomUUID();
    await pool.query(
      `INSERT INTO public.attendance_days(
         tenant_id, user_id, work_date, employee_name_snapshot,
         entry_at, entry_device_id, entry_request_id
       ) VALUES ($1, $2, '2026-11-30', 'Empleado Uno', now(), $3, $4)`,
      [tenant.rows[0].id, user.rows[0].id, device.rows[0].id, requestId],
    );
    await expect(
      pool.query(
        `INSERT INTO public.attendance_days(
           tenant_id, user_id, work_date, employee_name_snapshot,
           entry_at, entry_device_id, entry_request_id
         ) VALUES ($1, $2, '2026-11-30', 'Empleado Uno', now(), $3, $4)`,
        [tenant.rows[0].id, user.rows[0].id, device.rows[0].id, randomUUID()],
      ),
    ).rejects.toMatchObject({ code: "23505" });

    await pool.query("DELETE FROM public.users WHERE id = $1", [
      user.rows[0].id,
    ]);
    const preserved = await pool.query(
      `SELECT user_id, employee_name_snapshot FROM public.attendance_days
       WHERE tenant_id = $1 AND work_date = '2026-11-30'`,
      [tenant.rows[0].id],
    );
    expect(preserved.rows).toEqual([
      { user_id: null, employee_name_snapshot: "Empleado Uno" },
    ]);
  }, 120_000);

  it("005 y 007 crean las etapas canónicas y agregan Cliente/Seguimiento sin duplicar", async () => {
    const migrated = await runMigration();
    expect(migrated.code, migrated.stderr).toBe(0);

    const stages = await pool.query(
      `SELECT s.nombre, s.key, s.outcome, s.orden, s.es_inicial, s.es_final,
              s.probabilidad, s.activo
       FROM public.pipeline_stages AS s
       JOIN public.pipelines AS p ON p.id = s.pipeline_id
       WHERE p.nombre = 'Pipeline Principal'
       ORDER BY s.orden`,
    );
    expect(stages.rows).toEqual([
      {
        nombre: "Nuevo",
        key: "nuevo",
        outcome: "open",
        orden: 1,
        es_inicial: true,
        es_final: false,
        probabilidad: 50,
        activo: true,
      },
      {
        nombre: "ToDo",
        key: "todo",
        outcome: "open",
        orden: 2,
        es_inicial: false,
        es_final: false,
        probabilidad: 50,
        activo: true,
      },
      {
        nombre: "Contactado",
        key: "contactado",
        outcome: "open",
        orden: 3,
        es_inicial: false,
        es_final: false,
        probabilidad: 50,
        activo: true,
      },
      {
        nombre: "Presentación",
        key: "presentacion",
        outcome: "open",
        orden: 4,
        es_inicial: false,
        es_final: false,
        probabilidad: 50,
        activo: true,
      },
      {
        nombre: "Levantamiento/Preventa",
        key: "levantamiento_preventa",
        outcome: "open",
        orden: 5,
        es_inicial: false,
        es_final: false,
        probabilidad: 50,
        activo: true,
      },
      {
        nombre: "Cotización",
        key: "cotizacion",
        outcome: "open",
        orden: 6,
        es_inicial: false,
        es_final: false,
        probabilidad: 50,
        activo: true,
      },
      {
        nombre: "Evaluación",
        key: "evaluacion",
        outcome: "open",
        orden: 7,
        es_inicial: false,
        es_final: false,
        probabilidad: 50,
        activo: true,
      },
      {
        nombre: "Seguimiento",
        key: "seguimiento",
        outcome: "open",
        orden: 8,
        es_inicial: false,
        es_final: false,
        probabilidad: 100,
        activo: true,
      },
      {
        nombre: "Cierre",
        key: "cierre",
        outcome: "won",
        orden: 9,
        es_inicial: false,
        es_final: true,
        probabilidad: 100,
        activo: true,
      },
      {
        nombre: "Cliente",
        key: "cliente",
        outcome: "won",
        orden: 10,
        es_inicial: false,
        es_final: true,
        probabilidad: 100,
        activo: true,
      },
      {
        nombre: "Caído",
        key: "caido",
        outcome: "lost",
        orden: 11,
        es_inicial: false,
        es_final: true,
        probabilidad: 0,
        activo: true,
      },
    ]);
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS count FROM public.pipeline_stages WHERE key = 'postventa'",
        )
      ).rows[0].count,
    ).toBe(0);

    const historyBefore = await pool.query(
      "SELECT version, checksum, applied_at FROM public.schema_migrations ORDER BY version",
    );
    const second = await runMigration();
    expect(second.code, second.stderr).toBe(0);
    expect(second.stdout).toMatch(/sin cambios/i);
    expect(
      (
        await pool.query(
          "SELECT version, checksum, applied_at FROM public.schema_migrations ORDER BY version",
        )
      ).rows,
    ).toEqual(historyBefore.rows);
  }, 120_000);

  it("007 rechaza etapas existentes con outcome incompatible sin tocar oportunidades", async () => {
    const first = await runMigration();
    expect(first.code, first.stderr).toBe(0);
    const pipeline = await pool.query(
      "SELECT id FROM pipelines WHERE nombre = 'Pipeline Principal'",
    );
    const cliente = await pool.query(
      "SELECT id FROM pipeline_stages WHERE pipeline_id = $1 AND key = 'cliente'",
      [pipeline.rows[0].id],
    );
    const tenantId = randomUUID();
    const userId = randomUUID();
    const companyId = randomUUID();
    const opportunityId = randomUUID();
    await pool.query(
      "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, '007 incompatible', $2)",
      [tenantId, `007-incompatible-${tenantId.slice(0, 8)}`],
    );
    await pool.query(
      `INSERT INTO users(id, email, password_hash, name, role, tenant_id)
       VALUES ($1, $2, 'unused', '007', 'admin', $3)`,
      [userId, `007-${userId.slice(0, 8)}@test.local`, tenantId],
    );
    await pool.query(
      `INSERT INTO companies(
         id, tenant_id, propietario_id, nombre, razon_social, direccion,
         ciudad, estado, vertical, giro, origen, condiciones_compra
       ) VALUES (
         $1, $2, $3, '007 Company', '007 SA', 'Dirección', 'Ciudad', 'NL',
         'PyMe', 'SOCAP', 'Partner', '30 días'
       )`,
      [companyId, tenantId, userId],
    );
    await pool.query(
      "UPDATE pipeline_stages SET outcome = 'open', es_final = false WHERE id = $1",
      [cliente.rows[0].id],
    );
    await pool.query(
      `INSERT INTO oportunidades(
         id, nombre, pipeline_id, stage_id, empresa_id, propietario_id,
         importe, importe_manual, estado_cierre, es_principal
       ) VALUES ($1, '007 Opportunity', $2, $3, $4, $5, 100, 100, 'abierto', true)`,
      [
        opportunityId,
        pipeline.rows[0].id,
        cliente.rows[0].id,
        companyId,
        userId,
      ],
    );
    await pool.query("DELETE FROM schema_migrations WHERE version = '007'");

    const rejected = await runMigration();
    expect(rejected.code).not.toBe(0);
    expect(rejected.stderr).toMatch(
      /007: etapas cliente\/seguimiento incompatibles/,
    );
    const preserved = await pool.query(
      `SELECT s.outcome, o.estado_cierre, o.es_principal, o.cerrado_en
       FROM oportunidades AS o
       JOIN pipeline_stages AS s ON s.id = o.stage_id
       WHERE o.id = $1`,
      [opportunityId],
    );
    expect(preserved.rows[0]).toMatchObject({
      outcome: "open",
      estado_cierre: "abierto",
      es_principal: true,
      cerrado_en: null,
    });
    expect(
      (
        await pool.query(
          "SELECT 1 FROM schema_migrations WHERE version = '007'",
        )
      ).rowCount,
    ).toBe(0);
  }, 120_000);
});
