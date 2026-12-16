import type { Pool, PoolClient } from "pg";
import { pool } from "../db/index.js";

const STAGE_COLUMNS = `
  id, pipeline_id AS "pipelineId", nombre, key, outcome, activo, color, orden,
  es_inicial AS "esInicial", es_final AS "esFinal", probabilidad,
  created_at AS "createdAt", updated_at AS "updatedAt"
`;

export interface PipelineStageRecord {
  id: string;
  pipelineId: string;
  nombre: string;
  key: string;
  outcome: "open" | "won" | "lost";
  activo: boolean;
  color: string | null;
  orden: number;
  esInicial: boolean;
  esFinal: boolean;
  probabilidad: number;
  createdAt: Date;
  updatedAt: Date;
  usageCount?: number;
}

export class PipelineStageError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "PipelineStageError";
  }
}

function fail(status: number, code: string, message: string): never {
  throw new PipelineStageError(status, code, message);
}

function pgCode(error: any): string | undefined {
  return error?.code || error?.cause?.code;
}

function pgConstraint(error: any): string {
  return String(
    error?.constraint_name ||
      error?.constraint ||
      error?.cause?.constraint_name ||
      error?.cause?.constraint ||
      "",
  );
}

function translatePgError(error: any): never {
  const code = pgCode(error);
  const constraint = pgConstraint(error);
  if (code === "23505" && constraint.includes("pipeline_key")) {
    fail(409, "STAGE_KEY_CONFLICT", "La key ya existe en este pipeline");
  }
  if (code === "23505" && constraint.includes("pipeline_orden")) {
    fail(409, "STAGE_ORDER_CONFLICT", "El orden ya existe en este pipeline");
  }
  if (code === "23505" && constraint.includes("one_initial")) {
    fail(409, "INITIAL_CONFLICT", "El pipeline ya tiene una etapa inicial");
  }
  if (code === "23503" && constraint.includes("stage_pipeline")) {
    fail(400, "STAGE_PIPELINE_CONFLICT", "La etapa no pertenece al pipeline");
  }
  throw error;
}

async function transaction<T>(
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    translatePgError(error);
  } finally {
    client.release();
  }
}

async function stageById(
  client: PoolClient,
  id: string,
  forUpdate = false,
): Promise<PipelineStageRecord | null> {
  const result = await client.query<PipelineStageRecord>(
    `SELECT ${STAGE_COLUMNS} FROM public.pipeline_stages
     WHERE id = $1 LIMIT 1 ${forUpdate ? "FOR UPDATE" : ""}`,
    [id],
  );
  return result.rows[0] ?? null;
}

async function requireStage(
  client: PoolClient,
  id: string,
  forUpdate = false,
): Promise<PipelineStageRecord> {
  const stage = await stageById(client, id, forUpdate);
  if (!stage) fail(404, "NOT_FOUND", "Etapa no encontrada");
  return stage;
}

async function lockPipeline(
  client: PoolClient,
  pipelineId: string,
): Promise<void> {
  const result = await client.query(
    "SELECT id FROM public.pipelines WHERE id = $1 FOR UPDATE",
    [pipelineId],
  );
  if (!result.rowCount) fail(404, "NOT_FOUND", "Pipeline no encontrado");
}

function normalizeKey(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLocaleLowerCase("es")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_");
}

function validateKey(value: unknown): string {
  const key = normalizeKey(value);
  if (!/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(key) || key.length > 80) {
    fail(
      400,
      "INVALID_STAGE_KEY",
      "La key debe ser snake_case y empezar por letra",
    );
  }
  return key;
}

function validateOutcome(value: unknown): "open" | "won" | "lost" {
  const outcome = String(value ?? "open");
  if (!["open", "won", "lost"].includes(outcome)) {
    fail(400, "INVALID_OUTCOME", "outcome debe ser open, won o lost");
  }
  return outcome as "open" | "won" | "lost";
}

function validateName(value: unknown): string {
  const nombre = String(value ?? "").trim();
  if (!nombre || nombre.length > 50) {
    fail(400, "INVALID_STAGE_NAME", "El nombre es obligatorio (máximo 50)");
  }
  return nombre;
}

