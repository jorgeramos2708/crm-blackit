import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import axios from "axios";
import SettingsCatalogs from "./SettingsCatalogs.vue";

vi.mock("axios", () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

const mockedGet = axios.get as unknown as ReturnType<typeof vi.fn>;
const mockedPost = axios.post as unknown as ReturnType<typeof vi.fn>;

async function mountCatalogs() {
  const wrapper = mount(SettingsCatalogs);
  await flushPromises();
  return wrapper;
}

describe("SettingsCatalogs (giros de negocio)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lista los giros activos y los ocultos", async () => {
    mockedGet.mockResolvedValue({
      data: {
        field: "giro",
        values: ["SOCAP", "Automotriz", "Aeroespacial"],
        custom: [{ id: "c1", value: "Aeroespacial" }],
        hidden: [{ id: "h1", value: "Político" }],
      },
    });
    const wrapper = await mountCatalogs();
    expect(wrapper.text()).toContain("SOCAP");
    expect(wrapper.text()).toContain("Automotriz");
    expect(wrapper.text()).toContain("Aeroespacial");
    expect(wrapper.text()).toContain("Político");
    expect(wrapper.get('[data-testid="restore-catalog-value"]').exists()).toBe(
      true,
    );
  });

  it("muestra vacío cuando no hay giros activos", async () => {
    mockedGet.mockResolvedValue({
      data: { field: "giro", values: [], custom: [], hidden: [] },
    });
    const wrapper = await mountCatalogs();
    expect(wrapper.get('[data-testid="catalog-empty"]').exists()).toBe(true);
  });

  it("agrega un giro y refresca las listas", async () => {
    mockedGet.mockResolvedValue({
      data: { field: "giro", values: ["SOCAP"], custom: [], hidden: [] },
    });
    mockedPost.mockResolvedValue({
      data: {
        field: "giro",
        values: ["SOCAP", "Aeroespacial"],
        custom: [{ id: "c2", value: "Aeroespacial" }],
        hidden: [],
      },
    });
    const wrapper = await mountCatalogs();
    await wrapper
      .get('[data-testid="new-catalog-value"]')
      .setValue("Aeroespacial");
    await wrapper.get('[data-testid="add-catalog-value"]').trigger("click");
    await flushPromises();
    expect(mockedPost).toHaveBeenCalledWith("/api/catalogs/giro", {
      value: "Aeroespacial",
    });
    expect(wrapper.text()).toContain("agregado");
  });

  it("oculta un giro (base o personalizado) y refresca", async () => {
    mockedGet.mockResolvedValue({
      data: {
        field: "giro",
        values: ["SOCAP", "Político"],
        custom: [],
        hidden: [],
      },
    });
    mockedPost.mockResolvedValue({
      data: {
        field: "giro",
        values: ["SOCAP"],
        custom: [],
        hidden: [{ id: "h2", value: "Político" }],
      },
    });
    const wrapper = await mountCatalogs();
    await wrapper.get('[data-testid="hide-catalog-value"]').trigger("click");
    await flushPromises();
    expect(mockedPost).toHaveBeenCalledWith("/api/catalogs/giro/ocultar", {
      value: "SOCAP",
    });
    expect(wrapper.text()).toContain("ocultado");
  });

  it("restaura un giro oculto", async () => {
    mockedGet.mockResolvedValue({
      data: {
        field: "giro",
        values: ["SOCAP"],
        custom: [],
        hidden: [{ id: "h3", value: "Político" }],
      },
    });
    mockedPost.mockResolvedValue({
      data: {
        field: "giro",
        values: ["SOCAP", "Político"],
        custom: [],
        hidden: [],
      },
    });
    const wrapper = await mountCatalogs();
    await wrapper.get('[data-testid="restore-catalog-value"]').trigger("click");
    await flushPromises();
    expect(mockedPost).toHaveBeenCalledWith("/api/catalogs/giro", {
      value: "Político",
    });
    expect(wrapper.text()).toContain("restaurado");
  });

  it("no agrega valores vacíos", async () => {
    mockedGet.mockResolvedValue({
      data: { field: "giro", values: ["SOCAP"], custom: [], hidden: [] },
    });
    const wrapper = await mountCatalogs();
    await wrapper.get('[data-testid="new-catalog-value"]').setValue("   ");
    await wrapper.get('[data-testid="add-catalog-value"]').trigger("click");
    await flushPromises();
    expect(mockedPost).not.toHaveBeenCalled();
  });
});
