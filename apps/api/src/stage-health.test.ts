import { describe, expect, it } from "vitest";
import {
  isOpportunityStalled,
  stageInactivityThreshold,
} from "./services/stageHealth.js";

const now = new Date("2026-11-27T00:00:00Z");
const daysAgo = (days: number) =>
  new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

describe("T010 salud de etapas sin depender del nombre", () => {
  it("conserva los umbrales mediante key y exime won/lost aunque se renombren", () => {
    expect(stageInactivityThreshold({ key: "nuevo", outcome: "open" })).toBe(3);
    expect(
      stageInactivityThreshold({
        key: "levantamiento_preventa",
        outcome: "open",
      }),
    ).toBe(3);
    expect(
      stageInactivityThreshold({ key: "presentacion", outcome: "open" }),
    ).toBe(7);
    expect(
      stageInactivityThreshold({ key: "cotizacion", outcome: "open" }),
    ).toBe(7);
    expect(
      stageInactivityThreshold({ key: "evaluacion", outcome: "open" }),
    ).toBe(15);
    expect(
      stageInactivityThreshold({ key: "postventa", outcome: "open" }),
    ).toBe(15);
    expect(stageInactivityThreshold({ key: "todo", outcome: "open" })).toBe(7);
    expect(
      stageInactivityThreshold({ key: "contactado", outcome: "open" }),
    ).toBe(7);
    expect(stageInactivityThreshold({ key: "custom", outcome: "open" })).toBe(
      7,
    );
    expect(
      stageInactivityThreshold({ key: "cierre", outcome: "won" }),
    ).toBeNull();
    expect(
      stageInactivityThreshold({ key: "caido", outcome: "lost" }),
    ).toBeNull();
    expect(
      stageInactivityThreshold({
        key: "cierre",
        outcome: "won",
        nombre: "Cualquier nombre",
      }),
    ).toBeNull();
  });

  it("ignora cerradas, completadas e inactivas y aplica el umbral exacto", () => {
    const stage = { key: "nuevo", outcome: "open" as const, activo: true };
    expect(
      isOpportunityStalled(
        stage,
        {
          estadoCierre: "abierto",
          completadoEn: null,
          updatedAt: daysAgo(2),
        },
        now,
      ),
    ).toBe(false);
    expect(
      isOpportunityStalled(
        stage,
        {
          estadoCierre: "abierto",
          completadoEn: null,
          updatedAt: daysAgo(3),
        },
        now,
      ),
    ).toBe(true);
    expect(
      isOpportunityStalled(
        stage,
        {
          estadoCierre: "ganado",
          completadoEn: null,
          updatedAt: daysAgo(30),
        },
        now,
      ),
    ).toBe(false);
    expect(
      isOpportunityStalled(
        stage,
        {
          estadoCierre: "abierto",
          completadoEn: daysAgo(1),
          updatedAt: daysAgo(30),
        },
        now,
      ),
    ).toBe(false);
    expect(
      isOpportunityStalled(
        { ...stage, activo: false },
        {
          estadoCierre: "abierto",
          completadoEn: null,
          updatedAt: daysAgo(30),
        },
        now,
      ),
    ).toBe(false);
  });
});
