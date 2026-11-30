import { test, expect } from "@playwright/test";
import { submitLogin, waitForVueHydration } from "./helpers";
import { adminCredentials } from "./credentials";

test.describe("Authentication", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/login");
    await waitForVueHydration(page);
  });

  test("logo BLACKit! | CRM se anima y respeta movimiento reducido", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(page).toHaveTitle("BLACKit! - CRM");
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute(
      "href",
      "/blackit-favicon.png",
    );
    expect((await page.request.get("/blackit-favicon.png")).status()).toBe(200);
    const logo = page.locator(".login-lockup");
    await expect(logo).toBeVisible();
    await expect(logo.locator("svg")).toBeVisible();
    const rootAnimation = await logo.evaluate(
      (element) => getComputedStyle(element).animationName,
    );
    expect(rootAnimation).toBe("none");
    const letters = logo.locator(".brand-crm-letters");
    const animations = await letters.evaluate(
      (element) => getComputedStyle(element).animationName,
    );
    expect(animations).toContain("brand-crm-emerge");
    expect(await letters.getAttribute("x")).toBe("622.5");
    expect(await letters.getAttribute("y")).toBe("106.5");
    expect(await letters.getAttribute("text-anchor")).toBe("middle");
    expect(await letters.getAttribute("dominant-baseline")).toBe("central");

    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect
      .poll(() =>
        letters.evaluate((element) => getComputedStyle(element).animationName),
      )
      .toBe("none");
    await expect
      .poll(() =>
        letters.evaluate((element) => getComputedStyle(element).transform),
      )
      .toBe("none");
  });

  test("panel lateral usa logo transparente y sin animación en ambos temas", async ({
    page,
  }) => {
    const credentials = adminCredentials();
    await page.fill('input[name="email"]', credentials.email);
    await page.fill('input[name="password"]', credentials.password);
    await submitLogin(page);
    await page.waitForURL("http://localhost:8081/", {
      timeout: 30000,
      waitUntil: "commit",
    });
    const logo = page.locator("aside .brand-lockup").first();
    await expect(logo).toBeVisible();
    await expect(logo).not.toHaveClass(/brand-logo-animated/);
    await expect(logo.locator(".brand-crm-letters")).toHaveCount(0);
    await page
      .locator("aside")
      .first()
      .evaluate((element) => {
        element.style.background = "#f3f4f6";
      });
    await expect(logo.locator(".brand-mark-light")).toBeVisible();
    await expect(logo.locator(".brand-mark-light")).toHaveAttribute(
      "href",
      "/blackit-mark-transparent.png?v=5",
    );
    expect(
      await logo
        .locator("text")
        .evaluate((element) => getComputedStyle(element).fill),
    ).toBe("rgb(255, 255, 255)");
    const transparent = "rgba(0, 0, 0, 0)";
    expect(
      await logo.evaluate(
        (element) => getComputedStyle(element).backgroundColor,
      ),
    ).toBe(transparent);
    await page
      .locator("aside")
      .first()
      .evaluate((element) => {
        element.style.removeProperty("background");
      });
    await page.locator('button[aria-label^="Cambiar a modo"]').first().click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    expect(
      await logo.evaluate(
        (element) => getComputedStyle(element).backgroundColor,
      ),
    ).toBe(transparent);
    expect(
      await logo
        .locator("text")
        .evaluate((element) => getComputedStyle(element).fill),
    ).toBe("rgb(255, 255, 255)");
  });

  test("should login with valid credentials", async ({ page }) => {
    const credentials = adminCredentials();
    await page.fill('input[name="email"]', credentials.email);
    await page.fill('input[name="password"]', credentials.password);
    await submitLogin(page);

    await page.waitForURL("http://localhost:8081/", {
      timeout: 30000,
      waitUntil: "commit",
    });
    // El email del chip se oculta en móvil; el botón de menú confirma sesión.
    await expect(page.locator('[aria-label="Menú de usuario"]')).toBeVisible();
  });

  test("should show error with invalid credentials", async ({ page }) => {
    await page.fill('input[name="email"]', "invalid@crm.local");
    await page.fill('input[name="password"]', "wrongpassword");
    await submitLogin(page);

    await expect(page.locator("text=Credenciales inválidas")).toBeVisible();
  });

  test("should redirect to login when accessing protected route", async ({
    page,
  }) => {
    await page.goto("/contactos");
    await expect(page).toHaveURL(/\/login/);
  });

  test("should logout successfully", async ({ page }) => {
    const credentials = adminCredentials();
    await page.fill('input[name="email"]', credentials.email);
    await page.fill('input[name="password"]', credentials.password);
    await submitLogin(page);
    await expect(page).toHaveURL(/\/$/, { timeout: 30000 });

    await page.click('[aria-label="Menú de usuario"]');
    await page.click("text=Cerrar sesión");
    await page.waitForURL("**/login", { timeout: 30000 });
  });
});
