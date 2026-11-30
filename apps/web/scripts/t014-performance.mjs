import { chromium, expect } from "@playwright/test";

const baseURL = process.env.BASE_URL || "http://localhost:8081";
const email = process.env.CRM_TEST_ADMIN_EMAIL;
const password = process.env.CRM_TEST_ADMIN_PASSWORD;
if (!email || !password)
  throw new Error("CRM_TEST_ADMIN_EMAIL/PASSWORD requeridos");

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ baseURL, serviceWorkers: "block" });
await context.addInitScript(() => {
  window.__t014Lcp = 0;
  new PerformanceObserver((list) => {
    const entries = list.getEntries();
    if (entries.length) window.__t014Lcp = entries.at(-1).startTime;
  }).observe({ type: "largest-contentful-paint", buffered: true });
});
const page = await context.newPage();
const results = [];

try {
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(
    () => !!document.querySelector("#app")?.__vue_app__,
  );
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  await page
    .locator("form.login-form")
    .evaluate((form) => form.requestSubmit());
  await page.waitForURL(`${baseURL}/`, { timeout: 30000, waitUntil: "commit" });
  await expect(page.locator("main h1")).toContainText("Resumen", {
    timeout: 15000,
  });

  for (const [path, selector] of [
    ["/", "main h1"],
    ["/pipeline", '[data-testid="pipeline-board"]'],
    ["/contactos", '[data-testid="contactos-table"]'],
    ["/reportes", 'h2:text("Embudo por etapa")'],
  ]) {
    const started = Date.now();
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await page.locator(selector).first().waitFor({ timeout: 15000 });
    const interactiveMs = Date.now() - started;
    const lcpMs = await page.evaluate(() => Math.round(window.__t014Lcp || 0));
    expect(interactiveMs, `${path} interactivo`).toBeLessThan(5000);
    expect(lcpMs, `${path} LCP`).toBeGreaterThan(0);
    expect(lcpMs, `${path} LCP`).toBeLessThan(4000);
    results.push({ path, interactiveMs, lcpMs });
  }

  console.log(JSON.stringify(results, null, 2));
} finally {
  await browser.close();
}