function validateProbability(value: unknown): number {
  const probability = value === undefined ? 50 : Number(value);
  if (!Number.isInteger(probability) || probability < 0 || probability > 100) {
    fail(
      400,
      "INVALID_PROBABILITY",
      "probabilidad debe ser un entero entre 0 y 100",
    );
  }
  return probability;
}

function validateColor(value: unknown): string {
  const color =
    value === undefined || value === null ? "#3b82f6" : String(value);
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) {
    fail(400, "INVALID_COLOR", "color debe ser hexadecimal #RRGGBB");
  }
  return color;
}

function validateOrder(value: unknown): number {
  const orden = Number(value);
  if (!Number.isInteger(orden) || orden < 1) {
    fail(400, "INVALID_STAGE_ORDER", "orden debe ser un entero positivo");
  }
  return orden;
}

export async function listPipelineStages(input: {
  pipelineId?: string;
  includeInactive?: boolean;
}): Promise<PipelineStageRecord[]> {
  const conditions: string[] = [];
  const values: string[] = [];
  if (input.pipelineId) {
    values.push(input.pipelineId);
    conditions.push(`s.pipeline_id = $${values.length}::uuid`);
  }
  if (!input.includeInactive) conditions.push("s.activo = true");
  const result = await pool.query<PipelineStageRecord>(
    `SELECT ${STAGE_COLUMNS.replaceAll("created_at", "s.created_at").replaceAll("updated_at", "s.updated_at").replaceAll("pipeline_id", "s.pipeline_id").replaceAll("es_inicial", "s.es_inicial").replaceAll("es_final", "s.es_final")},
            (SELECT count(*)::int FROM public.oportunidades o WHERE o.stage_id = s.id) AS "usageCount"
     FROM public.pipeline_stages AS s
     ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
     ORDER BY s.pipeline_id, s.orden, s.id`,
    values,
  );
  return result.rows;
}

export async function createPipelineStage(input: {
  pipelineId: string;
  nombre: string;
  key?: string;
  outcome?: "open" | "won" | "lost";
  color?: string;
  orden?: number;
  esInicial?: boolean;
  probabilidad?: number;
  activo?: boolean;
}): Promise<PipelineStageRecord> {
  return transaction(async (client) => {
    if (!input?.pipelineId)
      fail(400, "PIPELINE_REQUIRED", "pipelineId es obligatorio");
    await lockPipeline(client, input.pipelineId);
    const count = await client.query<{ count: number; initial: number }>(
      `SELECT count(*)::int AS count,
              count(*) FILTER (WHERE es_inicial)::int AS initial
       FROM public.pipeline_stages WHERE pipeline_id = $1`,
      [input.pipelineId],
    );
    const { count: total, initial } = count.rows[0];
    const esInicial = total === 0 ? true : input.esInicial === true;
    if (total === 0 && input.esInicial === false) {
      fail(409, "INITIAL_REQUIRED", "La primera etapa debe ser inicial");
    }
    if (esInicial && initial > 0) {
      fail(409, "INITIAL_CONFLICT", "El pipeline ya tiene una etapa inicial");
    }
    const key = validateKey(input.key || input.nombre);
    const outcome = validateOutcome(input.outcome);
    if (esInicial && outcome !== "open") {
      fail(
        400,
        "INITIAL_OUTCOME_CONFLICT",
        "La etapa inicial debe tener outcome open",
      );
    }
    const activo = input.activo ?? true;
    if (esInicial && !activo) {
      fail(409, "INITIAL_REQUIRED", "La etapa inicial debe permanecer activa");
    }
    let orden = input.orden;
    if (orden === undefined) {
      const next = await client.query<{ next: number }>(
        "SELECT COALESCE(max(orden), 0) + 1 AS next FROM public.pipeline_stages WHERE pipeline_id = $1",
        [input.pipelineId],
      );
      orden = next.rows[0].next;
    }
    const result = await client.query<PipelineStageRecord>(
      `INSERT INTO public.pipeline_stages(
         pipeline_id, nombre, key, outcome, activo, color, orden,
         es_inicial, es_final, probabilidad
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING ${STAGE_COLUMNS}`,
      [
        input.pipelineId,
        validateName(input.nombre),
        key,
        outcome,
        activo,
        validateColor(input.color),
        validateOrder(orden),
        esInicial,
        outcome !== "open",
        outcome === "won"
          ? 100
          : outcome === "lost"
            ? 0
            : validateProbability(input.probabilidad),
      ],
    );
    return result.rows[0];
  });
}

