import { describe, expect, it } from "vitest";
import {
  COMMERCIAL_CATALOGS,
  findInvalidCompanyCatalogValue,
  normalizeCompanyCatalogValues,
} from "./services/commercialCatalogs.js";
import { COMMERCIAL_CATALOGS as WEB_CATALOGS } from "../../web/src/utils/commercialCatalogs.js";

describe("catálogos comerciales de Empresa", () => {
  it("mantiene exactamente las mismas opciones en API y web", () => {
    expect(COMMERCIAL_CATALOGS).toEqual(WEB_CATALOGS);
    expect(COMMERCIAL_CATALOGS.vertical).toEqual(["Financiera", "OT", "PyMe"]);
    expect(COMMERCIAL_CATALOGS.giro).toEqual([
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
    ]);
    expect(COMMERCIAL_CATALOGS.origen).toEqual([
      "Ventas Directo",
      "Marketing",
      "Marca Aliada",
      "Mayorista",
      "Partner",
      "Cliente",
      "Referidor",
    ]);
  });

  it("acepta catálogo, vacíos y legacy sin cambios; rechaza valores nuevos inválidos", () => {
    expect(
      findInvalidCompanyCatalogValue({
        vertical: "Financiera",
        giro: "SOCAP",
        origen: "Referidor",
      }),
    ).toBeNull();
    expect(
      findInvalidCompanyCatalogValue({
        vertical: null,
        giro: "",
        origen: "  ",
      }),
    ).toBeNull();
    expect(
      findInvalidCompanyCatalogValue(
        { vertical: "Legacy", giro: "Giro histórico" },
        { vertical: "Legacy", giro: "Giro histórico" },
      ),
    ).toBeNull();
    expect(findInvalidCompanyCatalogValue({ vertical: "Otra" })).toEqual({
      field: "vertical",
      value: "Otra",
    });
    // Valores personalizados del tenant (giro editable)
    expect(
      findInvalidCompanyCatalogValue({ giro: "Aeroespacial" }, undefined, {
        giro: ["Aeroespacial"],
      }),
    ).toBeNull();
    expect(findInvalidCompanyCatalogValue({ giro: "Automotriz" })).toBeNull();
    // Los extras de giro no validan otros campos
    expect(
      findInvalidCompanyCatalogValue({ vertical: "Aeroespacial" }, undefined, {
        giro: ["Aeroespacial"],
      }),
    ).toEqual({ field: "vertical", value: "Aeroespacial" });
    // Un giro base oculto por el tenant se rechaza
    expect(
      findInvalidCompanyCatalogValue(
        { giro: "Político" },
        undefined,
        {},
        {
          giro: ["Político"],
        },
      ),
    ).toEqual({ field: "giro", value: "Político" });
    for (const value of [["OT"], { value: "OT" }, 7, true]) {
      expect(findInvalidCompanyCatalogValue({ vertical: value })).toMatchObject(
        { field: "vertical" },
      );
    }
    expect(
      findInvalidCompanyCatalogValue(
        { giro: "Giro histórico editado" },
        { giro: "Giro histórico" },
      ),
    ).toEqual({ field: "giro", value: "Giro histórico editado" });
  });

  it("normaliza espacios antes de persistir", () => {
    const input: Record<string, unknown> = {
      vertical: "  OT  ",
      giro: "  Salud ",
      origen: " Partner ",
    };
    normalizeCompanyCatalogValues(input);
    expect(input).toEqual({ vertical: "OT", giro: "Salud", origen: "Partner" });
  });
});
