import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { nextTick } from "vue";

const route = {
  path: "/pipeline",
  query: {} as Record<string, string>,
};
const router = { replace: vi.fn(), push: vi.fn() };

vi.mock("vue-router", async (importOriginal) => ({
  ...(await importOriginal()),
  useRoute: () => route,
  useRouter: () => router,
}));
vi.mock("../utils/confirm", () => ({
  confirmar: vi.fn(() => Promise.resolve(true)),
}));
vi.mock("axios", () => ({
  default: {
    get: vi.fn(),
    put: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
    defaults: { withCredentials: true, baseURL: "", headers: { common: {} } },
  },
}));

import axios from "axios";
import Pipeline from "./Pipeline.vue";
import { useAuthStore } from "../stores/auth";
import { estadoToasts } from "../utils/toast";

const mockedGet = axios.get as unknown as ReturnType<typeof vi.fn>;
const mockedPut = axios.put as unknown as ReturnType<typeof vi.fn>;
const mockedPost = axios.post as unknown as ReturnType<typeof vi.fn>;
const mockedDelete = axios.delete as unknown as ReturnType<typeof vi.fn>;

const admin = {
  id: "admin-1",
  name: "Admin",
  email: "admin@test.local",
  role: "admin",
  activo: true,
};
const sales = {
  id: "sales-1",
  name: "Venta Uno",
  email: "sales@test.local",
  role: "ventas",
  activo: true,
};
const companies = [
  { id: "company-1", nombre: "Acme", propietarioId: sales.id },
  { id: "company-2", nombre: "Globex", propietarioId: admin.id },
];
const stageNames = [
  "Nuevo",
  "ToDo",
  "Contactado",
  "Presentación",
  "Levantamiento/Preventa",
  "Cotización",
  "Evaluación",
  "Seguimiento",
  "Cierre",
  "Cliente",
  "Caído",
];
const stageKeys = [
  "nuevo",
  "todo",
  "contactado",
  "presentacion",
  "levantamiento_preventa",
  "cotizacion",
  "evaluacion",
  "seguimiento",
  "cierre",
  "cliente",
  "caido",
];
const stages = stageNames.map((nombre, index) => ({
  id: `s${index + 1}`,
  pipelineId: "pipeline-1",
  nombre,
  key: stageKeys[index],
  outcome: [8, 9].includes(index) ? "won" : index === 10 ? "lost" : "open",
  orden: index + 1,
  activo: true,
  color: "#3b82f6",
  probabilidad: [8, 9].includes(index) ? 100 : index === 10 ? 0 : 50,
}));
const opportunities = [
  {
    id: "opp-principal",
    nombre: "Renovación Acme",
    pipelineId: "pipeline-1",
    stageId: "s1",
    empresaId: "company-1",
    contactoId: "contact-1",
    propietarioId: sales.id,
    esPrincipal: true,
    estadoCierre: "abierto",
    importe: 1200,
    probabilidad: 50,
    updatedAt: new Date().toISOString(),
  },
  {
    id: "opp-secondary",
    nombre: "Secundaria Acme",
    pipelineId: "pipeline-1",
    stageId: "s2",
    empresaId: "company-1",
    propietarioId: sales.id,
    esPrincipal: false,
    estadoCierre: "abierto",
    importe: 400,
    probabilidad: 50,
    updatedAt: new Date().toISOString(),
  },
  {
    id: "opp-globex",
    nombre: "Implantación Globex",
    pipelineId: "pipeline-1",
    stageId: "s2",
    empresaId: "company-2",
    propietarioId: admin.id,
    esPrincipal: true,
    estadoCierre: "abierto",
    importe: 900,
    probabilidad: 50,
    updatedAt: new Date().toISOString(),
  },
];
const opportunityFixture = opportunities.map((opportunity) => ({
  ...opportunity,
}));
const quotes = [
  {
    id: "quote-1",
    folio: "COT-2026-0001",
    oportunidadId: "opp-principal",
    empresaId: "company-1",
    estado: "aceptado",
    esVigente: true,
    total: 1200,
    createdAt: new Date().toISOString(),
  },
];

