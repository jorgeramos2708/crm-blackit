import type { PoolClient } from "pg";

export const COMMERCIAL_RELATIONS_REQUIRED_CONSTRAINTS_SQL = `
ALTER TABLE public.oportunidades
  DROP CONSTRAINT IF EXISTS oportunidades_empresa_required_check;
ALTER TABLE public.presupuestos
  DROP CONSTRAINT IF EXISTS presupuestos_opportunity_required_check;

-- Obligatorio sólo en altas nuevas: un NOT VALID CHECK también bloquearía
-- updates no relacionados de filas legacy pendientes de conciliación Admin.
CREATE OR REPLACE FUNCTION public.enforce_opportunity_company_on_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.empresa_id IS NULL THEN
    RAISE EXCEPTION 'empresa_id es obligatorio en oportunidades nuevas'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS oportunidades_empresa_required_insert ON public.oportunidades;
CREATE TRIGGER oportunidades_empresa_required_insert
BEFORE INSERT ON public.oportunidades
FOR EACH ROW EXECUTE FUNCTION public.enforce_opportunity_company_on_insert();

CREATE OR REPLACE FUNCTION public.enforce_quote_parent_on_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.oportunidad_id IS NULL THEN
    RAISE EXCEPTION 'oportunidad_id es obligatorio en cotizaciones nuevas'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS presupuestos_opportunity_required_insert ON public.presupuestos;
CREATE TRIGGER presupuestos_opportunity_required_insert
BEFORE INSERT ON public.presupuestos
FOR EACH ROW EXECUTE FUNCTION public.enforce_quote_parent_on_insert();

ALTER TABLE public.presupuestos
  DROP CONSTRAINT IF EXISTS presupuestos_current_state_check;
ALTER TABLE public.presupuestos
  ADD CONSTRAINT presupuestos_current_state_check
  CHECK (NOT es_vigente OR estado = 'aceptado') NOT VALID;
`;

export const COMMERCIAL_RELATIONS_EXPAND_SQL = `
ALTER TABLE public.oportunidades ADD COLUMN IF NOT EXISTS empresa_id uuid;
ALTER TABLE public.oportunidades ADD COLUMN IF NOT EXISTS es_principal boolean NOT NULL DEFAULT false;
ALTER TABLE public.oportunidades ADD COLUMN IF NOT EXISTS importe_manual integer NOT NULL DEFAULT 0;
ALTER TABLE public.presupuestos ADD COLUMN IF NOT EXISTS es_vigente boolean NOT NULL DEFAULT false;
UPDATE public.oportunidades SET importe_manual = importe WHERE importe_manual = 0 AND COALESCE(importe, 0) <> 0;
CREATE INDEX IF NOT EXISTS oportunidades_empresa_id_idx ON public.oportunidades(empresa_id);
CREATE UNIQUE INDEX IF NOT EXISTS presupuestos_one_current_per_opportunity_idx
  ON public.presupuestos(oportunidad_id) WHERE es_vigente;
CREATE UNIQUE INDEX IF NOT EXISTS oportunidades_one_principal_open_idx
  ON public.oportunidades(empresa_id, pipeline_id)
  WHERE es_principal AND COALESCE(estado_cierre, 'abierto') = 'abierto'
    AND empresa_id IS NOT NULL;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'oportunidades_empresa_id_fkey'
  ) THEN
    ALTER TABLE public.oportunidades
      ADD CONSTRAINT oportunidades_empresa_id_fkey
      FOREIGN KEY (empresa_id) REFERENCES public.companies(id) ON DELETE RESTRICT
      NOT VALID;
  END IF;
END;
$$;
${COMMERCIAL_RELATIONS_REQUIRED_CONSTRAINTS_SQL}
`;

interface RelationConflict {
  entityType: "oportunidad" | "presupuesto";
  entityId: string;
  conflictType: string;
  tenantId: string | null;
  details?: Record<string, unknown>;
}

async function recordRelationConflict(
  client: PoolClient,
  input: RelationConflict,
): Promise<void> {
  await client.query(
    `INSERT INTO public.commercial_backfill_conflicts(
       migration_version, entity_type, entity_id, conflict_type, tenant_id, details
     ) VALUES ('004', $1, $2, $3, $4, $5::jsonb)
     ON CONFLICT DO NOTHING`,
    [
      input.entityType,
      input.entityId,
      input.conflictType,
      input.tenantId,
      JSON.stringify(input.details ?? {}),
    ],
  );
}

