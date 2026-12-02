export const ATTENDANCE_SQL = `
CREATE TABLE IF NOT EXISTS public.attendance_profiles (
  user_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  display_name character varying(150) NOT NULL,
  normalized_name character varying(150) NOT NULL,
  activo boolean NOT NULL DEFAULT true,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT attendance_profiles_pkey PRIMARY KEY (user_id),
  CONSTRAINT attendance_profiles_tenant_name_key UNIQUE (tenant_id, normalized_name),
  CONSTRAINT attendance_profiles_user_fkey FOREIGN KEY (user_id)
    REFERENCES public.users(id) ON DELETE CASCADE,
  CONSTRAINT attendance_profiles_tenant_fkey FOREIGN KEY (tenant_id)
    REFERENCES public.tenants(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.attendance_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  nombre character varying(100) NOT NULL,
  token_hash character varying(64) NOT NULL,
  activo boolean NOT NULL DEFAULT true,
  last_used_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT attendance_devices_token_hash_key UNIQUE (token_hash),
  CONSTRAINT attendance_devices_tenant_fkey FOREIGN KEY (tenant_id)
    REFERENCES public.tenants(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.attendance_days (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  user_id uuid,
  work_date date NOT NULL,
  employee_name_snapshot character varying(150) NOT NULL,
  entry_at timestamp with time zone NOT NULL,
  entry_device_id uuid,
  entry_request_id uuid NOT NULL,
  exit_at timestamp with time zone,
  exit_device_id uuid,
  exit_request_id uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT attendance_days_tenant_user_date_key UNIQUE (tenant_id, user_id, work_date),
  CONSTRAINT attendance_days_entry_request_key UNIQUE (entry_request_id),
  CONSTRAINT attendance_days_exit_request_key UNIQUE (exit_request_id),
  CONSTRAINT attendance_days_exit_after_entry_check CHECK (exit_at IS NULL OR exit_at >= entry_at),
  CONSTRAINT attendance_days_tenant_fkey FOREIGN KEY (tenant_id)
    REFERENCES public.tenants(id) ON DELETE CASCADE,
  CONSTRAINT attendance_days_user_fkey FOREIGN KEY (user_id)
    REFERENCES public.users(id) ON DELETE SET NULL,
  CONSTRAINT attendance_days_entry_device_fkey FOREIGN KEY (entry_device_id)
    REFERENCES public.attendance_devices(id) ON DELETE SET NULL,
  CONSTRAINT attendance_days_exit_device_fkey FOREIGN KEY (exit_device_id)
    REFERENCES public.attendance_devices(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS attendance_days_tenant_date_idx
  ON public.attendance_days(tenant_id, work_date);
CREATE INDEX IF NOT EXISTS attendance_days_open_user_idx
  ON public.attendance_days(tenant_id, user_id, entry_at DESC)
  WHERE exit_at IS NULL;
CREATE INDEX IF NOT EXISTS attendance_days_entry_device_idx
  ON public.attendance_days(entry_device_id, work_date);
CREATE INDEX IF NOT EXISTS attendance_days_exit_device_idx
  ON public.attendance_days(exit_device_id, work_date);
CREATE INDEX IF NOT EXISTS attendance_devices_tenant_idx
  ON public.attendance_devices(tenant_id, activo);
`;
