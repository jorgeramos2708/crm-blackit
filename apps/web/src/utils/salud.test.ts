import { describe, expect, it, vi } from "vitest";
import { categoriaEtapa, saludOportunidad } from "./salud";

describe("salud por key/outcome", () => {
  it("no usa el nombre para eximir won ni para cerrar una etapa open", () => {
    expect(
      categoriaEtapa({ nombre: "Nuevo", key: "cierre", outcome: "won" }).umbral,
    ).toBe(Infinity);
    expect(
      categoriaEtapa({ nombre: "Ganado", key: "evaluacion", outcome: "open" })
        .umbral,
    ).toBe(15);
    expect(
      categoriaEtapa({ nombre: "Cualquiera", key: "nuevo", outcome: "open" })
        .umbral,
    ).toBe(3);
  });

  it("ignora oportunidades cerradas o completadas aunque la etapa sea open", () => {
    const stage = { nombre: "Postventa", key: "postventa", outcome: "open" };
    const old = "2020-01-01T00:00:00Z";
    expect(
      saludOportunidad({ updatedAt: old, estadoCierre: "ganado" }, stage).nivel,
    ).toBe("ok");
    expect(
      saludOportunidad({ updatedAt: old, completadoEn: old }, stage).nivel,
    ).toBe("ok");
  });

  it("mantiene los umbrales al renombrar la etapa", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-27T00:00:00Z"));
    const opp = { updatedAt: "2026-11-24T00:00:00Z", estadoCierre: "abierto" };
    expect(
      saludOportunidad(opp, {
        nombre: "Entrada renombrada",
        key: "nuevo",
        outcome: "open",
      }).nivel,
    ).toBe("alerta");
    vi.useRealTimers();
  });
});
