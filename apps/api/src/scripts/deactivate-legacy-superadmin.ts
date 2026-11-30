import pg from "pg";
import {
  deactivateLegacySuperadmin,
  PRIMARY_SUPERADMIN_EMAIL,
} from "../services/productionAccounts.js";

const apply = process.argv.includes("--apply");
if (apply && process.env.ALLOW_LEGACY_SUPERADMIN_DEACTIVATION !== "true") {
  throw new Error(
    "La aplicación requiere ALLOW_LEGACY_SUPERADMIN_DEACTIVATION=true y --apply",
  );
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  const result = await deactivateLegacySuperadmin(pool, {
    primaryEmail: process.env.SUPERADMIN_EMAIL || PRIMARY_SUPERADMIN_EMAIL,
    apply,
  });
  console.log(JSON.stringify(result, null, 2));
} finally {
  await pool.end();
}