interface TransitionOptions {
  userId?: string;
  targetPipelineId?: string;
  motivoGanado?: string | null;
  motivoPerdido?: string | null;
}

interface TransitionResult {
  changed: boolean;
  oldStage: PipelineStageRecord;
  newStage: PipelineStageRecord;
}

async function transitionWithClient(
  client: PoolClient,
  opportunityId: string,
  targetStageId: string,
  options: TransitionOptions = {},
): Promise<TransitionResult> {
  const opportunityResult = await client.query<{
    id: string;
    stage_id: string;
    pipeline_id: string;
    estado_cierre: string | null;
    probabilidad: number | null;
    cerrado_en: Date | null;
    completado_en: Date | null;
    motivo_ganado: string | null;
    motivo_perdido: string | null;
  }>(
    `SELECT id, stage_id, pipeline_id, estado_cierre, probabilidad,
            cerrado_en, completado_en, motivo_ganado, motivo_perdido
     FROM public.oportunidades WHERE id = $1 FOR UPDATE`,
    [opportunityId],
  );
  const opportunity = opportunityResult.rows[0];
  if (!opportunity) fail(404, "NOT_FOUND", "Oportunidad no encontrada");
  const newStage = await requireStage(client, targetStageId, true);
  if (!newStage.activo) {
    fail(400, "STAGE_INACTIVE", "No se puede mover a una etapa inactiva");
  }
  const targetPipelineId = options.targetPipelineId ?? opportunity.pipeline_id;
  if (newStage.pipelineId !== targetPipelineId) {
    fail(
      400,
      "STAGE_PIPELINE_CONFLICT",
      "La etapa no pertenece al pipeline de la oportunidad",
    );
  }
  const oldStage = await requireStage(client, opportunity.stage_id);
  const changed = oldStage.id !== newStage.id;
  const now = new Date();
  let estadoCierre: string;
  let probabilidad: number | null;
  let cerradoEn: Date | null;
  let completadoEn: Date | null;
  let motivoGanado = opportunity.motivo_ganado;
  let motivoPerdido = opportunity.motivo_perdido;

  if (newStage.outcome === "open") {
    const reopen = changed || opportunity.estado_cierre !== "abierto";
    estadoCierre = "abierto";
    probabilidad = reopen ? newStage.probabilidad : opportunity.probabilidad;
    cerradoEn = reopen ? null : opportunity.cerrado_en;
    completadoEn = reopen ? null : opportunity.completado_en;
    if (reopen) {
      motivoGanado = null;
      motivoPerdido = null;
    }
  } else {
    estadoCierre = newStage.outcome === "won" ? "ganado" : "perdido";
    probabilidad = newStage.outcome === "won" ? 100 : 0;
    const closeNow =
      changed ||
      opportunity.estado_cierre !== estadoCierre ||
      !opportunity.cerrado_en ||
      !opportunity.completado_en;
    cerradoEn = closeNow ? now : opportunity.cerrado_en;
    completadoEn = closeNow ? now : opportunity.completado_en;
    if (newStage.outcome === "won") {
      motivoGanado = options.motivoGanado ?? opportunity.motivo_ganado;
      motivoPerdido = null;
    } else {
      motivoPerdido = options.motivoPerdido ?? opportunity.motivo_perdido;
      motivoGanado = null;
    }
  }

  await client.query(
    `UPDATE public.oportunidades
     SET stage_id = $2, pipeline_id = $11, estado_cierre = $3, probabilidad = $4,
         cerrado_en = $5, completado_en = $6,
         motivo_ganado = $7, motivo_perdido = $8,
         es_principal = CASE
           WHEN $9 <> 'open' THEN false
           WHEN es_principal THEN true
           WHEN NOT EXISTS (
             SELECT 1 FROM public.oportunidades o2
             JOIN public.pipeline_stages s2 ON s2.id = o2.stage_id
             WHERE o2.empresa_id IS NOT DISTINCT FROM public.oportunidades.empresa_id
               AND o2.id <> $1
               AND o2.es_principal = true
               AND s2.outcome = 'open'
           ) THEN true
           ELSE false
         END,
         updated_at = $10
     WHERE id = $1`,
    [
      opportunityId,
      newStage.id,
      estadoCierre,
      probabilidad,
      cerradoEn,
      completadoEn,
      motivoGanado,
      motivoPerdido,
      newStage.outcome,
      now,
      newStage.pipelineId,
    ],
  );

  return { changed, oldStage, newStage };
}

