import { describe, it, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";

// POST /api/activities: alta manual de notas desde el Dashboard.
// Integración HTTP: requiere una API accesible; se ejecuta con npm run test:http.
// Usa fixture etiquetada y la limpia al final.
const BASE = process.env.API_TEST_URL || "http://localhost:8081";
const TAG = `nota${Date.now().toString(36)}`;
const pool = new pg.Pool({
  connectionString:
    process.env.DATABASE_URL ||
    "postgres://crm:crm_dev_password@localhost:5433/crm",
});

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
let createdId: string | null = null;

describe("activities-post", () => {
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
    if (createdId) {
      await pool.query("DELETE FROM activities WHERE id = $1", [createdId]);
    }
    await pool.end();
  });

  it("401 sin sesión", async () => {
    const r = await api("POST", "/api/activities", { titulo: "x" });
    expect(r.status).toBe(401);
  });

  it("400 sin título", async () => {
    const r = await api("POST", "/api/activities", { titulo: "  " }, AC!);
    expect(r.status).toBe(400);
  });

  it("201 crea nota vinculada al autor", async () => {
    const r = await api(
      "POST",
      "/api/activities",
      { titulo: TAG, descripcion: "nota de prueba" },
      AC!,
    );
    expect(r.status).toBe(201);
    expect(r.data.tipo).toBe("nota");
    expect(r.data.entityType).toBe("nota");
    expect(r.data.titulo).toBe(TAG);
    createdId = r.data.id;
  });
});