function mockApi() {
  mockedGet.mockImplementation((url: string) => {
    if (url === "/api/config")
      return Promise.resolve({ data: { currency: "MXN" } });
    if (url === "/api/pipelines")
      return Promise.resolve({
        data: { data: [{ id: "pipeline-1", nombre: "Ventas" }] },
      });
    if (url === "/api/pipeline-stages")
      return Promise.resolve({ data: { data: stages } });
    if (url === "/api/oportunidades")
      return Promise.resolve({
        data: {
          data: opportunities.map((opportunity) => ({ ...opportunity })),
          total: opportunities.length,
        },
      });
    if (url === "/api/companies")
      return Promise.resolve({ data: { data: companies, total: 2 } });
    if (url === "/api/contactos")
      return Promise.resolve({
        data: {
          data: [
            {
              id: "contact-1",
              nombre: "Ana",
              empresaId: "company-1",
              propietarioId: sales.id,
            },
          ],
        },
      });
    if (url === "/api/users") return Promise.resolve({ data: [admin, sales] });
    if (url === "/api/presupuestos") return Promise.resolve({ data: quotes });
    return Promise.resolve({ data: [] });
  });
  mockedPut.mockResolvedValue({ data: {} });
  mockedPost.mockResolvedValue({
    data: { data: { id: "opp-new", nombre: "Alta unificada" } },
  });
  mockedDelete.mockResolvedValue({ data: { ok: true } });
}