export async function transitionOpportunityStage(
  database: Pool,
  opportunityId: string,
  targetStageId: string,
  options: TransitionOptions = {},
): Promise<TransitionResult> {
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    const result = await transitionWithClient(
      client,
      opportunityId,
      targetStageId,
      options,
    );
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    translatePgError(error);
  } finally {
    client.release();
  }
}

async function reassignStageOpportunities(
  client: PoolClient,
  sourceStageId: string,
  targetStageId: string,
  userId?: string,
): Promise<void> {
  if (sourceStageId === targetStageId) {
    fail(400, "INVALID_REASSIGNMENT", "La etapa destino debe ser distinta");
  }
  const target = await requireStage(client, targetStageId, true);
  const source = await requireStage(client, sourceStageId);
  if (!target.activo)
    fail(400, "STAGE_INACTIVE", "La etapa destino está inactiva");
  if (target.pipelineId !== source.pipelineId) {
    fail(
      400,
      "STAGE_PIPELINE_CONFLICT",
      "La reasignación debe permanecer en el mismo pipeline",
    );
  }
  const opportunities = await client.query<{ id: string }>(
    "SELECT id FROM public.oportunidades WHERE stage_id = $1 ORDER BY id FOR UPDATE",
    [sourceStageId],
  );
  for (const opportunity of opportunities.rows) {
    await transitionWithClient(client, opportunity.id, targetStageId, {
      userId,
    });
  }
}

export async function updatePipelineStage(
  id: string,
  input: Record<string, unknown>,
): Promise<PipelineStageRecord> {
  return transaction(async (client) => {
    const existing = await requireStage(client, id);
    await lockPipeline(client, existing.pipelineId);
    const current = await requireStage(client, id, true);
    if (input.key !== undefined && input.key !== current.key) {
      fail(400, "IMMUTABLE_KEY", "La key es estable y no puede editarse");
    }
    if (input.outcome !== undefined && input.outcome !== current.outcome) {
      fail(
        400,
        "IMMUTABLE_OUTCOME",
        "El outcome es estable y no puede editarse",
      );
    }
    if (
      input.pipelineId !== undefined &&
      input.pipelineId !== current.pipelineId
    ) {
      fail(
        400,
        "IMMUTABLE_PIPELINE",
        "No se puede cambiar la etapa de pipeline",
      );
    }
    if (
      input.esInicial !== undefined &&
      input.esInicial !== current.esInicial
    ) {
      fail(
        400,
        "INITIAL_REQUIRED",
        "Cambia la etapa inicial mediante una migración explícita",
      );
    }
    if (input.esFinal !== undefined && input.esFinal !== current.esFinal) {
      fail(400, "IMMUTABLE_OUTCOME", "esFinal se deriva de outcome");
    }
    if (input.orden !== undefined && input.orden !== current.orden) {
      fail(
        400,
        "REORDER_REQUIRED",
        "Usa el endpoint de reordenación del pipeline",
      );
    }

    if (input.activo === false && !current.activo) return current;
    if (input.activo === false) {
      if (current.esInicial) {
        fail(409, "INITIAL_REQUIRED", "La etapa inicial no puede desactivarse");
      }
      const usage = await client.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM public.oportunidades WHERE stage_id = $1",
        [id],
      );
      if (usage.rows[0].count > 0) {
        if (!input.reassignStageId) {
          fail(
            409,
            "STAGE_IN_USE",
            "La etapa está en uso; indica reassignStageId",
          );
        }
        await reassignStageOpportunities(
          client,
          id,
          String(input.reassignStageId),
          typeof input.userId === "string" ? input.userId : undefined,
        );
      }
    }

    const result = await client.query<PipelineStageRecord>(
      `UPDATE public.pipeline_stages
       SET nombre = $2, color = $3, probabilidad = $4, activo = $5, updated_at = now()
       WHERE id = $1 RETURNING ${STAGE_COLUMNS}`,
      [
        id,
        input.nombre === undefined
          ? current.nombre
          : validateName(input.nombre),
        input.color === undefined ? current.color : validateColor(input.color),
        current.outcome === "open" && input.probabilidad !== undefined
          ? validateProbability(input.probabilidad)
          : current.probabilidad,
        input.activo === undefined ? current.activo : input.activo === true,
      ],
    );
    return result.rows[0];
  });
}

