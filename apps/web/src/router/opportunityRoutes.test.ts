import { describe, expect, it } from "vitest";
import { opportunityRoutes } from "./opportunityRoutes";

const Pipeline = { template: "<div />" };

describe("rutas legacy de oportunidades", () => {
  it("redirige /negocios a la tabla canónica conservando filtros y crear por query", () => {
    const [legacy] = opportunityRoutes(Pipeline);
    const redirect = legacy.redirect as (to: {
      query: Record<string, string>;
    }) => unknown;

    expect(
      redirect({ query: { empresaId: "company-1", crear: "1", q: "acme" } }),
    ).toEqual({
      path: "/pipeline",
      query: {
        empresaId: "company-1",
        crear: "1",
        q: "acme",
        vista: "tabla",
      },
    });
    expect(legacy.component).toBeUndefined();
    expect(legacy.meta).toEqual({ requiresAuth: true });
  });

  it("redirige /negocios/crear al mismo componente con el modal abierto", () => {
    const [, create] = opportunityRoutes(Pipeline);
    const redirect = create.redirect as (to: {
      query: Record<string, string>;
    }) => unknown;

    expect(redirect({ query: { empresaId: "company-1" } })).toEqual({
      path: "/pipeline",
      query: {
        empresaId: "company-1",
        crear: "1",
        vista: "tabla",
      },
    });
    expect(create.component).toBeUndefined();
    expect(create.meta).toEqual({ requiresAuth: true });
  });
});
