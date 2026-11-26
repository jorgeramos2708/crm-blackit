import type { PoolClient } from "pg";

export const COMMERCIAL_REQUIRED_CONSTRAINTS_SQL = `
DO $$
BEGIN
  ALTER TABLE public.contactos
    DROP CONSTRAINT IF EXISTS contactos_commercial_required_check;
  ALTER TABLE public.contactos
    ADD CONSTRAINT contactos_commercial_required_check
    CHECK (
      tenant_id IS NOT NULL
      AND empresa_id IS NOT NULL
      AND propietario_id IS NOT NULL
      AND nombre IS NOT NULL AND btrim(nombre) <> ''
      AND cargo IS NOT NULL AND btrim(cargo) <> ''
      AND email IS NOT NULL AND btrim(email) <> ''
      AND telefono IS NOT NULL AND btrim(telefono) <> ''
    ) NOT VALID;

  ALTER TABLE public.companies
    DROP CONSTRAINT IF EXISTS companies_commercial_required_check;
  ALTER TABLE public.companies
    ADD CONSTRAINT companies_commercial_required_check
    CHECK (
      tenant_id IS NOT NULL
      AND propietario_id IS NOT NULL
      AND nombre IS NOT NULL AND btrim(nombre) <> ''
    ) NOT VALID;
END;
$$;
`;

interface ConflictInput {
  entityType: "contacto" | "company";
  entityId: string;
  conflictType: string;
  tenantId: string | null;
  details?: Record<string, unknown>;
}

