import { test, expect, type Page } from "@playwright/test";
import { loginAsAdmin } from "./helpers";

const uid = () =>
  `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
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
  const response = await page.request.post("/api/companies", {
    data: { nombre },
  });
  expect(response.status()).toBe(201);
  return response.json();
}

async function createOpportunity(
  page: Page,
  input: { tag: string; company: string; stage?: string },
) {
  const nombre = `Oportunidad E2E ${input.tag}`;
  await page.getByTitle("Nueva Oportunidad").click();
  const form = page.locator('[data-testid="opportunity-form"]');
  await expect(form).toBeVisible();
  await form.locator('[name="nombre"]').fill(nombre);
  await form.locator('[name="importe"]').fill("10000");
  await form.locator('[name="empresaId"]').selectOption({
    label: input.company,
  });
  if (input.stage) {
    await form.locator('[name="stageId"]').selectOption({
      label: input.stage,
    });
  }
  await form.getByRole("button", { name: "Guardar" }).click();
  await expect(form).not.toBeVisible();
  return nombre;
}

test.describe("Pipeline unificado", () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto("/pipeline");
    await expect(
      page.locator('[data-testid="pipeline-column"]').first(),
    ).toBeVisible({ timeout: 15000 });
  });

  test("muestra nueve etapas ordenadas con scroll horizontal", async ({
    page,
  }) => {
    const columns = page.locator('[data-testid="pipeline-column"]');
    await expect(columns).toHaveCount(9);
    await expect(page.locator(".pipeline-column-name")).toHaveText(stageNames);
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
      company: company.nombre,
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
      company: company.nombre,
    });
    const card = page.locator('[data-testid="opportunity-card"]', {
      hasText: nombre,
    });
    const target = page.locator('[data-testid="pipeline-column"]').filter({
      has: page.locator(".pipeline-column-name", { hasText: /^ToDo$/ }),
    });

    await card.dragTo(target, { sourcePosition: { x: 8, y: 8 } });
    await expect(target.locator(`text=${nombre}`)).toBeVisible();
  });

  test("ofrece teclado y refleja Cierre=won en Tabla", async ({ page }) => {
    const tag = uid();
    const company = await createCompany(page, tag);
    const nombre = await createOpportunity(page, {
      tag,
      company: company.nombre,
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
      company: company.nombre,
      stage: "Cierre",
    });
    const card = page.locator('[data-testid="opportunity-card"]', {
      hasText: nombre,
    });
    await expect(card).toHaveAttribute("draggable", "false");
  });

  test("comparte el filtro de etapa y conserva las nueve columnas", async ({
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
    await expect(page.locator('[data-testid="pipeline-column"]')).toHaveCount(
      9,
    );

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
