export const COMPANY_CATALOG_VISIBILITY_SQL = `
ALTER TABLE public.company_catalog_values
  ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true;
`;
