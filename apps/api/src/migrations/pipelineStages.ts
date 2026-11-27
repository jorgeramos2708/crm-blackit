import type { PoolClient } from "pg";

export const PIPELINE_STAGE_MIGRATION_REASON = "migration_005";

export const CANONICAL_PIPELINE_STAGES = [
  {
    key: "nuevo",
    nombre: "Nuevo",
    outcome: "open",
    orden: 1,
    probabilidad: 50,
    aliases: ["Nuevo", "Prospección"],
  },
  {
    key: "todo",
    nombre: "ToDo",
    outcome: "open",
    orden: 2,
    probabilidad: 50,
    aliases: ["ToDo"],
  },
  {
    key: "contactado",
    nombre: "Contactado",
    outcome: "open",
    orden: 3,
    probabilidad: 50,
    aliases: ["Contactado"],
  },
  {
    key: "presentacion",
    nombre: "Presentación",
    outcome: "open",
    orden: 4,
    probabilidad: 50,
    aliases: ["Presentación", "Reunión/Demostración"],
  },
  {
    key: "levantamiento_preventa",
    nombre: "Levantamiento/Preventa",
    outcome: "open",
    orden: 5,
    probabilidad: 50,
    aliases: ["Levantamiento/Preventa", "Calificación", "Calificado"],
  },
  {
    key: "cotizacion",
    nombre: "Cotización",
    outcome: "open",
    orden: 6,
    probabilidad: 50,
    aliases: ["Cotización", "Propuesta"],
  },
  {
    key: "evaluacion",
    nombre: "Evaluación",
    outcome: "open",
    orden: 7,
    probabilidad: 50,
    aliases: ["Evaluación", "Negociación"],
  },
  {
    key: "cierre",
    nombre: "Cierre",
    outcome: "won",
    orden: 8,
    probabilidad: 100,
    aliases: ["Cierre", "Ganado"],
  },
  {
    key: "caido",
    nombre: "Caído",
    outcome: "lost",
    orden: 9,
    probabilidad: 0,
    aliases: ["Caído", "Perdido"],
  },
] as const;

export const PIPELINE_STAGES_EXPAND_SQL = `
ALTER TABLE public.pipeline_stages
  ADD COLUMN IF NOT EXISTS key character varying(80) NOT NULL
    DEFAULT ('etapa_' || substr(md5(gen_random_uuid()::text), 1, 24));
ALTER TABLE public.pipeline_stages
  ADD COLUMN IF NOT EXISTS outcome character varying(10) NOT NULL DEFAULT 'open';
ALTER TABLE public.pipeline_stages
  ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS public.pipeline_stage_migration_map (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pipeline_id uuid NOT NULL,
  old_stage_id uuid NOT NULL,
  new_stage_id uuid NOT NULL,
  old_name character varying(100) NOT NULL,
  new_key character varying(80) NOT NULL,
  reason character varying(40) NOT NULL DEFAULT 'migration_005',
  mapped_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT pipeline_stage_migration_map_old_reason_unique
    UNIQUE (old_stage_id, reason)
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.pipelines) THEN
    INSERT INTO public.pipelines(nombre, descripcion, activo)
    VALUES ('Pipeline Principal', 'Pipeline comercial estándar', true);
  END IF;
END;
$$;
`;

