import type { Pool, PoolClient } from "pg";
import { COMMERCIAL_REQUIRED_CONSTRAINTS_SQL } from "../migrations/commercialBackfill.js";
import { COMMERCIAL_RELATIONS_REQUIRED_CONSTRAINTS_SQL } from "../migrations/commercialRelations.js";

export async function withLegacyCommercialRows(
  pool: Pool,
  work: (client: PoolClient) => Promise<void>,
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "ALTER TABLE public.contactos DROP CONSTRAINT contactos_commercial_required_check",
    );
    await client.query(
      "ALTER TABLE public.companies DROP CONSTRAINT companies_commercial_required_check",
    );
    await client.query(
      "ALTER TABLE public.oportunidades DROP CONSTRAINT IF EXISTS oportunidades_empresa_required_check",
    );
    await client.query(
      "ALTER TABLE public.presupuestos DROP CONSTRAINT IF EXISTS presupuestos_opportunity_required_check",
    );
    await client.query(
      "ALTER TABLE public.presupuestos DROP CONSTRAINT IF EXISTS presupuestos_current_state_check",
    );
    await client.query(
      "DROP TRIGGER IF EXISTS oportunidades_empresa_required_insert ON public.oportunidades",
    );
    await client.query(
      "DROP TRIGGER IF EXISTS presupuestos_opportunity_required_insert ON public.presupuestos",
    );
    await work(client);
    await client.query(COMMERCIAL_REQUIRED_CONSTRAINTS_SQL);
    await client.query(COMMERCIAL_RELATIONS_REQUIRED_CONSTRAINTS_SQL);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