async function recordConflict(
  client: PoolClient,
  input: ConflictInput,
): Promise<void> {
  await client.query(
    `INSERT INTO public.commercial_backfill_conflicts(
       migration_version, entity_type, entity_id, conflict_type, tenant_id, details
     ) VALUES ('003', $1, $2, $3, $4, $5::jsonb)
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

async function companyRelations(client: PoolClient, companyId: string) {
  const result = await client.query<{
    id: string;
    tenant_id: string | null;
    propietario_id: string | null;
  }>(
    `WITH related_contacts AS (
       SELECT contact_id AS id FROM public.contact_companies WHERE company_id = $1
       UNION
       SELECT id FROM public.contactos WHERE empresa_id = $1
       UNION
       SELECT contacto_id AS id FROM public.presupuestos
       WHERE empresa_id = $1 AND contacto_id IS NOT NULL
     )
     SELECT c.id, c.tenant_id, c.propietario_id
     FROM related_contacts AS related
     JOIN public.contactos AS c ON c.id = related.id`,
    [companyId],
  );
  return result.rows;
}

function singleTenant(rows: Array<{ tenant_id: string | null }>): {
  tenantId: string | null;
  unambiguous: boolean;
  tenants: string[];
} {
  const tenants = [
    ...new Set(
      rows
        .map((row) => row.tenant_id)
        .filter((tenantId): tenantId is string => tenantId !== null),
    ),
  ].sort();
  const hasNull = rows.some((row) => row.tenant_id === null);
  return {
    tenantId: tenants.length === 1 && !hasNull ? tenants[0] : null,
    unambiguous: tenants.length === 1 && !hasNull,
    tenants,
  };
}

async function backfillContactCompanies(
  client: PoolClient,
  batchSize: number,
): Promise<number> {
  const candidates = await client.query<{
    id: string;
    tenant_id: string | null;
    empresa: string | null;
  }>(
    `SELECT c.id, c.tenant_id, c.empresa
     FROM public.contactos AS c
     WHERE c.empresa_id IS NULL
       AND (
         btrim(c.empresa) <> ''
         OR EXISTS (
           SELECT 1 FROM public.contact_companies AS cc WHERE cc.contact_id = c.id
         )
       )
       AND NOT EXISTS (
         SELECT 1 FROM public.commercial_backfill_conflicts AS conflict
         WHERE conflict.migration_version = '003'
           AND conflict.entity_type = 'contacto'
           AND conflict.entity_id = c.id
           AND conflict.conflict_type LIKE 'company\\_%' ESCAPE '\\'
       )
     ORDER BY c.id
     LIMIT $1`,
    [batchSize],
  );

  for (const contact of candidates.rows) {
    const linked = await client.query<{ company_id: string }>(
      `SELECT company_id FROM public.contact_companies
       WHERE contact_id = $1 ORDER BY company_id`,
      [contact.id],
    );
    if (linked.rowCount! > 1) {
      await recordConflict(client, {
        entityType: "contacto",
        entityId: contact.id,
        conflictType: "company_ambiguous",
        tenantId: contact.tenant_id,
        details: { relationCount: linked.rowCount },
      });
      continue;
    }

    let companyId = linked.rows[0]?.company_id as string | undefined;
    if (!companyId) {
      const matches = await client.query<{ id: string }>(
        `SELECT id FROM public.companies
         WHERE lower(btrim(nombre)) = lower(btrim($1)) ORDER BY id`,
        [contact.empresa],
      );
      if (matches.rowCount === 0) {
        await recordConflict(client, {
          entityType: "contacto",
          entityId: contact.id,
          conflictType: "company_name_not_found",
          tenantId: contact.tenant_id,
          details: { legacyName: contact.empresa },
        });
        continue;
      }
      if (matches.rowCount! > 1) {
        await recordConflict(client, {
          entityType: "contacto",
          entityId: contact.id,
          conflictType: "company_name_ambiguous",
          tenantId: contact.tenant_id,
          details: {
            relationCount: matches.rowCount,
            legacyName: contact.empresa,
          },
        });
        continue;
      }
      companyId = matches.rows[0].id;
    }

    const companyResult = await client.query<{
      id: string;
      tenant_id: string | null;
    }>("SELECT id, tenant_id FROM public.companies WHERE id = $1", [companyId]);
    const company = companyResult.rows[0];
    if (
      !company ||
      !contact.tenant_id ||
      (company.tenant_id !== null && company.tenant_id !== contact.tenant_id)
    ) {
      await recordConflict(client, {
        entityType: "contacto",
        entityId: contact.id,
        conflictType: "company_cross_tenant",
        tenantId: contact.tenant_id,
      });
      continue;
    }

    const relations = await companyRelations(client, companyId);
    const relatedTenants: Array<{ tenant_id: string | null }> = [...relations];
    if (linked.rowCount === 0) {
      const sameName = await client.query<{ tenant_id: string | null }>(
        `SELECT DISTINCT c.tenant_id
         FROM public.contactos AS c
         WHERE c.empresa_id IS NULL
           AND lower(btrim(c.empresa)) = lower(btrim($1))
           AND NOT EXISTS (
             SELECT 1 FROM public.contact_companies AS cc WHERE cc.contact_id = c.id
           )`,
        [contact.empresa],
      );
      relatedTenants.push(...sameName.rows);
    }
    const tenant = singleTenant(relatedTenants);
    if (!tenant.unambiguous || tenant.tenantId !== contact.tenant_id) {
      await recordConflict(client, {
        entityType: "contacto",
        entityId: contact.id,
        conflictType: "company_cross_tenant",
        tenantId: contact.tenant_id,
        details: { tenantCount: tenant.tenants.length },
      });
      continue;
    }

    await client.query(
      "UPDATE public.contactos SET empresa_id = $2 WHERE id = $1 AND empresa_id IS NULL",
      [contact.id, companyId],
    );
    await client.query(
      `INSERT INTO public.contact_companies(contact_id, company_id)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [contact.id, companyId],
    );
  }
  return candidates.rowCount ?? 0;
}

async function backfillCompanyTenants(
  client: PoolClient,
  batchSize: number,
): Promise<number> {
  const candidates = await client.query<{ id: string }>(
    `SELECT company.id
     FROM public.companies AS company
     WHERE company.tenant_id IS NULL
       AND (
         EXISTS (SELECT 1 FROM public.contact_companies AS cc WHERE cc.company_id = company.id)
         OR EXISTS (SELECT 1 FROM public.contactos AS c WHERE c.empresa_id = company.id)
         OR EXISTS (SELECT 1 FROM public.presupuestos AS p WHERE p.empresa_id = company.id AND p.contacto_id IS NOT NULL)
       )
       AND NOT EXISTS (
         SELECT 1 FROM public.commercial_backfill_conflicts AS conflict
         WHERE conflict.migration_version = '003'
           AND conflict.entity_type = 'company'
           AND conflict.entity_id = company.id
           AND conflict.conflict_type LIKE 'tenant\\_%' ESCAPE '\\'
       )
     ORDER BY company.id
     LIMIT $1`,
    [batchSize],
  );

  for (const company of candidates.rows) {
    const tenant = singleTenant(await companyRelations(client, company.id));
    if (tenant.unambiguous) {
      await client.query(
        "UPDATE public.companies SET tenant_id = $2 WHERE id = $1 AND tenant_id IS NULL",
        [company.id, tenant.tenantId],
      );
      continue;
    }
    if (tenant.tenants.length === 0) {
      await recordConflict(client, {
        entityType: "company",
        entityId: company.id,
        conflictType: "tenant_ambiguous",
        tenantId: null,
      });
      continue;
    }
    for (const tenantId of tenant.tenants) {
      await recordConflict(client, {
        entityType: "company",
        entityId: company.id,
        conflictType: "tenant_ambiguous",
        tenantId,
        details: { tenantCount: tenant.tenants.length },
      });
    }
  }
  return candidates.rowCount ?? 0;
}

