// Migración 009 — separación de documentos de empresa:
// "cotizacion" (cotizaciones) y "expediente" (expediente general).
export const ARCHIVOS_DOCUMENT_KIND = `
ALTER TABLE public.archivos ADD COLUMN IF NOT EXISTS document_kind character varying(30);

CREATE INDEX IF NOT EXISTS archivos_document_kind_idx
  ON public.archivos USING btree (document_kind);
`;
