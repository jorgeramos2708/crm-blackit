import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";

vi.mock("axios", () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    defaults: { withCredentials: true, baseURL: "", headers: { common: {} } },
  },
}));

import axios from "axios";
import Reportes from "./Reportes.vue";
import { useAuthStore } from "../stores/auth";

const mockedGet = axios.get as unknown as ReturnType<typeof vi.fn>;
const mockedPost = axios.post as unknown as ReturnType<typeof vi.fn>;
const admin = {
  id: "admin-1",
  name: "Admin",
  email: "admin@test.local",
  role: "admin",
};
const sales = {
  id: "sales-1",
  name: "Sales",
  email: "sales@test.local",
  role: "ventas",
};
const funnel = {
  total: 1,
  valorTotal: 1200,
  estimadoTotal: 600,
  ticketMedio: 1200,
  etapas: [],
  oportunidades: [
    {
      id: "opp-visible-1",
      stageId: "stage-1",
      importe: 1200,
      probabilidad: 50,
    },
  ],
};

function mockApi() {
  mockedGet.mockImplementation((url: string) => {
    if (url === "/api/config")
      return Promise.resolve({ data: { currency: "MXN" } });
    if (url === "/api/pipelines")
      return Promise.resolve({
        data: [{ id: "pipeline-1", nombre: "Ventas" }],
      });
    if (url === "/api/reportes/propietarios")
      return Promise.resolve({ data: [admin, sales] });
    if (url === "/api/reportes/embudo")
      return Promise.resolve({ data: funnel });
    if (url === "/api/reportes/mensual")
      return Promise.resolve({ data: { serie: [] } });
    if (url === "/api/reportes/vendedores")
      return Promise.resolve({ data: { vendedores: [] } });
    if (url === "/api/reportes/actividad")
      return Promise.resolve({
        data: { total: 0, porTipo: [], serie: [], recientes: [] },
      });
    if (url === "/api/reportes/tareas")
      return Promise.resolve({
        data: { porEstado: [], porPrioridad: [], vencidas: 0 },
      });
    if (url === "/api/reportes/campanas")
      return Promise.resolve({ data: { campanas: [] } });
    if (url === "/api/reportes/schedule") return Promise.resolve({ data: [] });
    return Promise.resolve({ data: [] });
  });
  mockedPost.mockResolvedValue({ data: { id: "schedule-1" } });
}

describe("T012 Reportes por alcance", () => {
  let mounted: any = null;

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    useAuthStore().user = admin as any;
    mockApi();
  });

  afterEach(() => {
    mounted?.unmount();
    mounted = null;
    document.body.innerHTML = "";
  });

  async function mountReports() {
    mounted = mount(Reportes, {
      attachTo: document.body,
      global: {
        stubs: { GraficaBarras: true, GraficaDona: true, GraficaLinea: true },
      },
    });
    await flushPromises();
    return mounted;
  }

  function callsTo(url: string) {
    return mockedGet.mock.calls.filter((args: any[]) => args[0] === url);
  }

  it("envía alcance y propietario a todas las pestañas y muestra los IDs/importes incluidos", async () => {
    const wrapper = await mountReports();
    expect(mockedGet).toHaveBeenCalledWith("/api/reportes/propietarios");
    expect(wrapper.text()).toContain("Oportunidades incluidas");
    expect(wrapper.text()).toContain("opp-visible-1");

    await wrapper.get('[name="filtroPropietario"]').setValue("sales-1");
    await wrapper.get('[name="alcance"]').setValue("mio");
    await flushPromises();
    const filters = { alcance: "mio", propietarioId: "sales-1" };
    expect(callsTo("/api/reportes/embudo").at(-1)?.[1]).toEqual({
      params: expect.objectContaining(filters),
    });
    expect(callsTo("/api/reportes/mensual").at(-1)?.[1]).toEqual({
      params: expect.objectContaining({ ...filters, meses: 8 }),
    });

    await wrapper.get('[name="pipelineId"]').setValue("pipeline-1");
    const tab = wrapper
      .findAll("button")
      .find((button) => button.text() === "Vendedores")!;
    await tab.trigger("click");
    await flushPromises();
    expect(callsTo("/api/reportes/vendedores").at(-1)?.[1]).toEqual({
      params: expect.objectContaining({ ...filters, pipelineId: "pipeline-1" }),
    });

    const activityTab = wrapper
      .findAll("button")
      .find((button) => button.text() === "Actividad")!;
    await activityTab.trigger("click");
    await flushPromises();
    expect(callsTo("/api/reportes/actividad").at(-1)?.[1]).toEqual({
      params: expect.objectContaining(filters),
    });
    expect(callsTo("/api/reportes/tareas").at(-1)?.[1]).toEqual({
      params: expect.objectContaining(filters),
    });
  });

  it("fija Ventas a alcance individual y su propio usuario", async () => {
    useAuthStore().user = { ...sales } as any;
    const wrapper = await mountReports();
    const owner = wrapper.get('[name="filtroPropietario"]')
      .element as HTMLSelectElement;
    expect(owner.disabled).toBe(true);
    expect(owner.value).toBe("sales-1");
    expect(callsTo("/api/reportes/embudo").at(-1)?.[1]).toEqual({
      params: { alcance: "mio", propietarioId: "sales-1" },
    });
  });

  it("comparte filtros con CSV, PDF y la configuración persistida del schedule", async () => {
    const wrapper = await mountReports();
    await wrapper.get('[name="filtroPropietario"]').setValue("sales-1");
    await wrapper.get('[name="pipelineId"]').setValue("pipeline-1");
    await flushPromises();

    for (const title of ["Exportar CSV", "Exportar PDF"]) {
      const link = wrapper.get(`[title="${title}"]`);
      const href = link.attributes("href") || "";
      const query = new URL(href, "http://crm.local").searchParams;
      expect(query.get("alcance")).toBe("grupo");
      expect(query.get("propietarioId")).toBe("sales-1");
      expect(query.get("pipelineId")).toBe("pipeline-1");
    }

    const tab = wrapper
      .findAll("button")
      .find((button) => button.text() === "Programados")!;
    await tab.trigger("click");
    await flushPromises();
    const create = wrapper
      .findAll("button")
      .find((button) => button.text().includes("Nuevo Programado"))!;
    await create.trigger("click");
    const nameInput = document.body.querySelector(
      'input[placeholder="Reporte semanal de embudo"]',
    ) as HTMLInputElement | null;
    const form = document.body.querySelector(
      ".modal-shell form",
    ) as HTMLFormElement | null;
    expect(nameInput).not.toBeNull();
    expect(form).not.toBeNull();
    nameInput!.value = "Embudo scoped";
    nameInput!.dispatchEvent(new Event("input", { bubbles: true }));
    form!.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
    await flushPromises();

    expect(mockedPost).toHaveBeenCalledWith(
      "/api/reportes/schedule",
      expect.objectContaining({
        config: expect.objectContaining({
          alcance: "grupo",
          propietarioId: "sales-1",
          pipelineId: "pipeline-1",
        }),
      }),
    );
  });
});