async function activeOwnerInTenant(
  client: PoolClient,
  ownerId: string,
  tenantId: string | null,
): Promise<boolean> {
  if (!tenantId) return false;
  const result = await client.query(
    `SELECT 1 FROM public.users
     WHERE id = $1 AND tenant_id = $2 AND activo = true`,
    [ownerId, tenantId],
  );
  return result.rowCount === 1;
}

async function backfillContactOwners(
  client: PoolClient,
  batchSize: number,
): Promise<number> {
  const candidates = await client.query<{
    id: string;
    tenant_id: string | null;
  }>(
    `SELECT c.id, c.tenant_id
     FROM public.contactos AS c
     WHERE c.propietario_id IS NULL
       AND EXISTS (
         SELECT 1 FROM public.oportunidades AS o
         WHERE o.contacto_id = c.id AND o.propietario_id IS NOT NULL
       )
       AND NOT EXISTS (
         SELECT 1 FROM public.commercial_backfill_conflicts AS conflict
         WHERE conflict.migration_version = '003'
           AND conflict.entity_type = 'contacto'
           AND conflict.entity_id = c.id
           AND conflict.conflict_type LIKE 'owner\\_%' ESCAPE '\\'
       )
     ORDER BY c.id
     LIMIT $1`,
    [batchSize],
  );

  for (const contact of candidates.rows) {
    const owners = await client.query<{ owner_id: string | null }>(
      `SELECT propietario_id AS owner_id
       FROM public.oportunidades
       WHERE contacto_id = $1
       ORDER BY owner_id`,
      [contact.id],
    );
    const ownerIds = [
      ...new Set(
        owners.rows
          .map((row) => row.owner_id)
          .filter((ownerId): ownerId is string => ownerId !== null),
      ),
    ];
    const hasUnassigned = owners.rows.some((row) => row.owner_id === null);
    if (ownerIds.length !== 1 || hasUnassigned) {
      await recordConflict(client, {
        entityType: "contacto",
        entityId: contact.id,
        conflictType: "owner_ambiguous",
        tenantId: contact.tenant_id,
        details: { relationCount: ownerIds.length, hasUnassigned },
      });
      continue;
    }
    const ownerId = ownerIds[0];
    if (!(await activeOwnerInTenant(client, ownerId, contact.tenant_id))) {
      await recordConflict(client, {
        entityType: "contacto",
        entityId: contact.id,
        conflictType: "owner_cross_tenant",
        tenantId: contact.tenant_id,
      });
      continue;
    }
    await client.query(
      "UPDATE public.contactos SET propietario_id = $2 WHERE id = $1 AND propietario_id IS NULL",
      [contact.id, ownerId],
    );
  }
  return candidates.rowCount ?? 0;
}