export async function reorderPipelineStages(
  pipelineId: string,
  stageIds: string[],
): Promise<PipelineStageRecord[]> {
  return transaction(async (client) => {
    await lockPipeline(client, pipelineId);
    if (
      !Array.isArray(stageIds) ||
      new Set(stageIds).size !== stageIds.length
    ) {
      fail(400, "INVALID_STAGE_ORDER", "La lista contiene etapas duplicadas");
    }
    const existing = await client.query<PipelineStageRecord>(
      `SELECT ${STAGE_COLUMNS} FROM public.pipeline_stages
       WHERE pipeline_id = $1 ORDER BY orden, id FOR UPDATE`,
      [pipelineId],
    );
    const expected = new Set(existing.rows.map((stage) => stage.id));
    if (
      stageIds.length !== existing.rows.length ||
      stageIds.some((id) => !expected.has(id))
    ) {
      fail(
        400,
        "INVALID_STAGE_ORDER",
        "Debes enviar exactamente las etapas de un solo pipeline",
      );
    }
    await client.query(
      "UPDATE public.pipeline_stages SET orden = orden + 1000000 WHERE pipeline_id = $1",
      [pipelineId],
    );
    for (const [index, stageId] of stageIds.entries()) {
      await client.query(
        "UPDATE public.pipeline_stages SET orden = $2, updated_at = now() WHERE id = $1 AND pipeline_id = $3",
        [stageId, index + 1, pipelineId],
      );
    }
    const reordered = await client.query<PipelineStageRecord>(
      `SELECT ${STAGE_COLUMNS} FROM public.pipeline_stages
       WHERE pipeline_id = $1 ORDER BY orden, id`,
      [pipelineId],
    );
    return reordered.rows;
  });
}

export async function deletePipelineStage(
  id: string,
  input: { reassignStageId?: string; userId?: string },
): Promise<{ ok: true }> {
  return transaction(async (client) => {
    const existing = await requireStage(client, id);
    await lockPipeline(client, existing.pipelineId);
    const current = await requireStage(client, id, true);
    if (current.esInicial) {
      fail(409, "INITIAL_REQUIRED", "La etapa inicial no puede eliminarse");
    }
    const usage = await client.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM public.oportunidades WHERE stage_id = $1",
      [id],
    );
    if (usage.rows[0].count > 0) {
      if (!input.reassignStageId) {
        fail(
          409,
          "STAGE_IN_USE",
          "La etapa está en uso; indica reassignStageId",
        );
      }
      await reassignStageOpportunities(
        client,
        id,
        input.reassignStageId,
        input.userId,
      );
    }
    await client.query("DELETE FROM public.pipeline_stages WHERE id = $1", [
      id,
    ]);
    return { ok: true };
  });
}
