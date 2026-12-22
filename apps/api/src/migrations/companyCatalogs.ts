export const COMPANY_CATALOGS_SQL = `
CREATE TABLE IF NOT EXISTS public.company_catalog_values (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  field character varying(30) NOT NULL,
  value character varying(100) NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT company_catalog_values_tenant_field_value_key UNIQUE (tenant_id, field, value),
  CONSTRAINT company_catalog_values_tenant_fkey FOREIGN KEY (tenant_id)
    REFERENCES public.tenants(id) ON DELETE CASCADE
);
`;
