export declare const COMMERCIAL_CATALOGS: {
  vertical: string[];
  giro: string[];
  origen: string[];
};
export declare function commercialCatalogOptions(
  field: keyof typeof COMMERCIAL_CATALOGS,
  currentValue?: unknown,
): string[];
