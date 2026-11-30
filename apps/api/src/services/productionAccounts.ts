import type { Pool } from "pg";

export const PRIMARY_SUPERADMIN_EMAIL = "admin@blackit.com.mx";
export const LEGACY_SUPERADMIN_EMAIL = "admin@crm.local";

export interface LegacySuperadminResult {
  primaryEmail: string;
  legacyEmail: string;
  legacyFound: boolean;
  deactivated: number;
  dryRun: boolean;
}

export async function deactivateLegacySuperadmin(
  pool: Pool,
  options: {
    primaryEmail?: string;
    legacyEmail?: string;
    apply?: boolean;
  } = {},
): Promise<LegacySuperadminResult> {
  const primaryEmail = (options.primaryEmail || PRIMARY_SUPERADMIN_EMAIL)
    .trim()
    .toLowerCase();
  const legacyEmail = (options.legacyEmail || LEGACY_SUPERADMIN_EMAIL)
    .trim()
    .toLowerCase();
  const apply = options.apply === true;
  if (primaryEmail === legacyEmail) {
    throw new Error("El SuperAdmin principal y el legacy deben ser distintos");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const primary = await client.query(
      `SELECT id FROM public.users
       WHERE lower(email) = $1 AND role = 'superadmin' AND activo = true
       FOR UPDATE`,
      [primaryEmail],
    );
    if (primary.rowCount !== 1) {
      throw new Error(
        `Debe existir exactamente un SuperAdmin principal activo: ${primaryEmail}`,
      );
    }
    const legacy = await client.query(
      `SELECT id FROM public.users WHERE lower(email) = $1 FOR UPDATE`,
      [legacyEmail],
    );
    let deactivated = 0;
    if (apply && legacy.rows.length) {
      const updated = await client.query(
        `UPDATE public.users
         SET activo = false, token_version = token_version + 1, updated_at = now()
         WHERE lower(email) = $1 AND id <> $2 AND activo = true`,
        [legacyEmail, primary.rows[0].id],
      );
      deactivated = updated.rowCount || 0;
    }
    await client.query("COMMIT");
    return {
      primaryEmail,
      legacyEmail,
      legacyFound: legacy.rows.length > 0,
      deactivated,
      dryRun: !apply,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
