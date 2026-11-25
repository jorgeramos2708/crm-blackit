import { afterEach, describe, expect, it } from "vitest";
import { shouldRunLegacyWorkerLoops } from "./workerPolicy.js";

afterEach(() => {
  process.env.AUTH_SCOPE_V2 = "false";
});

describe("T005B2 loops legacy sin contexto", () => {
  it("no arranca Graph/stalled/cleanup con AUTH_SCOPE_V2", () => {
    process.env.AUTH_SCOPE_V2 = "true";
    expect(shouldRunLegacyWorkerLoops()).toBe(false);
  });

  it("conserva los loops legacy con el flag OFF", () => {
    process.env.AUTH_SCOPE_V2 = "false";
    expect(shouldRunLegacyWorkerLoops()).toBe(true);
  });
});
