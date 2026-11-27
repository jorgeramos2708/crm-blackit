import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";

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
import SettingsPipelines from "./SettingsPipelines.vue";

const get = axios.get as unknown as ReturnType<typeof vi.fn>;
const post = axios.post as unknown as ReturnType<typeof vi.fn>;
const put = axios.put as unknown as ReturnType<typeof vi.fn>;

const pipelines = [
  { id: "p1", nombre: "Principal" },
  { id: "p2", nombre: "Otro" },
];
const nuevo = {
  id: "s1",
  pipelineId: "p1",
  nombre: "Nuevo",
  key: "nuevo",
  outcome: "open",
  orden: 1,
  probabilidad: 10,
  color: "#112233",
  activo: true,
  esInicial: true,
  usageCount: 0,
};
const contactado = {
  id: "s2",
  pipelineId: "p1",
  nombre: "Contactado",
  key: "contactado",
  outcome: "open",
  orden: 2,
  probabilidad: 30,
  color: "#334455",
  activo: true,
  esInicial: false,
  usageCount: 2,
};

function mockApi(stages = [nuevo, contactado]) {
  get.mockImplementation((url: string) => {
    if (url === "/api/pipelines") return Promise.resolve({ data: pipelines });
    if (url === "/api/pipeline-stages?pipelineId=p1&includeInactive=1") {
      return Promise.resolve({ data: stages.map((stage) => ({ ...stage })) });
    }
    return Promise.resolve({ data: [] });
  });
  post.mockImplementation((_url: string, body: any) =>
    Promise.resolve({ data: { id: "new", ...body } }),
  );
  put.mockImplementation((_url: string, body: any) =>
    Promise.resolve({ data: body }),
  );
}

async function mountComponent(stages?: any[]) {
  mockApi(stages);
  const wrapper = mount(SettingsPipelines, {
    global: { stubs: { Icon: true } },
  });
  await flushPromises();
  return wrapper;
}

describe("SettingsPipelines", () => {
  beforeEach(() => vi.clearAllMocks());

  it("crea etapas y edita nombre sin reenviar key/outcome inmutables", async () => {
    const wrapper = await mountComponent();
    await wrapper.get('[data-testid="new-stage-name"]').setValue("Seguimiento");
    await wrapper.get('[data-testid="new-stage-key"]').setValue("seguimiento");
    await wrapper
      .get('[data-testid="new-stage-form"]')
      .trigger("submit.prevent");
    expect(post).toHaveBeenCalledWith(
      "/api/pipeline-stages",
      expect.objectContaining({
        pipelineId: "p1",
        nombre: "Seguimiento",
        key: "seguimiento",
        outcome: "open",
        orden: 3,
      }),
    );

    await wrapper.get('[data-testid="edit-stage-s1"]').trigger("click");
    await wrapper
      .get('[data-testid="stage-name-s1"]')
      .setValue("Nuevo renombrado");
    await wrapper.get('[data-testid="save-stage-s1"]').trigger("click");
    const renameCall = put.mock.calls.find(
      ([url]) => url === "/api/pipeline-stages/s1",
    );
    expect(renameCall?.[1]).toMatchObject({ nombre: "Nuevo renombrado" });
    expect(renameCall?.[1]).not.toHaveProperty("key");
    expect(renameCall?.[1]).not.toHaveProperty("outcome");
    expect(renameCall?.[1]).not.toHaveProperty("orden");
  });

  it("reordena por IDs dentro del pipeline seleccionado", async () => {
    const wrapper = await mountComponent();
    await wrapper.get('[data-testid="move-down-s1"]').trigger("click");
    await flushPromises();
    expect(put).toHaveBeenCalledWith("/api/pipelines/p1/stages/reorder", {
      stageIds: ["s2", "s1"],
    });
  });

  it("exige destino antes de desactivar una etapa en uso", async () => {
    const wrapper = await mountComponent();
    await wrapper.get('[data-testid="toggle-stage-s2"]').trigger("click");
    expect(put).not.toHaveBeenCalledWith(
      "/api/pipeline-stages/s2",
      expect.anything(),
    );
    await wrapper.get('[data-testid="reassign-stage-s2"]').setValue("s1");
    await wrapper
      .get('[data-testid="confirm-toggle-stage-s2"]')
      .trigger("click");
    expect(put).toHaveBeenCalledWith("/api/pipeline-stages/s2", {
      activo: false,
      reassignStageId: "s1",
    });
  });
});
