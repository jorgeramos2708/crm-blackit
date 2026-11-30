import { describe, it, expect, beforeAll, afterAll } from "vitest";

// Regresión de seguridad (auditoría power-pack CR-C-11/12/13 + guards).
// Integración HTTP: requiere una API accesible; se ejecuta con npm run test:http.
// Usa fixtures etiquetadas sec-e2e-* y limpia todo al final.
const BASE = process.env.API_TEST_URL || "http://localhost:8081";
const TAG = `sec${Date.now().toString(36)}`;

async function api(
  method: string,
  path: string,
  body?: unknown,
  cookie?: string,
): Promise<{ status: number; data: any; cookie: string | null }> {
  const r = await fetch(BASE + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const m = (r.headers.get("set-cookie") || "").match(/token=([^;]+)/);
  let data: any = null;
  try {
    data = await r.json();
  } catch {
    /* vacío */
  }
  return { status: r.status, data, cookie: m ? `token=${m[1]}` : null };
}

let AC: string | null = null;
let salesEmailPermission: { canRead: boolean; canWrite: boolean } | null = null;
let salesEmailPermissionCaptured = false;
const garbage: Array<{ method: string; path: string }> = [];
const track = (method: string, path: string) => garbage.push({ method, path });

describe("security-regression", () => {
  beforeAll(async () => {
    let health: Response;
    try {
      health = await fetch(`${BASE}/health`);
    } catch (cause) {
      throw new Error(
        `API HTTP no disponible en ${BASE}; inicia la API antes de ejecutar npm run test:http.`,
        { cause },
      );
    }
    expect(
      health.ok,
      `API HTTP no disponible en ${BASE}: /health respondió ${health.status}.`,
    ).toBe(true);
    const email = process.env.CRM_TEST_ADMIN_EMAIL;
    const password = process.env.CRM_TEST_ADMIN_PASSWORD;
    expect(
      email && password,
      "HTTP requiere CRM_TEST_ADMIN_EMAIL/PASSWORD de una cuenta temporal dedicada",
    ).toBeTruthy();
    const admin = await api("POST", "/api/auth/login", { email, password });
    expect(
      admin.cookie,
      `Login de administrador falló en ${BASE} (HTTP ${admin.status}); comprueba el seed de pruebas.`,
    ).toBeTruthy();
    AC = admin.cookie;
  }, 60000);

  afterAll(async () => {
    if (!AC) return;
    for (const g of garbage.reverse()) {
      try {
        await api(g.method, g.path, undefined, AC);
      } catch {
        /* best-effort */
      }
    }
    if (salesEmailPermissionCaptured) {
      if (salesEmailPermission) {
        await api(
          "PUT",
          "/api/ajustes/field-permissions",
          {
            role: "ventas",
            entity: "contactos",
            field: "email",
            canRead: salesEmailPermission.canRead,
            canWrite: salesEmailPermission.canWrite,
          },
          AC,
        );
      } else {
        await api(
          "DELETE",
          "/api/ajustes/field-permissions?role=ventas&entity=contactos&field=email",
          undefined,
          AC,
        );
      }
    }
  }, 120000);

  it("rechaza mutaciones con Origin cross-site", async () => {
    const response = await fetch(
      `${BASE}/api/email-campaigns/00000000-0000-0000-0000-000000000000/send`,
      {
        method: "POST",
        headers: {
          Cookie: AC!,
          Origin: "https://attacker.invalid",
          "Sec-Fetch-Site": "cross-site",
        },
      },
    );
    expect(response.status).toBe(403);
    const body = (await response.json()) as any;
    expect(body?.code).toBe("CSRF_ORIGIN_REJECTED");
  });

  it("matriz de campos es solo-admin (CR-C-12)", async () => {
    const c = await api(
      "POST",
      "/api/users",
      { email: `u-${TAG}@test.com`, password: "Test1234!", name: "U" },
      AC!,
    );
    expect(c.status).toBe(201);
    track("DELETE", `/api/users/${c.data.id}`);
    const u = await api("POST", "/api/auth/login", {
      email: `u-${TAG}@test.com`,
      password: "Test1234!",
    });
    const mx = await api(
      "PUT",
      "/api/ajustes/field-permissions",
      {
        role: "ventas",
        entity: "users",
        field: "role",
        canRead: true,
        canWrite: true,
      },
      u.cookie!,
    );
    expect(mx.status).toBe(403);
  }, 60000);

  it("write denegado 403 + read stripped + baseline permite (CR-C-12)", async () => {
    const baseline = await api(
      "GET",
      "/api/ajustes/field-permissions?role=ventas&entity=contactos",
      undefined,
      AC!,
    );
    expect(baseline.status).toBe(200);
    salesEmailPermission = baseline.data?.fieldPermissions?.email || null;
    salesEmailPermissionCaptured = true;
    const c = await api(
      "POST",
      "/api/users",
      { email: `w-${TAG}@test.com`, password: "Test1234!", name: "W" },
      AC!,
    );
    track("DELETE", `/api/users/${c.data.id}`);
    await api(
      "PUT",
      `/api/users/${c.data.id}/permisos`,
      { permisos: [{ modulo: "contactos", r: true, w: true }] },
      AC!,
    );
    const u = await api("POST", "/api/auth/login", {
      email: `w-${TAG}@test.com`,
      password: "Test1234!",
    });
    await api(
      "PUT",
      "/api/ajustes/field-permissions",
      {
        role: "ventas",
        entity: "contactos",
        field: "email",
        canRead: true,
        canWrite: false,
      },
      AC!,
    );
    const denied = await api(
      "POST",
      "/api/contactos",
      { nombre: `NP-${TAG}`, email: `np-${TAG}@test.com` },
      u.cookie!,
    );
    expect(denied.status).toBe(403);
    expect(denied.data?.code).toBe("FIELD_WRITE_FORBIDDEN");
    await api(
      "DELETE",
      "/api/ajustes/field-permissions?role=ventas&entity=contactos&field=email",
      undefined,
      AC!,
    );
    const company = await api(
      "POST",
      "/api/companies",
      { nombre: `CR-C-12-Company-${TAG}` },
      u.cookie!,
    );
    expect(company.status).toBe(201);
    track("DELETE", `/api/companies/${company.data?.id}`);
    const ok = await api(
      "POST",
      "/api/contactos",
      {
        nombre: `OK-${TAG}`,
        cargo: "Director",
        empresaId: company.data.id,
        email: `ok-${TAG}@test.com`,
        telefono: "5555555555",
      },
      u.cookie!,
    );
    expect([200, 201]).toContain(ok.status);
    track("DELETE", `/api/contactos/${ok.data?.id}`);
    await api(
      "PUT",
      "/api/ajustes/field-permissions",
      {
        role: "ventas",
        entity: "contactos",
        field: "email",
        canRead: false,
        canWrite: true,
      },
      AC!,
    );
    const list = await api(
      "GET",
      "/api/contactos?limit=100",
      undefined,
      u.cookie!,
    );
    const rows = list.data?.data || list.data || [];
    const mine = (Array.isArray(rows) ? rows : []).find(
      (x: any) => x?.nombre === `OK-${TAG}`,
    );
    expect(mine).toBeDefined();
    expect(mine).not.toHaveProperty("email");
    await api(
      "DELETE",
      "/api/ajustes/field-permissions?role=ventas&entity=contactos&field=email",
      undefined,
      AC!,
    );
  }, 120000);

  it("revocación por cambio de password: TOKEN_REVOKED + relogin (CR-C-11)", async () => {
    const c = await api(
      "POST",
      "/api/users",
      { email: `r-${TAG}@test.com`, password: "Test1234!", name: "R" },
      AC!,
    );
    track("DELETE", `/api/users/${c.data.id}`);
    const u1 = await api("POST", "/api/auth/login", {
      email: `r-${TAG}@test.com`,
      password: "Test1234!",
    });
    await api(
      "PUT",
      `/api/users/${c.data.id}`,
      { password: "Nuevo1234!" },
      AC!,
    );
    const stale = await api("GET", "/api/auth/me", undefined, u1.cookie!);
    expect(stale.status).toBe(401);
    expect(stale.data?.code).toBe("TOKEN_REVOKED");
    const u2 = await api("POST", "/api/auth/login", {
      email: `r-${TAG}@test.com`,
      password: "Nuevo1234!",
    });
    expect(u2.status).toBe(200);
  }, 120000);

  it("bulk honesto + booking concurrente único (CR-C-13)", async () => {
    const del = await api(
      "POST",
      "/api/contactos/bulk",
      { ids: ["00000000-0000-0000-0000-000000000000"], action: "delete" },
      AC!,
    );
    expect(del.status).toBe(200);
    expect(del.data?.succeeded).toEqual([]);
    expect(del.data?.failed?.length).toBeGreaterThan(0);
    // meeting: tipo + slots + 3 reservas concurrentes => exactamente 1 gana
    const t = await api(
      "POST",
      "/api/reuniones/tipos",
      { slug: `t-${TAG}`, nombre: "T", duracionMin: 30 },
      AC!,
    );
    expect(t.status).toBe(201);
    track("DELETE", `/api/reuniones/tipos/${t.data?.id}`);
    const day = new Date(Date.now() + 86400000);
    const ini = new Date(day.setHours(10, 0, 0, 0)).toISOString();
    const fin = new Date(day.setHours(11, 0, 0, 0)).toISOString();
    await api(
      "POST",
      `/api/reuniones/tipos/${t.data?.id}/generar-slots`,
      { inicio: ini, fin },
      AC!,
    );
    const slots = await api(
      "GET",
      `/api/reuniones/publico/t-${TAG}/slots?from=${ini}&to=${fin}`,
    );
    const list = slots.data?.data || slots.data || [];
    expect(Array.isArray(list) && list.length).toBeGreaterThan(0);
    const sid = list[0].id;
    const results = await Promise.all(
      [1, 2, 3].map((n) =>
        api("POST", `/api/reuniones/publico/t-${TAG}/reservar`, {
          slotId: sid,
          invitadoNombre: `G${n}`,
          invitadoEmail: `g${n}.${TAG}@test.com`,
        }),
      ),
    );
    expect(results.filter((r) => r.status === 200).length).toBe(1);
  }, 180000);

  it("no degradar/eliminar al último admin (LOW guard)", async () => {
    const me = await api("GET", "/api/auth/me", undefined, AC!);
    const admins = await api("GET", "/api/users", undefined, AC!);
    const activeAdmins = (Array.isArray(admins.data) ? admins.data : []).filter(
      (u: any) => u.role === "admin" && u.activo,
    );
    const del = await api("DELETE", `/api/users/${me.data.id}`, undefined, AC!);
    expect([400, 404]).toContain(del.status);
    if (activeAdmins.length === 1 && activeAdmins[0].id === me.data?.id) {
      const demote = await api(
        "PUT",
        `/api/users/${me.data.id}`,
        { role: "ventas" },
        AC!,
      );
      expect(demote.status).toBe(400);
    }
  }, 60000);

  it("ownership en singles: ajeno denegado, propio permitido", async () => {
    const c = await api(
      "POST",
      "/api/users",
      { email: `o-${TAG}@test.com`, password: "Test1234!", name: "O" },
      AC!,
    );
    track("DELETE", `/api/users/${c.data.id}`);
    await api(
      "PUT",
      `/api/users/${c.data.id}/permisos`,
      {
        permisos: [
          { modulo: "oportunidades", r: true, w: true },
          { modulo: "tareas", r: true, w: true },
        ],
      },
      AC!,
    );
    const u = await api("POST", "/api/auth/login", {
      email: `o-${TAG}@test.com`,
      password: "Test1234!",
    });
    const UC = u.cookie!;
    // Oportunidad del admin: PUT y DELETE denegados al no-dueño.
    const pipes = await api("GET", "/api/pipelines", undefined, AC!);
    const pipeId =
      (Array.isArray(pipes.data) ? pipes.data : [])[0]?.id ||
      (await api("POST", "/api/pipelines", { nombre: `Pipe ${TAG}` }, AC!)).data
        ?.id;
    const stages = await api("GET", "/api/pipeline-stages", undefined, AC!);
    const stageId = (Array.isArray(stages.data) ? stages.data : []).find(
      (s: any) => s.pipelineId === pipeId,
    )?.id;
    const salesCompany = await api(
      "POST",
      "/api/companies",
      { nombre: `Ownership sales ${TAG}` },
      UC,
    );
    expect(salesCompany.status).toBe(201);
    track("DELETE", `/api/companies/${salesCompany.data?.id}`);
    const empresaId = salesCompany.data.id;
    const mine = await api(
      "POST",
      "/api/oportunidades",
      {
        nombre: `Mia ${TAG}`,
        pipelineId: pipeId,
        stageId,
        empresaId,
        esPrincipal: false,
      },
      UC,
    );
    expect([200, 201]).toContain(mine.status);
    track("DELETE", `/api/oportunidades/${mine.data?.id}`);
    const adminCompany = await api(
      "POST",
      "/api/companies",
      { nombre: `Ownership admin ${TAG}` },
      AC!,
    );
    expect(adminCompany.status).toBe(201);
    track("DELETE", `/api/companies/${adminCompany.data?.id}`);
    const adminOpp = await api(
      "POST",
      "/api/oportunidades",
      {
        nombre: `Admin ${TAG}`,
        pipelineId: pipeId,
        stageId,
        empresaId: adminCompany.data.id,
        esPrincipal: false,
      },
      AC!,
    );
    expect(adminOpp.status, JSON.stringify(adminOpp.data)).toBe(201);
    track("DELETE", `/api/oportunidades/${adminOpp.data?.id}`);
    const putAlien = await api(
      "PUT",
      `/api/oportunidades/${adminOpp.data?.id}`,
      { nombre: "Robada" },
      UC,
    );
    expect([403, 404]).toContain(putAlien.status);
    const delAlien = await api(
      "DELETE",
      `/api/oportunidades/${adminOpp.data?.id}`,
      undefined,
      UC,
    );
    expect([403, 404]).toContain(delAlien.status);
    // Propia: PUT permitido.
    const putMine = await api(
      "PUT",
      `/api/oportunidades/${mine.data?.id}`,
      { nombre: `Mia ${TAG} edit` },
      UC,
    );
    expect(putMine.status).toBe(200);
    // Tarea del admin: PUT denegado al no-dueño.
    const t = await api(
      "POST",
      "/api/tareas",
      { titulo: `Tarea admin ${TAG}` },
      AC!,
    );
    track("DELETE", `/api/tareas/${t.data?.id}`);
    const putTask = await api(
      "PUT",
      `/api/tareas/${t.data?.id}`,
      { titulo: "Robada" },
      UC,
    );
    expect([403, 404]).toContain(putTask.status);
  }, 180000);
});
