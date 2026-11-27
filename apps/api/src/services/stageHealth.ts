export interface HealthStage {
  nombre?: string | null;
  key?: string | null;
  outcome?: "open" | "won" | "lost" | null;
  activo?: boolean | null;
}

export interface HealthOpportunity {
  estadoCierre?: string | null;
  completadoEn?: Date | string | null;
  updatedAt: Date | string;
}

/** Umbrales heredados, ahora anclados a la identidad estable y no al nombre. */
export function stageInactivityThreshold(stage: HealthStage): number | null {
  if (stage.outcome === "won" || stage.outcome === "lost") return null;
  if (stage.key === "nuevo" || stage.key === "levantamiento_preventa") return 3;
  if (stage.key === "evaluacion" || stage.key === "postventa") return 15;
  // ToDo, Contactado, Presentación, Cotización y etapas custom conservan 7 días.
  return 7;
}

export function isOpportunityStalled(
  stage: HealthStage,
  opportunity: HealthOpportunity,
  now = new Date(),
): boolean {
  if (stage.activo === false || stage.outcome !== "open") return false;
  if (opportunity.completadoEn) return false;
  if (opportunity.estadoCierre && opportunity.estadoCierre !== "abierto") {
    return false;
  }
  const threshold = stageInactivityThreshold(stage);
  if (threshold === null) return false;
  const updatedAt = new Date(opportunity.updatedAt).getTime();
  if (!Number.isFinite(updatedAt)) return false;
  const days = Math.max(
    0,
    Math.floor((now.getTime() - updatedAt) / 86_400_000),
  );
  return days >= threshold;
}