export const PIPELINE_STAGES_CONTRACT_SQL = `
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.pipeline_stages
    WHERE key IS NULL
      OR key !~ '^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$'
      OR outcome NOT IN ('open', 'won', 'lost')
  ) THEN
    RAISE EXCEPTION '005: hay etapas con key/outcome inválido';
  END IF;
  IF EXISTS (
    SELECT pipeline_id, key FROM public.pipeline_stages
    GROUP BY pipeline_id, key HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION '005: hay keys duplicadas';
  END IF;
  IF EXISTS (
    SELECT pipeline_id, orden FROM public.pipeline_stages
    GROUP BY pipeline_id, orden HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION '005: hay órdenes duplicados';
  END IF;
  IF EXISTS (
    SELECT p.id FROM public.pipelines p
    LEFT JOIN public.pipeline_stages s
      ON s.pipeline_id = p.id AND s.es_inicial
    GROUP BY p.id
    HAVING count(s.id) <> 1
  ) THEN
    RAISE EXCEPTION '005: cada pipeline migrado debe tener una etapa inicial';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.oportunidades o
    JOIN public.pipeline_stages s ON s.id = o.stage_id
    WHERE s.pipeline_id <> o.pipeline_id
  ) THEN
    RAISE EXCEPTION '005: hay oportunidades con etapa de otro pipeline';
  END IF;
END;
$$;

ALTER TABLE public.pipeline_stages
  DROP CONSTRAINT IF EXISTS pipeline_stages_key_check;
ALTER TABLE public.pipeline_stages
  ADD CONSTRAINT pipeline_stages_key_check
  CHECK (key ~ '^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$');
ALTER TABLE public.pipeline_stages
  DROP CONSTRAINT IF EXISTS pipeline_stages_outcome_check;
ALTER TABLE public.pipeline_stages
  ADD CONSTRAINT pipeline_stages_outcome_check
  CHECK (outcome IN ('open', 'won', 'lost'));

UPDATE public.pipeline_stages
SET es_final = outcome <> 'open', es_inicial = key = 'nuevo'
WHERE es_final IS DISTINCT FROM (outcome <> 'open')
   OR es_inicial IS DISTINCT FROM (key = 'nuevo');

CREATE UNIQUE INDEX IF NOT EXISTS pipeline_stages_pipeline_key_idx
  ON public.pipeline_stages(pipeline_id, key);
CREATE UNIQUE INDEX IF NOT EXISTS pipeline_stages_pipeline_orden_idx
  ON public.pipeline_stages(pipeline_id, orden);
CREATE UNIQUE INDEX IF NOT EXISTS pipeline_stages_one_initial_idx
  ON public.pipeline_stages(pipeline_id) WHERE es_inicial;
CREATE UNIQUE INDEX IF NOT EXISTS pipeline_stages_id_pipeline_idx
  ON public.pipeline_stages(id, pipeline_id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'oportunidades_stage_pipeline_fkey'
  ) THEN
    ALTER TABLE public.oportunidades
      ADD CONSTRAINT oportunidades_stage_pipeline_fkey
      FOREIGN KEY (stage_id, pipeline_id)
      REFERENCES public.pipeline_stages(id, pipeline_id)
      ON DELETE RESTRICT NOT VALID;
  END IF;
END;
$$;
ALTER TABLE public.oportunidades
  VALIDATE CONSTRAINT oportunidades_stage_pipeline_fkey;

UPDATE public.oportunidades AS o
SET estado_cierre = CASE s.outcome WHEN 'won' THEN 'ganado' ELSE 'perdido' END,
    probabilidad = CASE s.outcome WHEN 'won' THEN 100 ELSE 0 END,
    cerrado_en = COALESCE(o.cerrado_en, o.completado_en, now()),
    completado_en = COALESCE(o.completado_en, o.cerrado_en, now()),
    es_principal = false
FROM public.pipeline_stages AS s
WHERE s.id = o.stage_id AND s.outcome <> 'open'
  AND (
    o.estado_cierre IS DISTINCT FROM CASE s.outcome WHEN 'won' THEN 'ganado' ELSE 'perdido' END
    OR o.probabilidad IS DISTINCT FROM CASE s.outcome WHEN 'won' THEN 100 ELSE 0 END
    OR o.cerrado_en IS NULL OR o.completado_en IS NULL OR o.es_principal
  );

UPDATE public.oportunidades AS o
SET estado_cierre = 'abierto', probabilidad = s.probabilidad,
    cerrado_en = NULL, completado_en = NULL,
    motivo_ganado = NULL, motivo_perdido = NULL
FROM public.pipeline_stages AS s
WHERE s.id = o.stage_id AND s.outcome = 'open'
  AND o.estado_cierre IN ('ganado', 'perdido');
`;

interface StageRow {
  id: string;
  pipeline_id: string;
  nombre: string;
  key: string;
  outcome: "open" | "won" | "lost";
  orden: number;
  es_inicial: boolean;
  es_final: boolean;
  probabilidad: number;
  activo: boolean;
  created_at: Date;
}