describe("T011 Pipeline unificado", () => {
  let mounted: any = null;

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    route.path = "/pipeline";
    route.query = {};
    useAuthStore().user = admin;
    estadoToasts.items.value = [];
    stages.forEach((stage, index) => {
      stage.nombre = stageNames[index];
    });
    opportunities.splice(
      0,
      opportunities.length,
      ...opportunityFixture.map((opportunity) => ({ ...opportunity })),
    );
    mockApi();
  });

  afterEach(() => {
    mounted?.unmount();
    mounted = null;
    document.body.innerHTML = "";
  });

  async function mountPipeline() {
    mounted = mount(Pipeline, {
      attachTo: document.body,
      global: {
        stubs: { RouterLink: { template: "<a><slot /></a>" } },
      },
    });
    await flushPromises();
    await nextTick();
    return mounted;
  }

  it("ordena once etapas con scroll y muestra empresa, owner, valor, cotización y salud en ambas vistas", async () => {
    const wrapper = await mountPipeline();
    const board = wrapper.get('[data-testid="pipeline-board"]');
    const columns = wrapper.findAll('[data-testid="pipeline-column"]');

    expect(columns).toHaveLength(11);
    expect(
      columns.map((column) => column.get(".pipeline-column-name").text()),
    ).toEqual(stageNames);
    expect(board.classes()).toContain("overflow-x-auto");
    for (const column of columns) {
      expect(column.classes().join(" ")).toContain("min-w-[280px]");
    }

    const card = wrapper.get(
      '[data-testid="opportunity-card"][data-opportunity-id="opp-principal"]',
    );
    expect(card.text()).toContain("Acme");
    expect(card.text()).toContain("Renovación Acme");
    expect(card.text()).toContain("Venta Uno");
    expect(card.text()).toMatch(/1[,.]?200/);
    expect(card.text()).toContain("COT-2026-0001");
    expect(card.text().toLowerCase()).toContain("aceptado");
    expect(
      card.get('[data-testid="opportunity-health"]').attributes("title"),
    ).toContain("Movimiento hoy");
    // Lógica correcta: toda oportunidad open se ve en el tablero,
    // sea o no la principal de su empresa.
    expect(wrapper.find('[data-opportunity-id="opp-secondary"]').exists()).toBe(
      true,
    );

    await wrapper.get('[data-testid="view-table"]').trigger("click");
    await flushPromises();
    const table = wrapper.get('[data-testid="opportunity-table"]');
    expect(table.text()).toContain("Secundaria Acme");
    const row = table.get('[data-opportunity-id="opp-principal"]');
    expect(row.text()).toContain("Acme");
    expect(row.text()).toContain("Venta Uno");
    expect(row.text()).toContain("COT-2026-0001");
    expect(row.text()).toMatch(/1[,.]?200/);
  });

  it("muestra en el tablero oportunidades open aunque no sean la principal", async () => {
    const wrapper = await mountPipeline();
    const seguimientoColumn = wrapper.get('[data-stage="s8"]');
    expect(seguimientoColumn.text()).toContain("Seguimiento");
    const noPrincipal = wrapper.get('[data-opportunity-id="opp-secondary"]');
    expect(noPrincipal.exists()).toBe(true);
    expect(noPrincipal.text()).toContain("Secundaria Acme");
  });

  it("abre el mismo detalle/formulario desde la tarjeta y conserva sus relaciones al editar", async () => {
    const wrapper = await mountPipeline();
    await wrapper.get('[data-testid="edit-opp-principal"]').trigger("click");
    await flushPromises();

    const form = document.body.querySelector(
      '[data-testid="opportunity-form"]',
    ) as HTMLFormElement | null;
    expect(form).not.toBeNull();
    const name = form!.querySelector('[name="nombre"]') as HTMLInputElement;
    const company = form!.querySelector(
      '[name="empresaId"]',
    ) as HTMLSelectElement;
    const owner = form!.querySelector(
      '[name="propietarioId"]',
    ) as HTMLSelectElement;
    expect(name.value).toBe("Renovación Acme");
    expect(form!.textContent).toContain("Nombre de la oportunidad");
    expect(company.value).toBe("company-1");
    expect(owner.value).toBe(sales.id);
    expect(document.body.textContent).toContain("Editar Oportunidad");

    name.value = "Renovación editada";
    name.dispatchEvent(new Event("input", { bubbles: true }));
    await nextTick();
    form!.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
    await flushPromises();
    expect(mockedPut).toHaveBeenCalledWith(
      "/api/oportunidades/opp-principal",
      expect.objectContaining({
        nombre: "Renovación editada",
        empresaId: "company-1",
        contactoId: "contact-1",
        propietarioId: sales.id,
        esPrincipal: true,
      }),
    );
  });

  it("mantiene Admon en sólo lectura en ambas vistas", async () => {
    useAuthStore().user = { ...admin, id: "admon-1", role: "admon" } as any;
    const wrapper = await mountPipeline();

    expect(wrapper.find('button[title="Nueva Oportunidad"]').exists()).toBe(
      false,
    );
    expect(wrapper.findAll('[draggable="true"]')).toHaveLength(0);
    expect(wrapper.findAll('select[aria-label^="Mover "]')).toHaveLength(0);
    expect(wrapper.findAll('[data-testid^="edit-"]')).toHaveLength(0);
    expect(
      wrapper.find('[data-testid="comments-opp-principal"]').exists(),
    ).toBe(true);
    expect(mockedGet).not.toHaveBeenCalledWith("/api/users");

    await wrapper.get('[data-testid="view-table"]').trigger("click");
    const stageControls = wrapper.findAll(
      '[data-testid="opportunity-table"] select[aria-label^="Mover "]',
    );
    expect(stageControls.length).toBeGreaterThan(0);
    for (const control of stageControls) {
      expect((control.element as HTMLSelectElement).disabled).toBe(true);
    }
    expect(wrapper.findAll('[data-testid^="edit-"]')).toHaveLength(0);
    expect(wrapper.findAll('[data-testid^="delete-"]')).toHaveLength(0);
    await wrapper
      .get('[data-testid="comments-opp-principal"]')
      .trigger("click");
    await flushPromises();
    expect(
      document.body.querySelector('[data-testid="entity-comments"]'),
    ).not.toBeNull();
  });

  it("comparte búsqueda, pipeline, etapa, propietario y alcance entre Kanban y Tabla", async () => {
    const wrapper = await mountPipeline();
    expect(wrapper.find('[data-testid="scope-filters"]').exists()).toBe(true);

    await wrapper.get('[name="filtroPipeline"]').setValue("pipeline-1");
    await wrapper.get('[name="filtroStage"]').setValue("s2");
    await wrapper.get('[name="filtroPropietario"]').setValue(sales.id);
    await wrapper.get('[name="alcance"]').setValue("equipo");
    await wrapper.get('[name="filtroBusqueda"]').setValue("renovación");
    await flushPromises();

    const opportunityCalls = () =>
      mockedGet.mock.calls.filter(
        (args: any[]) => args[0] === "/api/oportunidades",
      );
    const expected = expect.objectContaining({
      q: "renovación",
      pipelineId: "pipeline-1",
      stageId: "s2",
      propietarioId: sales.id,
      alcance: "equipo",
      limit: 500,
    });
    expect(opportunityCalls().at(-1)?.[1]).toEqual({ params: expected });
    const exportHref = wrapper.get('[title="Exportar CSV"]').attributes("href");
    const exportQuery = new URL(exportHref, "http://crm.local").searchParams;
    for (const [key, value] of Object.entries({
      q: "renovación",
      pipelineId: "pipeline-1",
      stageId: "s2",
      propietarioId: sales.id,
      alcance: "equipo",
    })) {
      expect(exportQuery.get(key)).toBe(value);
    }
    const callsBeforeSwitch = opportunityCalls().length;

    await wrapper.get('[data-testid="view-table"]').trigger("click");
    await flushPromises();
    expect(wrapper.get('[name="filtroBusqueda"]').element.value).toBe(
      "renovación",
    );
    expect(wrapper.get('[name="filtroPipeline"]').element.value).toBe(
      "pipeline-1",
    );
    expect(wrapper.get('[name="filtroStage"]').element.value).toBe("s2");
    expect(wrapper.get('[name="filtroPropietario"]').element.value).toBe(
      sales.id,
    );
    expect(wrapper.get('[name="alcance"]').element.value).toBe("equipo");
    expect(opportunityCalls()).toHaveLength(callsBeforeSwitch);
    expect(wrapper.get('[data-testid="opportunity-table"]').exists()).toBe(
      true,
    );
  });

  it("usa la transición T010 por teclado y drag-drop con Cierre=won y Caído=lost", async () => {
    stages[0].nombre = "Cierre";
    stages[7].nombre = "Nuevo";
    stages[8].nombre = "También abierto";
    mockedPut.mockImplementation((url: string, payload: any) => {
      const id = url.split("/").pop();
      const opportunity = opportunities.find((item) => item.id === id)!;
      const stage = stages.find((item) => item.id === payload.stageId)!;
      return Promise.resolve({
        data: {
          ...opportunity,
          ...payload,
          estadoCierre:
            stage.outcome === "won"
              ? "ganado"
              : stage.outcome === "lost"
                ? "perdido"
                : "abierto",
          probabilidad:
            stage.outcome === "won" ? 100 : stage.outcome === "lost" ? 0 : 50,
          completadoEn:
            stage.outcome === "open" ? null : new Date().toISOString(),
          esPrincipal: stage.outcome === "open",
        },
      });
    });
    const wrapper = await mountPipeline();

    const keyboard = wrapper.get(
      '[data-opportunity-id="opp-principal"] select[aria-label="Mover Renovación Acme a etapa"]',
    );
    await keyboard.setValue("s9");
    await flushPromises();
    expect(mockedPut).toHaveBeenCalledWith("/api/oportunidades/opp-principal", {
      stageId: "s9",
    });
    expect(
      wrapper
        .get('[data-stage="s9"]')
        .find('[data-opportunity-id="opp-principal"]')
        .exists(),
    ).toBe(true);

    await wrapper.get('[data-testid="view-table"]').trigger("click");
    const wonRow = wrapper.get(
      '[data-testid="opportunity-table"] [data-opportunity-id="opp-principal"]',
    );
    expect(wonRow.text()).toContain("100%");
    expect(wonRow.get('[data-testid="opportunity-outcome"]').text()).toBe(
      "Ganado",
    );

    await wrapper.get('[data-testid="view-kanban"]').trigger("click");
    const dataTransfer = { setData: vi.fn(), effectAllowed: "" };
    const dragged = wrapper.get(
      '[data-testid="opportunity-card"][data-opportunity-id="opp-globex"]',
    );
    await dragged.trigger("dragstart", { dataTransfer });
    await wrapper
      .get('[data-stage="s11"] .space-y-1\\.5')
      .trigger("drop", { dataTransfer });
    await flushPromises();
    expect(mockedPut).toHaveBeenCalledWith("/api/oportunidades/opp-globex", {
      stageId: "s11",
    });

    await wrapper.get('[data-testid="view-table"]').trigger("click");
    const lostRow = wrapper.get(
      '[data-testid="opportunity-table"] [data-opportunity-id="opp-globex"]',
    );
    expect(lostRow.text()).toContain("0%");
    expect(lostRow.get('[data-testid="opportunity-outcome"]').text()).toBe(
      "Perdido",
    );
  });

  it("mantiene /negocios en Tabla y cambia a /pipeline solo al elegir Kanban", async () => {
    route.path = "/negocios";
    route.query = {};
    const wrapper = await mountPipeline();
    expect(wrapper.get("h1").text()).toBe("Negocios");
    expect(wrapper.get('[data-testid="opportunity-table"]').exists()).toBe(
      true,
    );

    await wrapper.get('[data-testid="view-kanban"]').trigger("click");
    expect(router.replace).toHaveBeenLastCalledWith({
      path: "/pipeline",
      query: { vista: "kanban" },
    });

    route.path = "/pipeline";
    route.query = { vista: "kanban" };
    await wrapper.get('[data-testid="view-table"]').trigger("click");
    expect(router.replace).toHaveBeenLastCalledWith({
      path: "/negocios",
      query: { vista: "tabla" },
    });
  });

  it("presenta la tabla canónica como Negocios", async () => {
    route.query = { vista: "tabla" };
    const wrapper = await mountPipeline();
    expect(wrapper.get("h1").text()).toBe("Negocios");
    expect(
      wrapper.get('[data-testid="view-table"]').attributes("aria-pressed"),
    ).toBe("true");
  });

  it("elimina desde la Tabla canónica con confirmación y la autoridad del API", async () => {
    route.query = { vista: "tabla" };
    const wrapper = await mountPipeline();
    await wrapper.get('[data-testid="delete-opp-secondary"]').trigger("click");
    await flushPromises();

    expect(mockedDelete).toHaveBeenCalledWith(
      "/api/oportunidades/opp-secondary",
    );
    expect(mockedGet).toHaveBeenCalledWith(
      "/api/oportunidades",
      expect.objectContaining({
        params: expect.objectContaining({ limit: 500 }),
      }),
    );
  });

  it("permite mover una cerrada por drag, selector y formulario, incluyendo Cliente", async () => {
    opportunities.push({
      id: "opp-closed",
      nombre: "Cerrada Acme",
      pipelineId: "pipeline-1",
      stageId: "s8",
      empresaId: "company-1",
      propietarioId: sales.id,
      esPrincipal: false,
      estadoCierre: "ganado",
      importe: 700,
      probabilidad: 100,
      completadoEn: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as any);
    const wrapper = await mountPipeline();
    const card = wrapper.get(
      '[data-testid="opportunity-card"][data-opportunity-id="opp-closed"]',
    );
    expect(card.attributes("draggable")).toBe("true");
    expect(
      card.get('select[aria-label="Mover Cerrada Acme a etapa"]').element
        .disabled,
    ).toBe(false);

    await wrapper.get('[data-testid="edit-opp-closed"]').trigger("click");
    await flushPromises();
    const stageControl = document.body.querySelector(
      '[data-testid="opportunity-form"] [name="stageId"]',
    ) as HTMLSelectElement;
    expect(stageControl.disabled).toBe(false);
    expect(
      Array.from(stageControl.options).map((option) => option.value),
    ).toEqual(expect.arrayContaining(["s1", "s10", "s11"]));
    const close = document.body.querySelector(
      '[aria-label="Cerrar"]',
    ) as HTMLButtonElement;
    close.click();
    await flushPromises();

    const dataTransfer = { setData: vi.fn(), effectAllowed: "" };
    await card.trigger("dragstart", { dataTransfer });
    await wrapper
      .get('[data-stage="s1"] .space-y-1\\.5')
      .trigger("drop", { dataTransfer });
    await flushPromises();
    expect(mockedPut).toHaveBeenCalledWith(
      "/api/oportunidades/opp-closed",
      expect.objectContaining({ stageId: "s1" }),
    );

    await card.trigger("dragstart", { dataTransfer });
    await wrapper
      .get('[data-stage="s10"] .space-y-1\\.5')
      .trigger("drop", { dataTransfer });
    await flushPromises();
    expect(mockedPut).toHaveBeenCalledWith(
      "/api/oportunidades/opp-closed",
      expect.objectContaining({ stageId: "s10" }),
    );
  });

  it("reabre una oportunidad cerrada mediante la misma transición T010", async () => {
    opportunities.push({
      id: "opp-closed",
      nombre: "Cerrada Acme",
      pipelineId: "pipeline-1",
      stageId: "s8",
      empresaId: "company-1",
      propietarioId: sales.id,
      esPrincipal: false,
      estadoCierre: "ganado",
      importe: 700,
      probabilidad: 100,
      completadoEn: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as any);
    route.query = { vista: "tabla" };
    const wrapper = await mountPipeline();
    await wrapper.get('[data-testid="reopen-opp-closed"]').trigger("click");
    await flushPromises();

    expect(mockedPut).toHaveBeenCalledWith("/api/oportunidades/opp-closed", {
      stageId: "s1",
    });
  });

  it("abre por query el formulario comercial completo en la vista Tabla legacy", async () => {
    route.query = {
      vista: "tabla",
      empresaId: "company-1",
      contactoId: "contact-1",
      crear: "1",
    };
    const wrapper = await mountPipeline();
    expect(wrapper.find('[data-testid="opportunity-table"]').exists()).toBe(
      true,
    );

    const form = document.body.querySelector(
      '[data-testid="opportunity-form"]',
    ) as HTMLFormElement | null;
    expect(form).not.toBeNull();
    const control = (name: string) => {
      const element = form!.querySelector(`[name="${name}"]`) as
        HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null;
      expect(element, `control ${name}`).not.toBeNull();
      return element!;
    };
    expect(control("empresaId").value).toBe("company-1");
    expect(control("contactoId").value).toBe("contact-1");
    expect(control("propietarioId").value).toBe(admin.id);
    expect(control("pipelineId").value).toBe("pipeline-1");
    expect(control("stageId").value).toBe("s1");
    expect(
      Array.from((control("contactoId") as HTMLSelectElement).options).some(
        (option) => option.value === "contact-1",
      ),
    ).toBe(true);

    control("nombre").value = "Alta unificada";
    control("nombre").dispatchEvent(new Event("input", { bubbles: true }));
    control("importe").value = "1200";
    control("importe").dispatchEvent(new Event("input", { bubbles: true }));
    (control("esPrincipal") as HTMLInputElement).checked = true;
    control("esPrincipal").dispatchEvent(
      new Event("change", { bubbles: true }),
    );
    await nextTick();
    form!.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
    await flushPromises();

    expect(mockedPost).toHaveBeenCalledWith(
      "/api/oportunidades",
      expect.objectContaining({
        nombre: "Alta unificada",
        empresaId: "company-1",
        contactoId: "contact-1",
        propietarioId: admin.id,
        esPrincipal: true,
        importe: 1200,
        pipelineId: "pipeline-1",
        stageId: "s1",
      }),
    );
  });

  it("reintenta como secundaria cuando la empresa ya tiene principal", async () => {
    route.query = { vista: "tabla", empresaId: "company-1", crear: "1" };
    let firstAttempt = true;
    const originalPost = mockedPost.getMockImplementation();
    mockedPost.mockImplementation((url: string, payload?: any) => {
      if (url === "/api/oportunidades") {
        if (firstAttempt) {
          firstAttempt = false;
          return Promise.reject({
            response: {
              data: {
                code: "PRINCIPAL_CONFLICT",
                error: "Ya existe una oportunidad principal abierta",
              },
            },
          });
        }
        return Promise.resolve({
          data: { id: "opp-new-secondary", ...payload },
        });
      }
      return originalPost?.(url, payload);
    });
    const wrapper = await mountPipeline();
    const form = document.body.querySelector(
      '[data-testid="opportunity-form"]',
    ) as HTMLFormElement;
    const control = (name: string) =>
      form.querySelector(`[name="${name}"]`) as HTMLInputElement;
    control("nombre").value = "Oportunidad secundaria";
    control("nombre").dispatchEvent(new Event("input", { bubbles: true }));
    form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
    await flushPromises();

    const calls = mockedPost.mock.calls.filter(
      (args: any[]) => args[0] === "/api/oportunidades",
    );
    expect(calls).toHaveLength(2);
    expect(calls[0][1]).toMatchObject({ esPrincipal: true });
    expect(calls[1][1]).toMatchObject({ esPrincipal: false });
    expect(calls[1][1]).toMatchObject({ nombre: "Oportunidad secundaria" });
    const toasts = estadoToasts.items.value.map((item: any) => item.texto);
    expect(toasts.join(" ")).toContain("se guardó como secundaria");
    expect(wrapper.find('[data-testid="opportunity-form"]').exists()).toBe(
      false,
    );
  });
});
