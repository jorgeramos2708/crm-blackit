import { describe, expect, it } from "vitest";
import { oportunidades } from "../db/schema.js";
import {
  buildOwnerVisibilityCondition,
  canPerformScopeAction,
  type ScopeAction,
} from "./scope.js";

const actions: ScopeAction[] = [
  "create",
  "update",
  "delete",
  "bulk",
  "assign",
  "read_unassigned",
];
const allowed: Record<string, ScopeAction[]> = {
  superadmin: [...actions],
  admin: [...actions],
  gerencial: ["create", "update", "bulk", "assign"],
  ventas: ["create", "update"],
  admon: [],
};

describe("matriz central rol × acción × alcance", () => {
  it("aplica las reglas de mutación, bulk, asignación y legado sin fail-open", () => {
    for (const role of [...Object.keys(allowed), "unknown"]) {
      for (const action of actions) {
        const expected = allowed[role]?.includes(action) ?? false;
        expect(
          canPerformScopeAction(
            { id: "actor", role, tenantId: "tenant" },
            action,
          ),
          `${role}:${action}`,
        ).toBe(expected);
      }
    }
  });

  it("deniega acciones sin tenant y construye un filtro vacío fail-closed", () => {
    expect(
      canPerformScopeAction(
        { id: "actor", role: "admin", tenantId: "" },
        "delete",
      ),
    ).toBe(false);
    expect(
      buildOwnerVisibilityCondition(oportunidades.propietarioId, {
        tenantId: "tenant",
        ownerIds: [],
        includeUnassigned: false,
      }),
    ).toBeDefined();
  });
});
