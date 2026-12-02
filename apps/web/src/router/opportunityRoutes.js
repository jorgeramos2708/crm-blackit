export function opportunityPresentation(route) {
  if (!["/pipeline", "/negocios", "/negocios/crear"].includes(route.path)) {
    return null;
  }
  const isBusinessTable =
    route.path.startsWith("/negocios") || route.query?.vista === "tabla";
  return isBusinessTable
    ? { navPath: "/negocios", title: "Negocios" }
    : { navPath: "/pipeline", title: "Pipeline" };
}

export function redirectNegociosCrear(to) {
  return {
    path: "/negocios",
    query: { ...to.query, crear: "1", vista: "tabla" },
  };
}

export function opportunityRoutes(Pipeline) {
  return [
    {
      path: "/negocios",
      component: Pipeline,
      meta: { requiresAuth: true, opportunityView: "tabla" },
    },
    {
      path: "/negocios/crear",
      redirect: redirectNegociosCrear,
      meta: { requiresAuth: true },
    },
  ];
}
