import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const src = resolve(import.meta.dirname);

function vueFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return vueFiles(path);
    return entry.name.endsWith(".vue") ? [path] : [];
  });
}

describe("consistencia del tema manual", () => {
  it("los componentes siguen html.dark y no la preferencia del sistema", () => {
    const offenders = vueFiles(src).filter((path) =>
      readFileSync(path, "utf8").includes(
        "@media (prefers-color-scheme: dark)",
      ),
    );
    expect(offenders).toEqual([]);
  });

  it("el topbar oscuro deriva de los tokens y no de un gris aislado", () => {
    const app = readFileSync(resolve(src, "App.vue"), "utf8");
    expect(app).not.toContain("rgba(24, 24, 27");
    expect(app).toContain("var(--bg-elevated)");
  });
});
