import { test, expect, type Page } from "@playwright/test";
import { loginAsAdmin } from "./helpers";

const uid = () =>
  `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const companyIds = new Set<string>();
const contactIds = new Set<string>();

async function deleteWithRetry(page: Page, path: string) {
  let response = await page.request.delete(path);
  if (response.status() === 429) {
    const seconds = Number(response.headers()["x-ratelimit-reset"] || 1);
    await page.waitForTimeout(Math.min(Math.max(seconds, 1), 15) * 1000);
    response = await page.request.delete(path);
  }
  expect([200, 204, 404]).toContain(response.status());
}

async function createCompany(page: Page, tag: string) {
  let response = await page.request.post("/api/companies", {
    data: { nombre: `Empresa Contactos E2E ${tag}` },
  });
  if (response.status() === 429) {
    const seconds = Number(response.headers()["x-ratelimit-reset"] || 1);
    await page.waitForTimeout(Math.min(Math.max(seconds, 1), 15) * 1000);
    response = await page.request.post("/api/companies", {
      data: { nombre: `Empresa Contactos E2E ${tag}` },
    });
  }
  expect(response.status()).toBe(201);
  const company = await response.json();
  companyIds.add(company.id);
  return company;
}

async function createContact(
  page: Page,
  input: { tag: string; nombre: string },
) {
  const company = await createCompany(page, input.tag);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByTitle("Nuevo Contacto").click();
  const form = page.getByTestId("contacto-form");
  await expect(form).toBeVisible();
  await form.locator('[name="nombre"]').fill(input.nombre);
  await form.locator('[name="cargo"]').fill("Gerente");
  await form.locator('[name="empresaId"]').selectOption(company.id);
  await form
    .locator('[name="email"]')
    .fill(`contacto.e2e.${input.tag}@test.com`);
  await form.locator('[name="telefono"]').fill("+52 55 1234 5678");
  const createButton = form.getByRole("button", { name: "Crear", exact: true });
  await createButton.scrollIntoViewIfNeeded();
  await createButton.click();
  await expect(form).not.toBeVisible();
  await expect(
    page.locator("tbody tr", { hasText: input.nombre }).first(),
  ).toBeVisible();
  const response = await page.request.get(
    `/api/contactos?q=${encodeURIComponent(input.nombre)}&limit=100`,
  );
  expect(response.status()).toBe(200);
  const payload = await response.json();
  const rows = payload.data || payload;
  const contact = rows.find((row: any) => row.nombre === input.nombre);
  if (contact?.id) contactIds.add(contact.id);
  return company;
}

test.describe("Contactos", () => {
  test.afterEach(async ({ page }) => {
    for (const id of contactIds) {
      await deleteWithRetry(page, `/api/contactos/${id}`);
    }
    for (const id of companyIds) {
      await deleteWithRetry(page, `/api/companies/${id}`);
    }
    contactIds.clear();
    companyIds.clear();
  });

  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto("/contactos");
    await expect(page.locator("main h1")).toContainText(["Contactos"], {
      timeout: 10000,
    });
  });

  test("should display contactos list", async ({ page }) => {
    await expect(page.locator("main h1")).toContainText(["Contactos"]);
    await expect(page.locator('input[placeholder*="Buscar"]')).toBeVisible();
    await expect(page.getByTitle("Nuevo Contacto")).toBeVisible();
  });

  test("should create new contacto", async ({ page }) => {
    const tag = uid();
    await createContact(page, { tag, nombre: `Juan Pérez E2E ${tag}` });
  });

  test("should edit contacto", async ({ page }) => {
    const tag = uid();
    const nombre = `Edit Test ${tag}`;
    await createContact(page, { tag, nombre });
    const row = page.locator("tbody tr", { hasText: nombre });
    await row.locator('button[title="Editar"]').click();
    const form = page.getByTestId("contacto-form");
    await expect(form).toBeVisible();
    await form.locator('[name="cargo"]').fill("Director General");
    await form.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(form).not.toBeVisible();
    await expect(row).toContainText("Director General");
  });

  test("should delete contacto", async ({ page }) => {
    const tag = uid();
    const nombre = `Delete Test ${tag}`;
    await createContact(page, { tag, nombre });
    const row = page.locator("tbody tr", { hasText: nombre });
    await row.locator('button[title="Eliminar"]').click();
    await page.getByRole("button", { name: "Confirmar", exact: true }).click();
    await expect(row).not.toBeVisible();
  });

  test("should search contactos", async ({ page }) => {
    const tag = uid();
    const nombre = `Searchable Juan ${tag}`;
    await createContact(page, { tag, nombre });
    await page.fill('input[placeholder*="Buscar"]', nombre);
    await expect(
      page.locator("tbody tr", { hasText: nombre }).first(),
    ).toBeVisible();
    await page.fill('input[placeholder*="Buscar"]', "");
  });

  test("should export CSV", async ({ page }) => {
    const downloadPromise = page.waitForEvent("download");
    await page.click('a[title="Exportar CSV"]');
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/contactos.*\.csv/);
  });

  test("should import CSV", async ({ page }) => {
    await expect(page.locator('input[type="file"]').first()).toBeAttached();
    // La subida real se ejerce en API; aquí se valida presencia del control
    // (input[type=file] oculto dentro del label Importar CSV).
  });
});
