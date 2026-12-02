import { describe, expect, it } from "vitest";
import { isAllowedOrigin } from "./originGuard";

const productionOnly = "http://201.151.150.151:8081";

describe("validación CSRF de Origin", () => {
  it("permite el mismo origen local aunque la lista solo incluya producción", () => {
    expect(
      isAllowedOrigin({
        origin: "http://localhost:8081",
        host: "localhost:8081",
        forwardedProto: "http",
        allowedOrigins: productionOnly,
      }),
    ).toBe(true);
  });

  it("usa el host y protocolo reenviados por el proxy", () => {
    expect(
      isAllowedOrigin({
        origin: "https://crm.midominio.mx",
        host: "crm-api:3001",
        forwardedHost: "crm.midominio.mx",
        forwardedProto: "https",
        allowedOrigins: productionOnly,
      }),
    ).toBe(true);
  });

  it("mantiene permitido un frontend explícitamente configurado", () => {
    expect(
      isAllowedOrigin({
        origin: "https://panel.midominio.mx",
        host: "api.midominio.mx",
        forwardedProto: "https",
        allowedOrigins: [productionOnly, "https://panel.midominio.mx"],
      }),
    ).toBe(true);
  });

  it.each([
    ["http://attacker.invalid", "localhost:8081", "http"],
    ["https://localhost:8081", "localhost:8081", "http"],
    ["http://localhost:8081.attacker.invalid", "localhost:8081", "http"],
    ["not-an-origin", "localhost:8081", "http"],
  ])("rechaza origen ajeno o ambiguo %s", (origin, host, forwardedProto) => {
    expect(
      isAllowedOrigin({
        origin,
        host,
        forwardedProto,
        allowedOrigins: productionOnly,
      }),
    ).toBe(false);
  });

  it("rechaza múltiples valores de Origin en vez de elegir uno", () => {
    expect(
      isAllowedOrigin({
        origin: ["http://localhost:8081", "http://attacker.invalid"],
        host: "localhost:8081",
        forwardedProto: "http",
        allowedOrigins: productionOnly,
      }),
    ).toBe(false);
  });

  it("no acepta una coincidencia parcial dentro de la lista configurada", () => {
    expect(
      isAllowedOrigin({
        origin: "http://201.151.150.151:808",
        host: "api.internal:3001",
        forwardedProto: "http",
        allowedOrigins: productionOnly,
      }),
    ).toBe(false);
  });
});
