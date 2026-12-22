import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import axios from "axios";
import SettingsCatalogs from "./SettingsCatalogs.vue";

vi.mock("axios", () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
  },
}));

const mockedGet = axios.get as unknown as ReturnType<typeof vi.fn>;
const mockedPost = axios.post as unknown as ReturnType<typeof vi.fn>;
const mockedDelete = axios.delete as unknown as ReturnType<typeof vi.fn>;

async function mountCatalogs() {
  const wrapper = mount(SettingsCatalogs);
  await flushPromises();
  return wrapper;
}

describe("SettingsCatalogs (giros de negocio)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lista los giros personalizados del tenant", async () => {
    mockedGet.mockResolvedValue({
      data: {
        field: "giro",
        values: ["SOCAP", "Aeroespacial"],
        custom: [{ id: "c1", value: "Aeroespacial" }],
      },
    });
    const wrapper = await mountCatalogs();
    expect(wrapper.text()).toContain("Aeroespacial");
  });

  it("muestra vacío cuando no hay personalizados", async () => {
    mockedGet.mockResolvedValue({
      data: { field: "giro", values: ["SOCAP"], custom: [] },
    });
    const wrapper = await mountCatalogs();
    expect(wrapper.get('[data-testid="catalog-empty"]').exists()).toBe(true);
  });

  it("agrega un giro y refresca la lista", async () => {
    mockedGet.mockResolvedValue({
      data: { field: "giro", values: ["SOCAP"], custom: [] },
    });
    mockedPost.mockResolvedValue({
      data: {
        field: "giro",
        values: ["SOCAP", "Aeroespacial"],
        custom: [{ id: "c2", value: "Aeroespacial" }],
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

  it("elimina un giro y refresca la lista", async () => {
    mockedGet.mockResolvedValue({
      data: {
        field: "giro",
        values: ["SOCAP", "Aeroespacial"],
        custom: [{ id: "c3", value: "Aeroespacial" }],
      },
    });
    mockedDelete.mockResolvedValue({
      data: { field: "giro", values: ["SOCAP"], custom: [] },
    });
    const wrapper = await mountCatalogs();
    await wrapper.get('[data-testid="remove-catalog-value"]').trigger("click");
    await flushPromises();
    expect(mockedDelete).toHaveBeenCalledWith("/api/catalogs/giro/c3");
    expect(wrapper.get('[data-testid="catalog-empty"]').exists()).toBe(true);
  });

  it("no agrega valores vacíos", async () => {
    mockedGet.mockResolvedValue({
      data: { field: "giro", values: ["SOCAP"], custom: [] },
    });
    const wrapper = await mountCatalogs();
    await wrapper.get('[data-testid="new-catalog-value"]').setValue("   ");
    await wrapper.get('[data-testid="add-catalog-value"]').trigger("click");
    await flushPromises();
    expect(mockedPost).not.toHaveBeenCalled();
  });
});
