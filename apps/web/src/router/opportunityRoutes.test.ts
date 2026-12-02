import { describe, expect, it } from "vitest";
import {
  opportunityPresentation,
  opportunityRoutes,
} from "./opportunityRoutes";

const Pipeline = { template: "<div />" };

describe("presentación de Pipeline y Negocios", () => {
  it("identifica la tabla como Negocios y Kanban como Pipeline", () => {
    expect(
      opportunityPresentation({ path: "/pipeline", query: { vista: "tabla" } }),
    ).toEqual({ navPath: "/negocios", title: "Negocios" });
    expect(
      opportunityPresentation({
        path: "/pipeline",
        query: { vista: "kanban" },
      }),
    ).toEqual({ navPath: "/pipeline", title: "Pipeline" });
    expect(opportunityPresentation({ path: "/pipeline", query: {} })).toEqual({
      navPath: "/pipeline",
      title: "Pipeline",
    });
    expect(opportunityPresentation({ path: "/negocios", query: {} })).toEqual({
      navPath: "/negocios",
      title: "Negocios",
    });
    expect(
      opportunityPresentation({ path: "/negocios/crear", query: {} }),
    ).toEqual({ navPath: "/negocios", title: "Negocios" });
    expect(
      opportunityPresentation({ path: "/contactos", query: {} }),
    ).toBeNull();
  });
});

describe("rutas canónicas de oportunidades", () => {
  it("mantiene /negocios como tabla propia sin redirigir a Pipeline", () => {
    const [business] = opportunityRoutes(Pipeline);

    expect(business.path).toBe("/negocios");
    expect(business.component).toBe(Pipeline);
    expect(business.redirect).toBeUndefined();
    expect(business.meta).toEqual({
      requiresAuth: true,
      opportunityView: "tabla",
    });
  });

  it("redirige /negocios/crear a la URL propia con el modal abierto", () => {
    const [, create] = opportunityRoutes(Pipeline);
    const redirect = create.redirect as (to: {
      query: Record<string, string>;
    }) => unknown;

    expect(redirect({ query: { empresaId: "company-1" } })).toEqual({
      path: "/negocios",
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
