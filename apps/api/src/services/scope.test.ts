import { describe, expect, it } from "vitest";
import { isAuthScopeV2Enabled } from "./scope.js";

describe("AUTH_SCOPE_V2", () => {
  it("permanece desactivado por defecto y solo acepta valores explícitos", () => {
    expect(isAuthScopeV2Enabled(undefined)).toBe(false);
    expect(isAuthScopeV2Enabled("false")).toBe(false);
    expect(isAuthScopeV2Enabled("0")).toBe(false);
    expect(isAuthScopeV2Enabled("yes")).toBe(false);
    expect(isAuthScopeV2Enabled("true")).toBe(true);
    expect(isAuthScopeV2Enabled("1")).toBe(true);
  });
});
