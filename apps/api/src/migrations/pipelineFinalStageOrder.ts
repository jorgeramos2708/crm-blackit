// Migración 011 — orden final de las etapas finales del pipeline:
// Cierre (won) → Cliente (won, post-venta) → Caído (lost, descarte final).
// Dos fases para no violar el índice único (pipeline_id, orden).
export const PIPELINE_FINAL_STAGE_ORDER_SQL = `
DO $$
DECLARE
  p_id uuid;
BEGIN
  FOR p_id IN SELECT id FROM public.pipelines LOOP
    UPDATE public.pipeline_stages
      SET orden = orden + 100
      WHERE pipeline_id = p_id AND key IN ('cliente', 'caido');

    UPDATE public.pipeline_stages
      SET orden = CASE key
        WHEN 'cliente' THEN 10
        WHEN 'caido'   THEN 11
        ELSE orden
      END
      WHERE pipeline_id = p_id AND key IN ('cliente', 'caido');
  END LOOP;
END;
$$;
`;
