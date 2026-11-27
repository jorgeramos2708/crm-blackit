export function redirectNegocios(to) {
  return {
    path: "/pipeline",
    query: { ...to.query, vista: "tabla" },
  };
}

export function redirectNegociosCrear(to) {
  return {
    path: "/pipeline",
    query: { ...to.query, crear: "1", vista: "tabla" },
  };
}

export function opportunityRoutes() {
  return [
    {
      path: "/negocios",
      redirect: redirectNegocios,
      meta: { requiresAuth: true },
    },
    {
      path: "/negocios/crear",
      redirect: redirectNegociosCrear,
      meta: { requiresAuth: true },
    },
  ];
}
