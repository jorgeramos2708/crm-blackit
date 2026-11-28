import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import ScopeFilters from "./ScopeFilters.vue";

const users = [
  { id: "manager-1", name: "Manager" },
  { id: "sales-1", name: "Sales" },
  { id: "other-1", name: "Other" },
];

function mountFilters(role: string, alcance = "grupo") {
  return mount(ScopeFilters, {
    props: {
      actor: { id: `${role}-1`, name: role, role },
      users,
      alcance,
      propietarioId: role === "ventas" ? "ventas-1" : "",
    },
  });
}

describe("ScopeFilters", () => {
  it("limita Ventas a su propio usuario", () => {
    const wrapper = mountFilters("ventas", "mio");
    const scope = wrapper.get('[name="alcance"]');
    const owner = wrapper.get('[name="filtroPropietario"]')
      .element as HTMLSelectElement;

    expect(scope.findAll("option")).toHaveLength(1);
    expect(scope.text()).toContain("Individual");
    expect(owner.disabled).toBe(true);
    expect(owner.value).toBe("ventas-1");
    expect(owner.options).toHaveLength(1);
  });

  it("ofrece individual y subárbol a Gerencial, sin grupo global", () => {
    const wrapper = mountFilters("gerencial", "equipo");
    const values = wrapper
      .get('[name="alcance"]')
      .findAll("option")
      .map((option) => option.attributes("value"));
    expect(values).toEqual(["mio", "equipo"]);
    expect(wrapper.text()).toContain("Individual");
    expect(wrapper.text()).toContain("Subárbol");
    expect(wrapper.text()).not.toContain("Grupo");
  });

  it("ofrece individual y grupo a Admon, sin subárbol", () => {
    const wrapper = mountFilters("admon");
    const values = wrapper
      .get('[name="alcance"]')
      .findAll("option")
      .map((option) => option.attributes("value"));
    expect(values).toEqual(["mio", "grupo"]);
    expect(wrapper.text()).toContain("Grupo");
    expect(wrapper.text()).not.toContain("Subárbol");
  });

  it.each(["admin", "superadmin"])(
    "%s puede usar individual, subárbol y grupo",
    (role) => {
      const wrapper = mountFilters(role);
      const values = wrapper
        .get('[name="alcance"]')
        .findAll("option")
        .map((option) => option.attributes("value"));
      expect(values).toEqual(["mio", "equipo", "grupo"]);
    },
  );

  it("emite los mismos filtros de alcance y propietario para cualquier vista", async () => {
    const wrapper = mountFilters("gerencial", "equipo");
    await wrapper.get('[name="filtroPropietario"]').setValue("sales-1");
    await wrapper.get('[name="alcance"]').setValue("mio");

    expect(wrapper.emitted("update:propietarioId")?.at(-1)).toEqual([
      "sales-1",
    ]);
    expect(wrapper.emitted("update:alcance")?.at(-1)).toEqual(["mio"]);
    expect(wrapper.emitted("change")).toHaveLength(2);
  });
});
