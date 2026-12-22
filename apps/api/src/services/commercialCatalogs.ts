export const COMMERCIAL_CATALOGS = {
  vertical: ["Financiera", "OT", "PyMe"],
  giro: [
    "SOCAP",
    "Manufactura",
    "Industrial",
    "Servicios Financieros",
    "Educación",
    "Transportación",
    "Servicios Corporativos",
    "Marketing",
    "Commerce",
    "Retail",
    "Agroindustria",
    "Logística y Aduana",
    "Sector Público",
    "Paraestatal",
    "Deportivo",
    "Político",
    "Religioso",
    "Tecnología y Desarrollo",
    "Salud",
    "Turismo",
    "Automotriz",
  ],
  origen: [
    "Ventas Directo",
    "Marketing",
    "Marca Aliada",
    "Mayorista",
    "Partner",
    "Cliente",
    "Referidor",
  ],
} as const;

export type CompanyCatalogField = keyof typeof COMMERCIAL_CATALOGS;
export const COMPANY_CATALOG_FIELDS = Object.keys(
  COMMERCIAL_CATALOGS,
) as CompanyCatalogField[];

export function findInvalidCompanyCatalogValue(
  input: Record<string, unknown>,
  current?: Record<string, unknown>,
  extraValues: Readonly<Record<string, readonly string[]>> = {},
  excludedValues: Readonly<Record<string, readonly string[]>> = {},
): { field: CompanyCatalogField; value: string } | null {
  for (const field of COMPANY_CATALOG_FIELDS) {
    if (!(field in input)) continue;
    const raw = input[field];
    if (raw === null || raw === undefined) continue;
    if (typeof raw !== "string") {
      return {
        field,
        value: JSON.stringify(raw) ?? String(raw),
      };
    }
    if (raw.trim() === "") continue;
    const value = raw.trim();
    const previous = String(current?.[field] ?? "").trim();
    if (current && value === previous) continue;
    const extras = extraValues[field] ?? [];
    const excluded = excludedValues[field] ?? [];
    const base = (COMMERCIAL_CATALOGS[field] as readonly string[]).filter(
      (item) => !excluded.includes(item),
    );
    if (!base.includes(value) && !extras.includes(value)) {
      return { field, value };
    }
  }
  return null;
}

export function normalizeCompanyCatalogValues(
  input: Record<string, unknown>,
): void {
  for (const field of COMPANY_CATALOG_FIELDS) {
    if (typeof input[field] === "string") {
      input[field] = (input[field] as string).trim();
    }
  }
}
