import { existsSync, mkdirSync } from "node:fs";
import { chromium, firefox, webkit, expect } from "@playwright/test";

const baseURL = process.env.BASE_URL || "http://localhost:8081";
const email = process.env.CRM_TEST_ADMIN_EMAIL;
const password = process.env.CRM_TEST_ADMIN_PASSWORD;
if (!email || !password)
  throw new Error("CRM_TEST_ADMIN_EMAIL/PASSWORD requeridos");
const output = "test-results/browser-compat";
mkdirSync(output, { recursive: true });

const bravePath =
  "C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe";
const operaPaths = [
  "C:/Program Files/Opera/launcher.exe",
  `${process.env.LOCALAPPDATA}/Programs/Opera/launcher.exe`,
];
const targets = [
  { name: "chrome", type: chromium, options: { channel: "chrome" } },
  { name: "edge", type: chromium, options: { channel: "msedge" } },
  ...(existsSync(bravePath)
    ? [
        {
          name: "brave",
          type: chromium,
          options: { executablePath: bravePath },
        },
      ]
    : []),
  { name: "firefox", type: firefox, options: {} },
  { name: "webkit", type: webkit, options: {} },
];
const operaPath = operaPaths.find((path) => existsSync(path));
if (operaPath)
  targets.splice(3, 0, {
    name: "opera",
    type: chromium,
    options: { executablePath: operaPath },
  });

const results = [];
for (const target of targets) {
  const errors = [];
  const httpErrors = [];
  const failedRequests = [];
  let browser;
  try {
    browser = await target.type.launch({ headless: true, ...target.options });
    const context = await browser.newContext({
      baseURL,
      serviceWorkers: "block",
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(`console: ${message.text()}`);
    });
    page.on("response", (response) => {
      if (response.status() >= 400)
        httpErrors.push(`${response.status()} ${response.url()}`);
    });
    page.on("requestfailed", (request) => {
      failedRequests.push(
        `${request.failure()?.errorText || "failed"} ${request.url()}`,
      );
    });
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(
      () => !!document.querySelector("#app")?.__vue_app__,
    );
    const logo = page.locator(".login-lockup");
    await expect(logo).toHaveAttribute("aria-label", "Blackit CRM");
    await expect(logo.locator("svg")).toBeVisible();
    await page.screenshot({ path: `${output}/${target.name}-login.png` });
    await page.fill('input[name="email"]', email);
    await page.fill('input[name="password"]', password);
    await page
      .locator("form.login-form")
      .evaluate((form) => form.requestSubmit());
    await page.waitForURL(`${baseURL}/`, {
      timeout: 60000,
      waitUntil: "commit",
    });
    await expect(page.locator("main h1")).toContainText("Resumen", {
      timeout: 20000,
    });
    await page.waitForFunction(
      () => {
        const resources = performance
          .getEntriesByType("resource")
          .map((entry) => entry.name);
        return [
          "/api/dashboard/stats",
          "/api/pipeline-stages",
          "/api/activities",
          "/api/calendario",
          "/api/tareas",
          "/api/oportunidades?limit=200",
        ].every((fragment) => resources.some((url) => url.includes(fragment)));
      },
      null,
      { timeout: 30000 },
    );
    await page.waitForLoadState("networkidle");
    errors.length = 0;
    httpErrors.length = 0;
    failedRequests.length = 0;
    for (const [path, selector] of [
      ["/pipeline", '[data-testid="pipeline-board"]'],
      ["/contactos", '[data-testid="contactos-table"]'],
      ["/reportes", 'h2:text("Embudo por etapa")'],
    ]) {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await page.locator(selector).first().waitFor({ timeout: 20000 });
      await page.waitForLoadState("networkidle");
    }
    const layout = await page.evaluate(() => ({
      bodyOverflow:
        document.documentElement.scrollWidth > window.innerWidth + 1,
      logoAlt:
        document.querySelector("aside .brand-lockup")?.getAttribute("aria-label") || "",
    }));
    expect(layout.bodyOverflow).toBe(false);
    expect(layout.logoAlt).toBe("Blackit CRM");
    expect(errors).toEqual([]);
    await page.screenshot({ path: `${output}/${target.name}-reportes.png` });
    results.push({
      browser: target.name,
      status: "passed",
      pages: 4,
      errors,
      httpErrors,
      failedRequests,
    });
    await context.close();
  } catch (error) {
    results.push({
      browser: target.name,
      status: "failed",
      error: String(error).slice(0, 500),
      errors,
      httpErrors,
      failedRequests,
    });
  } finally {
    if (browser) await browser.close();
  }
}
console.log(
  JSON.stringify({ results, operaInstalled: Boolean(operaPath) }, null, 2),
);
if (results.some((result) => result.status !== "passed")) process.exitCode = 1;