async function backfillOpportunityCompanies(
  client: PoolClient,
  batchSize: number,
): Promise<number> {
  const candidates = await client.query<{
    id: string;
    contacto_id: string | null;
    tenant_id: string | null;
  }>(
    `SELECT o.id, o.contacto_id, owner.tenant_id
     FROM public.oportunidades AS o
     LEFT JOIN public.users AS owner ON owner.id = o.propietario_id
     WHERE o.empresa_id IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.commercial_backfill_conflicts AS conflict
         WHERE conflict.migration_version = '004'
           AND conflict.entity_type = 'oportunidad'
           AND conflict.entity_id = o.id
           AND conflict.conflict_type LIKE 'opportunity\\_%' ESCAPE '\\'
       )
     ORDER BY o.id
     LIMIT $1`,
    [batchSize],
  );

  for (const opportunity of candidates.rows) {
    const companies = await client.query<{ company_id: string }>(
      `SELECT DISTINCT related.company_id
       FROM (
         SELECT c.empresa_id AS company_id
         FROM public.contactos AS c
         WHERE c.id = $1 AND c.empresa_id IS NOT NULL
         UNION
         SELECT cc.company_id
         FROM public.contact_companies AS cc
         WHERE cc.contact_id = $1
         UNION
         SELECT p.empresa_id AS company_id
         FROM public.presupuestos AS p
         WHERE p.oportunidad_id = $2 AND p.empresa_id IS NOT NULL
       ) AS related
       WHERE related.company_id IS NOT NULL
       ORDER BY related.company_id`,
      [opportunity.contacto_id, opportunity.id],
    );
    if (companies.rowCount !== 1) {
      await recordRelationConflict(client, {
        entityType: "oportunidad",
        entityId: opportunity.id,
        conflictType:
          companies.rowCount === 0
            ? "opportunity_company_missing"
            : "opportunity_company_ambiguous",
        tenantId: opportunity.tenant_id,
        details: {
          companyIds: companies.rows.map((row) => row.company_id),
        },
      });
      continue;
    }
    const companyId = companies.rows[0].company_id;
    const company = await client.query<{ tenant_id: string | null }>(
      "SELECT tenant_id FROM public.companies WHERE id = $1",
      [companyId],
    );
    if (
      company.rowCount !== 1 ||
      !opportunity.tenant_id ||
      company.rows[0].tenant_id !== opportunity.tenant_id
    ) {
      await recordRelationConflict(client, {
        entityType: "oportunidad",
        entityId: opportunity.id,
        conflictType: "opportunity_tenant_ambiguous",
        tenantId: opportunity.tenant_id,
        details: { companyId },
      });
      continue;
    }
    await client.query(
      "UPDATE public.oportunidades SET empresa_id = $2 WHERE id = $1 AND empresa_id IS NULL",
      [opportunity.id, companyId],
    );
  }
  return candidates.rowCount ?? 0;
}

async function backfillQuoteRelations(
  client: PoolClient,
  batchSize: number,
): Promise<number> {
  const candidates = await client.query<{
    id: string;
    oportunidad_id: string;
    empresa_id: string | null;
    contacto_id: string | null;
    parent_empresa_id: string | null;
    parent_contacto_id: string | null;
    tenant_id: string | null;
  }>(
    `SELECT p.id, p.oportunidad_id, p.empresa_id, p.contacto_id,
            o.empresa_id AS parent_empresa_id,
            o.contacto_id AS parent_contacto_id,
            owner.tenant_id
     FROM public.presupuestos AS p
     JOIN public.oportunidades AS o ON o.id = p.oportunidad_id
     LEFT JOIN public.users AS owner ON owner.id = o.propietario_id
     WHERE (p.empresa_id IS NULL OR p.contacto_id IS NULL)
       AND o.empresa_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.commercial_backfill_conflicts AS conflict
         WHERE conflict.migration_version = '004'
           AND conflict.entity_type = 'presupuesto'
           AND conflict.entity_id = p.id
           AND conflict.conflict_type = 'quote_relation_conflict'
       )
     ORDER BY p.id
     LIMIT $1`,
    [batchSize],
  );

  for (const quote of candidates.rows) {
    if (
      (quote.empresa_id !== null &&
        quote.empresa_id !== quote.parent_empresa_id) ||
      (quote.contacto_id !== null &&
        quote.contacto_id !== quote.parent_contacto_id)
    ) {
      await recordRelationConflict(client, {
        entityType: "presupuesto",
        entityId: quote.id,
        conflictType: "quote_relation_conflict",
        tenantId: quote.tenant_id,
        details: {
          empresaId: quote.empresa_id,
          contactoId: quote.contacto_id,
          parentEmpresaId: quote.parent_empresa_id,
          parentContactoId: quote.parent_contacto_id,
        },
      });
      continue;
    }
    await client.query(
      `UPDATE public.presupuestos
       SET empresa_id = $2, contacto_id = $3
       WHERE id = $1`,
      [quote.id, quote.parent_empresa_id, quote.parent_contacto_id],
    );
  }
  return candidates.rowCount ?? 0;
}

