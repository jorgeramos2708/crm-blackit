// Migración 012 — paleta de color por etapa del pipeline (lógica CRM,
// sin azul): etapas tempranas neutras, intermedias cálidas, ganado verde,
// perdido rojo.
export const PIPELINE_STAGE_COLORS_SQL = `
UPDATE public.pipeline_stages
SET color = CASE key
  WHEN 'nuevo'                  THEN '#6b7280'
  WHEN 'todo'                   THEN '#64748b'
  WHEN 'contactado'             THEN '#f59e0b'
  WHEN 'presentacion'           THEN '#8b5cf6'
  WHEN 'levantamiento_preventa' THEN '#14b8a6'
  WHEN 'cotizacion'             THEN '#f97316'
  WHEN 'evaluacion'             THEN '#ca8a04'
  WHEN 'seguimiento'            THEN '#ec4899'
  WHEN 'cierre'                 THEN '#22c55e'
  WHEN 'cliente'                THEN '#c4ff02'
  WHEN 'caido'                  THEN '#dc2626'
  ELSE color
END
WHERE key IN (
  'nuevo', 'todo', 'contactado', 'presentacion', 'levantamiento_preventa',
  'cotizacion', 'evaluacion', 'seguimiento', 'cierre', 'cliente', 'caido'
);
`;
