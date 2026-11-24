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

function startMigration() {
  let finished = false;
  const result = new Promise<MigrationResult>((resolveResult, reject) => {
    const child = spawn(process.execPath, [tsxCli, "src/migrate.ts"], {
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
    child.on("close", (code) => {
      finished = true;
      resolveResult({ code, stdout, stderr });
    });
  });
  return { result, hasFinished: () => finished };
}

function runMigration(): Promise<MigrationResult> {
  return startMigration().result;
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
       FROM public.schema_migrations`,
    );
    expect(history.rows).toHaveLength(1);
    expect(history.rows[0]).toMatchObject({
      version: "001",
      name: "bootstrap",
    });
    expect(history.rows[0].checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(history.rows[0].applied_at).toBeInstanceOf(Date);

    const second = await runMigration();
    expect(second.code, second.stderr).toBe(0);
    expect(second.stdout).toMatch(/sin cambios/i);

    const afterSecond = await pool.query(
      `SELECT version, name, checksum, applied_at
       FROM public.schema_migrations`,
    );
    expect(afterSecond.rows).toEqual(history.rows);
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
    expect(history.rows[0].count).toBe(1);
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
