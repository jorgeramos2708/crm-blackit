import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const main = readFileSync(resolve(import.meta.dirname, "../main.js"), "utf8");
const app = readFileSync(resolve(import.meta.dirname, "../App.vue"), "utf8");

describe("acceso directo a Settings / Usuarios", () => {
  it("declara una ruta exclusiva para perfiles gestores y aplica el guard", () => {
    expect(main).toContain('path: "/settings/users"');
    expect(main).toMatch(
      /path: "\/settings\/users"[\s\S]*?meta:\s*\{\s*requiresAuth: true,\s*roles: USER_MANAGER_ROLES,?\s*\}/,
    );
    expect(main).toContain("to.meta.roles");
    expect(main).toContain("!to.meta.roles.includes(authStore.user?.role)");
  });

  it("limita los enlaces de menú a los mismos perfiles", () => {
    expect(app).toContain('to="/settings/users"');
    expect(app).toMatch(/v-if="canManageUsers"[\s\S]*?to="\/settings\/users"/);
    expect(app).toContain("roleCanManageUsers(authStore.user)");
  });
});
