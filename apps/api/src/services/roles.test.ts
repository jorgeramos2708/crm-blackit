import { describe, expect, it } from "vitest";
import {
  PERMISSION_MODULES,
  ROLE_PRESETS,
  ROLES,
  canCreateRole,
  isRole,
  isAdminRole,
  normalizeExternalRole,
  resolveRolePermissions,
} from "./roles.js";

describe("catálogo único de roles", () => {
  it("expone exactamente los cinco perfiles aprobados", () => {
    expect(ROLES).toEqual([
      "superadmin",
      "admin",
      "gerencial",
      "ventas",
      "admon",
    ]);
  });

  it("define presets rwx para los módulos existentes y aplica overrides sin elevarlos", () => {
    expect(Object.keys(ROLE_PRESETS)).toEqual(ROLES);
    for (const role of ROLES) {
      expect(Object.keys(ROLE_PRESETS[role])).toEqual(PERMISSION_MODULES);
    }

    expect(ROLE_PRESETS.superadmin.contactos).toEqual({
      r: true,
      w: true,
      x: true,
    });
    expect(ROLE_PRESETS.gerencial.contactos).toEqual({
      r: true,
      w: true,
      x: false,
    });
    expect(ROLE_PRESETS.ventas.campañas).toEqual({
      r: false,
      w: false,
      x: false,
    });
    expect(ROLE_PRESETS.admon.actividades).toEqual({
      r: true,
      w: true,
      x: false,
    });

    const resolved = resolveRolePermissions("gerencial", [
      { modulo: "contactos", r: true, w: true, x: true },
      { modulo: "campañas", r: true, w: true, x: true },
    ]);
    expect(resolved.contactos).toEqual({ r: true, w: true, x: false });
    expect(resolved.campañas.x).toBe(false);
  });

  it("rechaza roles legacy o desconocidos en altas nuevas", () => {
    expect(ROLES.every(isRole)).toBe(true);
    expect(isRole("user")).toBe(false);
    expect(isRole("manager")).toBe(false);
    expect(isRole("otro")).toBe(false);
    expect(isAdminRole("superadmin")).toBe(true);
    expect(isAdminRole("admin")).toBe(true);
    expect(isAdminRole("gerencial")).toBe(false);
  });

  it("normaliza roles externos sin elevar privilegios ni salir del catálogo", () => {
    expect(normalizeExternalRole("manager")).toBe("gerencial");
    expect(normalizeExternalRole("Managers")).toBe("gerencial");
    expect(normalizeExternalRole("user")).toBe("ventas");
    expect(normalizeExternalRole("contractor")).toBe("ventas");
    expect(normalizeExternalRole("superadmin")).toBe("ventas");
    expect(normalizeExternalRole("admin")).toBe("admin");
    expect(normalizeExternalRole("admon")).toBe("admon");
  });

  it("aplica la matriz de creación de perfiles", () => {
    for (const target of ROLES) {
      expect(canCreateRole("superadmin", target)).toBe(true);
      expect(canCreateRole("admin", target)).toBe(
        ["gerencial", "ventas", "admon"].includes(target),
      );
      expect(canCreateRole("gerencial", target)).toBe(target === "ventas");
      expect(canCreateRole("ventas", target)).toBe(false);
      expect(canCreateRole("admon", target)).toBe(false);
    }
  });
});