async function companyOwnerIds(
  client: PoolClient,
  companyId: string,
): Promise<{ ownerIds: string[]; hasUnassigned: boolean }> {
  const result = await client.query<{
    owner_ids: string[];
    has_unassigned: boolean;
  }>(
    `WITH related_contacts AS (
       SELECT contact_id AS id FROM public.contact_companies WHERE company_id = $1
       UNION
       SELECT id FROM public.contactos WHERE empresa_id = $1
       UNION
       SELECT contacto_id AS id FROM public.presupuestos
       WHERE empresa_id = $1 AND contacto_id IS NOT NULL
     ), relation_owners AS (
       SELECT c.propietario_id AS owner_id
       FROM related_contacts AS related
       JOIN public.contactos AS c ON c.id = related.id
       UNION ALL
       SELECT o.propietario_id AS owner_id
       FROM related_contacts AS related
       JOIN public.oportunidades AS o ON o.contacto_id = related.id
       UNION ALL
       SELECT o.propietario_id AS owner_id
       FROM public.presupuestos AS p
       JOIN public.oportunidades AS o ON o.id = p.oportunidad_id
       WHERE p.empresa_id = $1
     ), owners AS (
       SELECT DISTINCT owner_id FROM relation_owners WHERE owner_id IS NOT NULL
     )
     SELECT
       COALESCE(
         (SELECT array_agg(owner_id ORDER BY owner_id) FROM owners),
         '{}'::uuid[]
       ) AS owner_ids,
       EXISTS(
         SELECT 1 FROM relation_owners WHERE owner_id IS NULL
       ) AS has_unassigned`,
    [companyId],
  );
  return {
    ownerIds: result.rows[0].owner_ids,
    hasUnassigned: result.rows[0].has_unassigned,
  };
}

async function backfillCompanyOwners(
  client: PoolClient,
  batchSize: number,
): Promise<number> {
  const candidates = await client.query<{ id: string; tenant_id: string }>(
    `SELECT company.id, company.tenant_id
     FROM public.companies AS company
     WHERE company.propietario_id IS NULL
       AND company.tenant_id IS NOT NULL
       AND (
         EXISTS (
           SELECT 1 FROM public.contact_companies AS cc
           JOIN public.contactos AS c ON c.id = cc.contact_id
           LEFT JOIN public.oportunidades AS o ON o.contacto_id = c.id
           WHERE cc.company_id = company.id
             AND (c.propietario_id IS NOT NULL OR o.propietario_id IS NOT NULL)
         )
         OR EXISTS (
           SELECT 1 FROM public.contactos AS c
           LEFT JOIN public.oportunidades AS o ON o.contacto_id = c.id
           WHERE c.empresa_id = company.id
             AND (c.propietario_id IS NOT NULL OR o.propietario_id IS NOT NULL)
         )
         OR EXISTS (
           SELECT 1 FROM public.presupuestos AS p
           LEFT JOIN public.oportunidades AS o ON o.id = p.oportunidad_id
           LEFT JOIN public.contactos AS c ON c.id = p.contacto_id
           WHERE p.empresa_id = company.id
             AND (c.propietario_id IS NOT NULL OR o.propietario_id IS NOT NULL)
         )
       )
       AND NOT EXISTS (
         SELECT 1 FROM public.commercial_backfill_conflicts AS conflict
         WHERE conflict.migration_version = '003'
           AND conflict.entity_type = 'company'
           AND conflict.entity_id = company.id
           AND conflict.conflict_type LIKE 'owner\\_%' ESCAPE '\\'
       )
     ORDER BY company.id
     LIMIT $1`,
    [batchSize],
  );

  for (const company of candidates.rows) {
    const { ownerIds, hasUnassigned } = await companyOwnerIds(
      client,
      company.id,
    );
    if (ownerIds.length !== 1 || hasUnassigned) {
      await recordConflict(client, {
        entityType: "company",
        entityId: company.id,
        conflictType: "owner_ambiguous",
        tenantId: company.tenant_id,
        details: { relationCount: ownerIds.length, hasUnassigned },
      });
      continue;
    }
    if (!(await activeOwnerInTenant(client, ownerIds[0], company.tenant_id))) {
      await recordConflict(client, {
        entityType: "company",
        entityId: company.id,
        conflictType: "owner_cross_tenant",
        tenantId: company.tenant_id,
      });
      continue;
    }
    await client.query(
      "UPDATE public.companies SET propietario_id = $2 WHERE id = $1 AND propietario_id IS NULL",
      [company.id, ownerIds[0]],
    );
  }
  return candidates.rowCount ?? 0;
}

export async function backfillCommercialBatch(
  client: PoolClient,
  batchSize: number,
): Promise<number> {
  for (const step of [
    backfillContactCompanies,
    backfillCompanyTenants,
    backfillContactOwners,
    backfillCompanyOwners,
  ]) {
    const processed = await step(client, batchSize);
    if (processed > 0) return processed;
  }
  await client.query(
    `INSERT INTO public.contact_companies(contact_id, company_id)
     SELECT id, empresa_id FROM public.contactos WHERE empresa_id IS NOT NULL
     ON CONFLICT DO NOTHING`,
  );
  return 0;
}
