import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { pool } from "./test/setup.js";
import { deactivateLegacySuperadmin } from "./services/productionAccounts.js";

const tag = `t014-${randomUUID().slice(0, 8)}`;
let tenantId: string;
let primaryEmail: string;
let legacyEmail: string;

async function createUser(email: string, role = "superadmin", activo = true) {
  await pool.query(
    `INSERT INTO users(id, email, password_hash, name, role, tenant_id, activo)
     VALUES ($1, $2, 'not-used', $2, $3, $4, $5)`,
    [randomUUID(), email, role, tenantId, activo],
  );
}

async function fixture() {
  tenantId = randomUUID();
  await pool.query(
    "INSERT INTO tenants(id, nombre, subdominio) VALUES ($1, 'T014', $2)",
    [tenantId, `${tag}-${tenantId.slice(0, 8)}`],
  );
  primaryEmail = `${tag}-primary@test.local`;
  legacyEmail = `${tag}-legacy@test.local`;
  await createUser(primaryEmail);
  await createUser(legacyEmail);
}

function options(apply = false) {
  return { primaryEmail, legacyEmail, apply };
}

async function legacyState() {
  const result = await pool.query(
    "SELECT activo, token_version FROM users WHERE email = $1",
    [legacyEmail],
  );
  return result.rows[0];
}

afterEach(async () => {
  await pool.query("UPDATE users SET manager_id = NULL WHERE tenant_id = $1", [
    tenantId,
  ]);
  await pool.query("DELETE FROM users WHERE tenant_id = $1", [tenantId]);
  await pool.query("DELETE FROM tenants WHERE id = $1", [tenantId]);
});

describe("T014 higiene del SuperAdmin de producción", () => {
  it("dry-run no modifica y apply desactiva legacy e invalida tokens", async () => {
    await fixture();
    const dryRun = await deactivateLegacySuperadmin(pool, options());
    expect(dryRun).toMatchObject({
      legacyFound: true,
      deactivated: 0,
      dryRun: true,
    });
    expect((await legacyState()).activo).toBe(true);

    const applied = await deactivateLegacySuperadmin(pool, options(true));
    expect(applied).toMatchObject({
      legacyFound: true,
      deactivated: 1,
      dryRun: false,
    });
    expect(await legacyState()).toEqual({ activo: false, token_version: 1 });
    const second = await deactivateLegacySuperadmin(pool, options(true));
    expect(second.deactivated).toBe(0);
    expect(await legacyState()).toEqual({ activo: false, token_version: 1 });
  });

  it("falla cerrado si el SuperAdmin BlackIT no está activo", async () => {
    await fixture();
    await pool.query("UPDATE users SET activo = false WHERE email = $1", [
      primaryEmail,
    ]);
    await expect(
      deactivateLegacySuperadmin(pool, options(true)),
    ).rejects.toThrow(/SuperAdmin principal activo/);
    expect((await legacyState()).activo).toBe(true);
  });
});
