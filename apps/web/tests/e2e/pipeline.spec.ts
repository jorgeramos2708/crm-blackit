import { test, expect, type Page } from "@playwright/test";
import { loginAsAdmin } from "./helpers";

const uid = () =>
  `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const companyIds = new Set<string>();
const opportunityIds = new Set<string>();
async function deleteWithRetry(page: Page, path: string) {
  let response = await page.request.delete(path);
  if (response.status() === 429) {
    const seconds = Number(response.headers()["x-ratelimit-reset"] || 1);
    await page.waitForTimeout(Math.min(Math.max(seconds, 1), 15) * 1000);
    response = await page.request.delete(path);
  }
  expect([200, 204, 404]).toContain(response.status());
}

const stageNames = [
  "Nuevo",
  "ToDo",
  "Contactado",
  "Presentación",
  "Levantamiento/Preventa",
  "Cotización",
  "Evaluación",
  "Cierre",
  "Caído",
];

async function createCompany(page: Page, tag: string) {
  const nombre = `Empresa E2E ${tag}`;
  let response = await page.request.post("/api/companies", {
    data: { nombre },
  });
  if (response.status() === 429) {
    const seconds = Number(response.headers()["x-ratelimit-reset"] || 1);
    await page.waitForTimeout(Math.min(Math.max(seconds, 1), 15) * 1000);
    // Un 429 ocurre antes de crear; el retry no duplica la empresa.
    response = await page.request.post("/api/companies", {
      data: { nombre },
    });
  }
  expect(response.status()).toBe(201);
  const company = await response.json();
  companyIds.add(company.id);
  return company;
}

async function createOpportunity(
  page: Page,
  input: { tag: string; companyId: string; stage?: string },
) {
  const nombre = `Oportunidad E2E ${input.tag}`;
  // La empresa se crea por API después de cargar la vista: refresca las opciones.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-testid="pipeline-board"]')).toBeVisible();
  await page.getByTitle("Nueva Oportunidad").click();
  const form = page.locator('[data-testid="opportunity-form"]');
  await expect(form).toBeVisible();
  await expect(
    form.locator('[name="pipelineId"] option', {
      hasText: "Pipeline Principal",
    }),
  ).toHaveCount(1, { timeout: 15000 });
  await form
    .locator('[name="pipelineId"]')
    .selectOption({ label: "Pipeline Principal" });
  await expect(
    form.locator('[name="stageId"] option', { hasText: "Nuevo" }),
  ).toHaveCount(1);
  await form.locator('[name="nombre"]').fill(nombre);
  await form.locator('[name="importe"]').fill("10000");
  await form.locator('[name="empresaId"]').selectOption(input.companyId);
  if (input.stage) {
    await form.locator('[name="stageId"]').selectOption({
      label: input.stage,
    });
  }
  await form.getByRole("button", { name: "Guardar" }).click();
  await expect(form).not.toBeVisible();
  const card = page
    .locator('[data-testid="opportunity-card"]', { hasText: nombre })
    .first();
  await expect(card).toBeVisible();
  const opportunityId = await card.getAttribute("data-opportunity-id");
  if (opportunityId) opportunityIds.add(opportunityId);
  return nombre;
}

test.describe("Pipeline unificado", () => {
  test.afterEach(async ({ page }) => {
    for (const id of opportunityIds) {
      await deleteWithRetry(page, `/api/oportunidades/${id}`);
    }
    for (const id of companyIds) {
      await deleteWithRetry(page, `/api/companies/${id}`);
    }
    opportunityIds.clear();
    companyIds.clear();
  });

  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto("/pipeline");
    await expect(
      page.locator('[data-testid="pipeline-column"]').first(),
    ).toBeVisible({ timeout: 15000 });
  });

  test("muestra las nueve etapas base ordenadas con scroll horizontal", async ({
    page,
  }) => {
    const columns = page.locator('[data-testid="pipeline-column"]');
    expect(await columns.count()).toBeGreaterThanOrEqual(9);
    const names = await page.locator(".pipeline-column-name").allTextContents();
    expect(names.slice(0, 9)).toEqual(stageNames);
    expect(new Set(names).size).toBe(names.length);
    const board = page.locator('[data-testid="pipeline-board"]');
    const metrics = await board.evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }));
    expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);
  });

  test("crea una oportunidad principal con empresa y la muestra en Kanban y Tabla", async ({
    page,
  }) => {
    const tag = uid();
    const company = await createCompany(page, tag);
    const nombre = await createOpportunity(page, {
      tag,
      companyId: company.id,
    });
    const card = page.locator('[data-testid="opportunity-card"]', {
      hasText: nombre,
    });
    await expect(card).toBeVisible();
    await expect(card).toContainText(company.nombre);
    await expect(card).toContainText("Propietario:");
    await expect(card).toContainText("Sin cotización");

    await page.getByTestId("view-table").click();
    const row = page.locator('[data-testid="opportunity-table"] tr', {
      hasText: nombre,
    });
    await expect(row).toContainText(company.nombre);
    await expect(row).toContainText("Sin cotización");
  });

  test("mueve por drag-drop a ToDo", async ({ page }) => {
    const tag = uid();
    const company = await createCompany(page, tag);
    const nombre = await createOpportunity(page, {
      tag,
      companyId: company.id,
    });
    const card = page.locator('[data-testid="opportunity-card"]', {
      hasText: nombre,
    });
    const target = page.locator('[data-testid="pipeline-column"]').filter({
      has: page.locator(".pipeline-column-name", { hasText: /^ToDo$/ }),
    });

    await expect(card).toHaveAttribute("draggable", "true");
    const opportunityId = await card.getAttribute("data-opportunity-id");
    const moved = page.waitForResponse(
      (response) =>
        response.request().method() === "PUT" &&
        response.url().includes(`/api/oportunidades/${opportunityId}`),
    );
    const source = await card.boundingBox();
    const destination = await target.locator('[role="region"]').boundingBox();
    if (!source || !destination)
      throw new Error("No hay coordenadas para drag-drop");
    await page.mouse.move(
      source.x + source.width / 2,
      source.y + source.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      destination.x + destination.width / 2,
      destination.y + Math.min(destination.height / 2, 120),
      { steps: 24 },
    );
    await page.mouse.up();
    expect((await moved).status()).toBe(200);
    await expect(target.locator(`text=${nombre}`)).toBeVisible();
  });

  test("ofrece teclado y refleja Cierre=won en Tabla", async ({ page }) => {
    const tag = uid();
    const company = await createCompany(page, tag);
    const nombre = await createOpportunity(page, {
      tag,
      companyId: company.id,
    });
    const card = page.locator('[data-testid="opportunity-card"]', {
      hasText: nombre,
    });
    await card.locator('select[aria-label^="Mover "]').selectOption({
      label: "Cierre",
    });

    await page.getByTestId("view-table").click();
    const row = page.locator('[data-testid="opportunity-table"] tr', {
      hasText: nombre,
    });
    await expect(row.getByTestId("opportunity-outcome")).toHaveText("Ganado");
    await expect(row).toContainText("100%");
  });

  test("no permite arrastrar una oportunidad cerrada", async ({ page }) => {
    const tag = uid();
    const company = await createCompany(page, tag);
    const nombre = await createOpportunity(page, {
      tag,
      companyId: company.id,
      stage: "Cierre",
    });
    const card = page.locator('[data-testid="opportunity-card"]', {
      hasText: nombre,
    });
    await expect(card).toHaveAttribute("draggable", "false");
  });

  test("comparte el filtro de etapa y conserva las nueve columnas base", async ({
    page,
  }) => {
    const request = page.waitForRequest(
      (candidate) =>
        candidate.method() === "GET" &&
        candidate.url().includes("/api/oportunidades") &&
        candidate.url().includes("stageId="),
    );
    await page.locator('[name="filtroStage"]').selectOption({ index: 2 });
    await request;
    const names = await page.locator(".pipeline-column-name").allTextContents();
    for (const name of stageNames) {
      expect(names.filter((candidate) => candidate === name)).toHaveLength(1);
    }

    const selected = await page.locator('[name="filtroStage"]').inputValue();
    await page.getByTestId("view-table").click();
    await expect(page.locator('[name="filtroStage"]')).toHaveValue(selected);
    await expect(page.getByTestId("opportunity-table")).toBeVisible();
  });

  test("redirige las rutas legacy a Tabla y al mismo modal", async ({
    page,
  }) => {
    await page.goto("/negocios");
    await expect(page).toHaveURL(/\/pipeline\?vista=tabla/);
    await expect(page.getByTestId("opportunity-table")).toBeVisible();

    await page.goto("/negocios/crear");
    await expect(page).toHaveURL(/\/pipeline\?/);
    expect(new URL(page.url()).searchParams.get("vista")).toBe("tabla");
    expect(new URL(page.url()).searchParams.get("crear")).toBe("1");
    await expect(page.getByTestId("opportunity-form")).toBeVisible();
  });
});