async function backfillPrincipalOpportunities(
  client: PoolClient,
  batchSize: number,
): Promise<number> {
  await client.query(
    `UPDATE public.oportunidades SET es_principal = false
     WHERE COALESCE(estado_cierre, 'abierto') <> 'abierto' AND es_principal`,
  );
  const groups = await client.query<{
    empresa_id: string;
    pipeline_id: string;
    opportunity_ids: string[];
    total: number;
    tenant_id: string | null;
  }>(
    `SELECT o.empresa_id, o.pipeline_id,
            array_agg(o.id ORDER BY o.id) AS opportunity_ids,
            count(*)::int AS total,
            (array_agg(owner.tenant_id ORDER BY owner.tenant_id))[1] AS tenant_id
     FROM public.oportunidades AS o
     LEFT JOIN public.users AS owner ON owner.id = o.propietario_id
     WHERE o.empresa_id IS NOT NULL
       AND COALESCE(o.estado_cierre, 'abierto') = 'abierto'
       AND NOT EXISTS (
         SELECT 1 FROM public.commercial_backfill_conflicts AS conflict
         WHERE conflict.migration_version = '004'
           AND conflict.entity_type = 'oportunidad'
           AND conflict.entity_id = o.id
           AND conflict.conflict_type = 'principal_open_ambiguous'
       )
     GROUP BY o.empresa_id, o.pipeline_id
     HAVING count(*) > 1 OR bool_or(o.es_principal = false)
     ORDER BY o.empresa_id, o.pipeline_id
     LIMIT $1`,
    [batchSize],
  );
  for (const group of groups.rows) {
    if (group.total === 1) {
      await client.query(
        "UPDATE public.oportunidades SET es_principal = true WHERE id = $1",
        [group.opportunity_ids[0]],
      );
      continue;
    }
    await client.query(
      "UPDATE public.oportunidades SET es_principal = false WHERE id = ANY($1::uuid[])",
      [group.opportunity_ids],
    );
    for (const opportunityId of group.opportunity_ids) {
      await recordRelationConflict(client, {
        entityType: "oportunidad",
        entityId: opportunityId,
        conflictType: "principal_open_ambiguous",
        tenantId: group.tenant_id,
        details: {
          empresaId: group.empresa_id,
          pipelineId: group.pipeline_id,
          openCount: group.total,
        },
      });
    }
  }
  return groups.rowCount ?? 0;
}

async function backfillCurrentQuotesAndValues(
  client: PoolClient,
  batchSize: number,
): Promise<number> {
  await client.query(
    "UPDATE public.presupuestos SET es_vigente = false WHERE estado <> 'aceptado' AND es_vigente",
  );
  const groups = await client.query<{
    oportunidad_id: string;
    quote_ids: string[];
    totals: number[];
    total: number;
    current_total: number;
    tenant_id: string | null;
  }>(
    `SELECT o.id AS oportunidad_id,
            array_agg(p.id ORDER BY p.id) AS quote_ids,
            array_agg(p.total ORDER BY p.id) AS totals,
            count(*)::int AS total,
            max(p.total)::int AS current_total,
            (array_agg(owner.tenant_id ORDER BY owner.tenant_id))[1] AS tenant_id
     FROM public.oportunidades AS o
     JOIN public.presupuestos AS p ON p.oportunidad_id = o.id AND p.estado = 'aceptado'
     LEFT JOIN public.users AS owner ON owner.id = o.propietario_id
     WHERE NOT EXISTS (
       SELECT 1 FROM public.commercial_backfill_conflicts AS conflict
       WHERE conflict.migration_version = '004'
         AND conflict.entity_type = 'oportunidad'
         AND conflict.entity_id = o.id
         AND conflict.conflict_type = 'quote_current_ambiguous'
     )
     GROUP BY o.id
     HAVING count(*) > 1
       OR bool_or(p.es_vigente = false)
       OR (count(*) = 1 AND max(o.importe) IS DISTINCT FROM max(p.total))
     ORDER BY o.id
     LIMIT $1`,
    [batchSize],
  );
  for (const group of groups.rows) {
    if (group.total === 1) {
      await client.query(
        "UPDATE public.presupuestos SET es_vigente = true WHERE id = $1",
        [group.quote_ids[0]],
      );
      await client.query(
        "UPDATE public.oportunidades SET importe = $2 WHERE id = $1",
        [group.oportunidad_id, group.current_total],
      );
      continue;
    }
    await client.query(
      "UPDATE public.presupuestos SET es_vigente = false WHERE id = ANY($1::uuid[])",
      [group.quote_ids],
    );
    await client.query(
      "UPDATE public.oportunidades SET importe = importe_manual WHERE id = $1",
      [group.oportunidad_id],
    );
    await recordRelationConflict(client, {
      entityType: "oportunidad",
      entityId: group.oportunidad_id,
      conflictType: "quote_current_ambiguous",
      tenantId: group.tenant_id,
      details: { quoteIds: group.quote_ids, acceptedCount: group.total },
    });
  }
  return groups.rowCount ?? 0;
}

export async function backfillCommercialRelationsBatch(
  client: PoolClient,
  batchSize: number,
): Promise<number> {
  for (const step of [
    backfillOpportunityCompanies,
    backfillQuoteRelations,
    backfillPrincipalOpportunities,
    backfillCurrentQuotesAndValues,
  ]) {
    const processed = await step(client, batchSize);
    if (processed > 0) return processed;
  }
  return 0;
}
