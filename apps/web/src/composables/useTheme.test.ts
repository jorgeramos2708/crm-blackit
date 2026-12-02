import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope, nextTick, type EffectScope } from "vue";
import { useTheme } from "./useTheme";

vi.mock("../utils/marca", () => ({ applyMarca: vi.fn() }));

const scopes: EffectScope[] = [];

function mountTheme() {
  const scope = effectScope();
  scopes.push(scope);
  return scope.run(() => useTheme())!;
}

describe("tema día/noche", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.className = "";
    document.documentElement.style.colorScheme = "";
    document.documentElement.style.setProperty("--brand", "#1d4ed8");
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "theme-color");
      document.head.appendChild(meta);
    }
    meta.setAttribute("content", "#1d4ed8");
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: vi.fn().mockReturnValue({ matches: false }),
    });
  });

  afterEach(() => {
    scopes.splice(0).forEach((scope) => scope.stop());
  });

  it("restaura oscuro y sincroniza color-scheme y theme-color", () => {
    localStorage.setItem("crm-theme", "dark");
    const provider = mountTheme();

    expect(provider.theme.value).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(localStorage.getItem("crm-theme")).toBe("dark");
    expect(
      document
        .querySelector('meta[name="theme-color"]')
        ?.getAttribute("content"),
    ).toBe("#0a0f1a");
  });

  it("alterna a claro, conserva la preferencia y vuelve a oscuro", async () => {
    localStorage.setItem("crm-theme", "dark");
    const provider = mountTheme();
    provider.toggleTheme();
    await nextTick();

    expect(provider.theme.value).toBe("light");
    expect(provider.isDark()).toBe(false);
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe("light");
    expect(localStorage.getItem("crm-theme")).toBe("light");
    expect(
      document
        .querySelector('meta[name="theme-color"]')
        ?.getAttribute("content"),
    ).toBe("#1d4ed8");

    provider.setTheme("dark");
    await nextTick();
    expect(provider.isDark()).toBe(true);
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("usa la preferencia del sistema solo cuando no hay elección guardada", () => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: vi.fn().mockReturnValue({ matches: true }),
    });
    const provider = mountTheme();
    expect(provider.theme.value).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });
});
