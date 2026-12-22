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
};

export function commercialCatalogOptions(field, currentValue) {
  const options = COMMERCIAL_CATALOGS[field] || [];
  const current = String(currentValue || "").trim();
  return current && !options.includes(current)
    ? [...options, current]
    : [...options];
}
