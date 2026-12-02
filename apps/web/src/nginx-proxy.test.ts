import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("proxy de Origin y Host", () => {
  it("conserva el puerto del host original en todas las rutas proxy", () => {
    const config = readFileSync(
      resolve(import.meta.dirname, "../nginx.conf"),
      "utf8",
    );
    expect(config).not.toContain("proxy_set_header Host $host;");
    expect(config).toContain("proxy_set_header Host $http_host;");
  });
});
