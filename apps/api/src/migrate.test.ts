import { spawn } from "node:child_process";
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

function startMigration(superadminEmail = "") {
  let finished = false;
  const result = new Promise<MigrationResult>((resolveResult, reject) => {
    const child = spawn(process.execPath, [tsxCli, "src/migrate.ts"], {
      cwd: apiRoot,
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        SUPERADMIN_EMAIL: superadminEmail,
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

function runMigration(superadminEmail = ""): Promise<MigrationResult> {
  return startMigration(superadminEmail).result;
}

function runSeed(): Promise<MigrationResult> {
  return new Promise((resolveResult, reject) => {
    const child = spawn(process.execPath, [tsxCli, "src/seed.ts"], {
      cwd: apiRoot,
      env: { ...process.env, DATABASE_URL: databaseUrl },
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
    expect(history.rows).toHaveLength(2);
    expect(history.rows[0]).toMatchObject({
      version: "001",
      name: "bootstrap",
    });
    expect(history.rows[1]).toMatchObject({
      version: "002",
      name: "roles_hierarchy",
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

  it("siembra admin@crm.local como superadmin activo una sola vez", async () => {
    const migrated = await runMigration();
    expect(migrated.code, migrated.stderr).toBe(0);
    const first = await runSeed();
    expect(first.code, first.stderr).toBe(0);
    const second = await runSeed();
    expect(second.code, second.stderr).toBe(0);

    const seeded = await pool.query(
      `SELECT email, role, activo, tenant_id, count(*) OVER()::int AS total
       FROM public.users WHERE email = 'admin@crm.local'`,
    );
    expect(seeded.rows).toHaveLength(1);
    expect(seeded.rows[0]).toMatchObject({
      email: "admin@crm.local",
      role: "superadmin",
      activo: true,
      total: 1,
    });
    expect(seeded.rows[0].tenant_id).not.toBeNull();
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
    expect(history.rows[0].count).toBe(2);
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
});
