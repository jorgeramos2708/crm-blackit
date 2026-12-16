// Migración 010 — reorden de etapas del pipeline:
// "Seguimiento" (open) debe estar entre las etapas abiertas, antes de las
// finales (Cierre/Caído/Cliente). La 007 la insertó al final con MAX(orden)+1.
// Se hace en dos fases para no violar el índice único (pipeline_id, orden).
export const PIPELINE_STAGE_ORDER_SQL = `
DO $$
DECLARE
  p_id uuid;
BEGIN
  FOR p_id IN SELECT id FROM public.pipelines LOOP
    -- Fase 1: apartar las finales a órdenes temporales altos.
    UPDATE public.pipeline_stages
      SET orden = orden + 100
      WHERE pipeline_id = p_id AND key IN ('cierre', 'caido', 'cliente');

    -- Fase 2: reorden final.
    UPDATE public.pipeline_stages
      SET orden = CASE key
        WHEN 'seguimiento' THEN 8
        WHEN 'cierre'      THEN 9
        WHEN 'caido'       THEN 10
        WHEN 'cliente'     THEN 11
        ELSE orden
      END
      WHERE pipeline_id = p_id
        AND key IN ('seguimiento', 'cierre', 'caido', 'cliente');
  END LOOP;
END;
$$;
`;
