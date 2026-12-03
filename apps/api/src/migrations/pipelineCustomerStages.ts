export const PIPELINE_CUSTOMER_STAGES_SQL = `
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.pipeline_stages
    WHERE (key = 'cliente' AND outcome <> 'won')
       OR (key = 'seguimiento' AND outcome <> 'open')
  ) THEN
    RAISE EXCEPTION '007: etapas cliente/seguimiento incompatibles; corrija outcome antes de migrar';
  END IF;
END;
$$;

INSERT INTO public.pipeline_stages(
  pipeline_id, nombre, key, outcome, orden, es_inicial, es_final,
  probabilidad, activo
)
SELECT
  p.id, 'Cliente', 'cliente', 'won', COALESCE(MAX(s.orden), 0) + 1,
  false, true, 100, true
FROM public.pipelines AS p
LEFT JOIN public.pipeline_stages AS s ON s.pipeline_id = p.id
GROUP BY p.id
ON CONFLICT (pipeline_id, key) DO UPDATE
  SET nombre = EXCLUDED.nombre,
      outcome = EXCLUDED.outcome,
      es_inicial = false,
      es_final = true,
      probabilidad = 100,
      activo = true,
      updated_at = now();

INSERT INTO public.pipeline_stages(
  pipeline_id, nombre, key, outcome, orden, es_inicial, es_final,
  probabilidad, activo
)
SELECT
  p.id, 'Seguimiento', 'seguimiento', 'open', COALESCE(MAX(s.orden), 0) + 1,
  false, false, 100, true
FROM public.pipelines AS p
LEFT JOIN public.pipeline_stages AS s ON s.pipeline_id = p.id
GROUP BY p.id
ON CONFLICT (pipeline_id, key) DO UPDATE
  SET nombre = EXCLUDED.nombre,
      outcome = EXCLUDED.outcome,
      es_inicial = false,
      es_final = false,
      probabilidad = 100,
      activo = true,
      updated_at = now();
`;
