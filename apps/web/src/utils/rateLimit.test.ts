import { describe, expect, it } from "vitest";
import { getRateLimitRetry } from "./rateLimit";

describe("getRateLimitRetry", () => {
  it("respeta el reset del servidor para un GET idempotente", () => {
    const delay = getRateLimitRetry({
      config: { method: "get" },
      response: { status: 429, headers: { "x-ratelimit-reset": "3" } },
    });
    expect(delay).toBeGreaterThanOrEqual(3000);
    expect(delay).toBeLessThan(3250);
  });

  it("no reintenta POST ni duplica el retry", () => {
    expect(
      getRateLimitRetry({
        config: { method: "post" },
        response: { status: 429, headers: {} },
      }),
    ).toBeNull();
    expect(
      getRateLimitRetry({
        config: { method: "get", _rateLimitRetry: true },
        response: { status: 429, headers: {} },
      }),
    ).toBeNull();
  });

  it("ignora otros errores", () => {
    expect(
      getRateLimitRetry({
        config: { method: "get" },
        response: { status: 500, headers: {} },
      }),
    ).toBeNull();
  });
});
