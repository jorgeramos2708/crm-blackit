import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { eq, isNull } from "drizzle-orm";
import { users, tenants, pipelines, pipelineStages } from "./db/schema.js";
import bcrypt from "bcryptjs";

const pool = new pg.Pool({
  connectionString:
    process.env.DATABASE_URL ||
    "postgres://crm:crm_dev_password@postgres:5432/crm",
});

const db = drizzle(pool);

async function seed() {
  const superadminEmail = (
    process.env.SUPERADMIN_EMAIL || "admin@blackit.com.mx"
  )
    .trim()
    .toLowerCase();
  if (
    process.env.NODE_ENV === "production" &&
    !process.env.SUPERADMIN_PASSWORD
  ) {
    throw new Error(
      "SUPERADMIN_PASSWORD es obligatorio para sembrar el SuperAdmin en producción",
    );
  }
  const superadminPassword = process.env.SUPERADMIN_PASSWORD || "admin1234";

  // Tenant por defecto (idempotente): sin tenants, getDefaultTenantId
  // devuelve "" y los inserts con tenant_id UUID fallan (22P02 -> 404).
  const [tenant] = await db
    .insert(tenants)
    .values({ nombre: "Principal", subdominio: "default" })
    .onConflictDoNothing({ target: tenants.subdominio })
    .returning({ id: tenants.id });
  const tenantId =
    tenant?.id ??
    (
      await db
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.subdominio, "default"))
        .limit(1)
    )[0]?.id;
  const hash = await bcrypt.hash(superadminPassword, 12);
  await db
    .insert(users)
    .values({
      email: superadminEmail,
      passwordHash: hash,
      name: "Admin",
      role: "superadmin",
      activo: true,
      tenantId: tenantId ?? null,
    })
    .onConflictDoNothing();
  // Vincula admins huérfanos sin tocar passwords existentes.
  await db.update(users).set({ tenantId }).where(isNull(users.tenantId));
  // Pipeline comercial estándar (solo si no hay ninguno).
  const existing = await db
    .select({ id: pipelines.id })
    .from(pipelines)
    .limit(1);
  if (!existing.length) {
    const [pipe] = await db
      .insert(pipelines)
      .values({
        nombre: "Pipeline Principal",
        descripcion: "Pipeline comercial estándar",
        activo: true,
      })
      .returning({ id: pipelines.id });
    const etapas = [
      {
        nombre: "Nuevo",
        key: "nuevo",
        outcome: "open",
        color: "#3b82f6",
        orden: 1,
        esInicial: true,
        probabilidad: 10,
      },
      {
        nombre: "ToDo",
        key: "todo",
        outcome: "open",
        color: "#0ea5e9",
        orden: 2,
        probabilidad: 20,
      },
      {
        nombre: "Contactado",
        key: "contactado",
        outcome: "open",
        color: "#6366f1",
        orden: 3,
        probabilidad: 30,
      },
      {
        nombre: "Presentación",
        key: "presentacion",
        outcome: "open",
        color: "#8b5cf6",
        orden: 4,
        probabilidad: 45,
      },
      {
        nombre: "Levantamiento/Preventa",
        key: "levantamiento_preventa",
        outcome: "open",
        color: "#a855f7",
        orden: 5,
        probabilidad: 55,
      },
      {
        nombre: "Cotización",
        key: "cotizacion",
        outcome: "open",
        color: "#f59e0b",
        orden: 6,
        probabilidad: 65,
      },
      {
        nombre: "Evaluación",
        key: "evaluacion",
        outcome: "open",
        color: "#f97316",
        orden: 7,
        probabilidad: 80,
      },
      {
        nombre: "Cierre",
        key: "cierre",
        outcome: "won",
        color: "#22c55e",
        orden: 8,
        esFinal: true,
        probabilidad: 100,
      },
      {
        nombre: "Caído",
        key: "caido",
        outcome: "lost",
        color: "#991b1b",
        orden: 9,
        esFinal: true,
        probabilidad: 0,
      },
      {
        nombre: "Cliente",
        key: "cliente",
        outcome: "won",
        color: "#15803d",
        orden: 10,
        esFinal: true,
        probabilidad: 100,
      },
      {
        nombre: "Seguimiento",
        key: "seguimiento",
        outcome: "open",
        color: "#0891b2",
        orden: 11,
        probabilidad: 100,
      },
    ] as const;
    for (const e of etapas) {
      await db.insert(pipelineStages).values({
        pipelineId: pipe.id,
        ...e,
        esInicial: "esInicial" in e ? e.esInicial : false,
        esFinal: "esFinal" in e ? e.esFinal : false,
      });
    }
  }
  console.log("Admin created");
  process.exit(0);
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