function normalizedName(value: string): string {
  return value.trim().toLocaleLowerCase("es");
}

async function recordStageMap(
  client: PoolClient,
  input: {
    pipelineId: string;
    oldStageId: string;
    newStageId: string;
    oldName: string;
    newKey: string;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO public.pipeline_stage_migration_map(
       pipeline_id, old_stage_id, new_stage_id, old_name, new_key, reason
     ) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (old_stage_id, reason) DO UPDATE
       SET new_stage_id = EXCLUDED.new_stage_id,
           new_key = EXCLUDED.new_key,
           mapped_at = now()`,
    [
      input.pipelineId,
      input.oldStageId,
      input.newStageId,
      input.oldName,
      input.newKey,
      PIPELINE_STAGE_MIGRATION_REASON,
    ],
  );
}

async function migratePipeline(
  client: PoolClient,
  pipelineId: string,
): Promise<void> {
  const result = await client.query<StageRow>(
    `SELECT id, pipeline_id, nombre, key, outcome, orden, es_inicial,
            es_final, probabilidad, activo, created_at
     FROM public.pipeline_stages
     WHERE pipeline_id = $1
     ORDER BY created_at, id
     FOR UPDATE`,
    [pipelineId],
  );
  const stages = result.rows;
  const assigned = new Set<string>();

  for (const definition of CANONICAL_PIPELINE_STAGES) {
    const aliases = new Set(
      [...definition.aliases, definition.nombre].map(normalizedName),
    );
    const candidates = stages.filter(
      (stage) =>
        !assigned.has(stage.id) &&
        (stage.key === definition.key ||
          aliases.has(normalizedName(stage.nombre))),
    );
    candidates.sort((a, b) => {
      if ((a.key === definition.key) !== (b.key === definition.key)) {
        return a.key === definition.key ? -1 : 1;
      }
      return (
        a.created_at.getTime() - b.created_at.getTime() ||
        a.id.localeCompare(b.id)
      );
    });
    let canonical = candidates[0];
    if (!canonical) {
      const inserted = await client.query<StageRow>(
        `INSERT INTO public.pipeline_stages(
           pipeline_id, nombre, key, outcome, orden, es_inicial, es_final,
           probabilidad, activo
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true)
         RETURNING id, pipeline_id, nombre, key, outcome, orden, es_inicial,
                   es_final, probabilidad, activo, created_at`,
        [
          pipelineId,
          definition.nombre,
          definition.key,
          definition.outcome,
          definition.orden,
          definition.key === "nuevo",
          definition.outcome !== "open",
          definition.probabilidad,
        ],
      );
      canonical = inserted.rows[0];
      stages.push(canonical);
    }

    for (const candidate of candidates) {
      assigned.add(candidate.id);
      if (candidate.id === canonical.id) {
        await client.query(
          `UPDATE public.pipeline_stages
           SET nombre = $2, key = $3, outcome = $4::varchar,
               es_inicial = $5, es_final = $6,
               probabilidad = CASE WHEN $4::varchar = 'open' THEN probabilidad ELSE $7 END,
               activo = true, updated_at = now()
           WHERE id = $1`,
          [
            candidate.id,
            definition.nombre,
            definition.key,
            definition.outcome,
            definition.key === "nuevo",
            definition.outcome !== "open",
            definition.probabilidad,
          ],
        );
      } else {
        await client.query(
          "UPDATE public.oportunidades SET stage_id = $2 WHERE stage_id = $1 AND pipeline_id = $3",
          [candidate.id, canonical.id, pipelineId],
        );
        await client.query(
          `UPDATE public.pipeline_stages
           SET key = $2, outcome = $3, es_inicial = false,
               es_final = $4, activo = false, updated_at = now()
           WHERE id = $1`,
          [
            candidate.id,
            `legacy_${definition.key}_${candidate.id.replaceAll("-", "").slice(0, 12)}`,
            definition.outcome,
            definition.outcome !== "open",
          ],
        );
      }
      await recordStageMap(client, {
        pipelineId,
        oldStageId: candidate.id,
        newStageId: canonical.id,
        oldName: candidate.nombre,
        newKey: definition.key,
      });
    }
    if (!candidates.length) {
      // Las etapas recién insertadas también quedan fuera del backfill custom.
      assigned.add(canonical.id);
      await recordStageMap(client, {
        pipelineId,
        oldStageId: canonical.id,
        newStageId: canonical.id,
        oldName: canonical.nombre,
        newKey: definition.key,
      });
    }
  }

  const postventa = stages.find(
    (stage) =>
      !assigned.has(stage.id) &&
      (stage.key === "postventa" ||
        normalizedName(stage.nombre) === "postventa"),
  );
  if (postventa) {
    assigned.add(postventa.id);
    await client.query(
      `UPDATE public.pipeline_stages
       SET nombre = 'Postventa', key = 'postventa', outcome = 'open',
           es_inicial = false, es_final = false, activo = true, updated_at = now()
       WHERE id = $1`,
      [postventa.id],
    );
    await recordStageMap(client, {
      pipelineId,
      oldStageId: postventa.id,
      newStageId: postventa.id,
      oldName: postventa.nombre,
      newKey: "postventa",
    });
  }

  const usedKeys = new Set<string>(
    CANONICAL_PIPELINE_STAGES.map((stage) => stage.key),
  );
  if (postventa) usedKeys.add("postventa");
  for (const stage of stages.filter((row) => !assigned.has(row.id))) {
    let key = stage.key;
    if (!/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(key) || usedKeys.has(key)) {
      key = `etapa_${stage.id.replaceAll("-", "").slice(0, 24)}`;
    }
    usedKeys.add(key);
    await client.query(
      `UPDATE public.pipeline_stages
       SET key = $2, outcome = 'open', es_inicial = false, es_final = false,
           updated_at = now()
       WHERE id = $1`,
      [stage.id, key],
    );
    await recordStageMap(client, {
      pipelineId,
      oldStageId: stage.id,
      newStageId: stage.id,
      oldName: stage.nombre,
      newKey: key,
    });
  }

  await client.query(
    "UPDATE public.pipeline_stages SET orden = orden + 1000000 WHERE pipeline_id = $1",
    [pipelineId],
  );
  await client.query(
    `WITH ranked AS (
       SELECT id,
              CASE key
                WHEN 'nuevo' THEN 1 WHEN 'todo' THEN 2 WHEN 'contactado' THEN 3
                WHEN 'presentacion' THEN 4 WHEN 'levantamiento_preventa' THEN 5
                WHEN 'cotizacion' THEN 6 WHEN 'evaluacion' THEN 7
                WHEN 'cierre' THEN 8 WHEN 'caido' THEN 9 WHEN 'postventa' THEN 10
                ELSE 1000000 + orden
              END AS target_order
       FROM public.pipeline_stages WHERE pipeline_id = $1
     ), ordered AS (
       SELECT id, row_number() OVER (ORDER BY target_order, id) AS new_order
       FROM ranked
     )
     UPDATE public.pipeline_stages AS s
     SET orden = ordered.new_order
     FROM ordered WHERE s.id = ordered.id`,
    [pipelineId],
  );
}

export async function migratePipelineStagesBatch(
  client: PoolClient,
  batchSize: number,
): Promise<number> {
  const pending = await client.query<{ id: string }>(
    `SELECT p.id FROM public.pipelines AS p
     WHERE NOT EXISTS (
       SELECT 1 FROM public.pipeline_stage_migration_map AS m
       WHERE m.pipeline_id = p.id AND m.reason = $1
     )
     ORDER BY p.created_at, p.id
     LIMIT $2
     FOR UPDATE`,
    [PIPELINE_STAGE_MIGRATION_REASON, batchSize],
  );
  for (const pipeline of pending.rows) {
    await migratePipeline(client, pipeline.id);
  }
  return pending.rowCount ?? 0;
}

export async function contractPipelineStages(
  client: PoolClient,
): Promise<void> {
  await client.query(PIPELINE_STAGES_CONTRACT_SQL);
}
