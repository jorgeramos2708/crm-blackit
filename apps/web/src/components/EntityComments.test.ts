import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";

vi.mock("axios", () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    defaults: { withCredentials: true, baseURL: "", headers: { common: {} } },
  },
}));

import axios from "axios";
import EntityComments from "./EntityComments.vue";
import { useAuthStore } from "../stores/auth";

const mockedGet = axios.get as unknown as ReturnType<typeof vi.fn>;
const mockedPost = axios.post as unknown as ReturnType<typeof vi.fn>;
const comment = {
  id: "activity-1",
  tipo: "nota",
  titulo: "Comentario",
  descripcion: "Revisar condiciones comerciales",
  entityType: "contacto",
  entityId: "contact-1",
  userId: "admon-1",
  autorNombre: "Admon Actor",
  autorEmail: "admon@test.local",
  createdAt: "2026-11-27T12:00:00.000Z",
};

describe("EntityComments", () => {
  let mounted: any = null;

  beforeEach(() => {
    setActivePinia(createPinia());
    useAuthStore().user = {
      id: "admon-1",
      name: "Admon Actor",
      email: "admon@test.local",
      role: "admon",
    } as any;
    vi.clearAllMocks();
    mockedGet.mockResolvedValue({ data: { data: [comment], total: 1 } });
    mockedPost.mockResolvedValue({ data: comment });
  });

  afterEach(() => {
    mounted?.unmount();
    mounted = null;
  });

  function mountComments() {
    mounted = mount(EntityComments, {
      props: {
        entityType: "contacto",
        entityId: "contact-1",
        entityLabel: "Ana López",
      },
    });
    return mounted;
  }

  it("lista autor, fecha y entidad y crea una actividad vinculada sin acciones de borrado", async () => {
    const wrapper = mountComments();
    await flushPromises();

    expect(mockedGet).toHaveBeenCalledWith("/api/activities", {
      params: { entityType: "contacto", entityId: "contact-1", limit: 100 },
    });
    expect(wrapper.text()).toContain("Revisar condiciones comerciales");
    expect(wrapper.text()).toContain("Admon Actor");
    expect(wrapper.text()).toContain("Contacto · Ana López");
    expect(wrapper.find("time").exists()).toBe(true);
    expect(wrapper.find('[data-testid="delete-comment"]').exists()).toBe(false);

    await wrapper.get('[name="comentario"]').setValue("Aceptado por dirección");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(mockedPost).toHaveBeenCalledWith("/api/activities", {
      titulo: "Comentario",
      descripcion: "Aceptado por dirección",
      entityType: "contacto",
      entityId: "contact-1",
    });
    expect(mockedGet).toHaveBeenCalledTimes(2);
  });

  it("valida texto vacío y muestra errores de carga y guardado", async () => {
    mockedGet.mockRejectedValueOnce({
      response: { data: { error: "Sin acceso a la entidad" } },
    });
    const wrapper = mountComments();
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain(
      "Sin acceso a la entidad",
    );

    await wrapper.get("form").trigger("submit");
    expect(mockedPost).not.toHaveBeenCalled();
    expect(wrapper.get('[role="alert"]').text()).toContain(
      "Escribe un comentario",
    );

    await wrapper.get('[name="comentario"]').setValue("Nuevo comentario");
    mockedPost.mockRejectedValueOnce({
      response: { data: { error: "Entidad no encontrada" } },
    });
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain(
      "Entidad no encontrada",
    );
  });
});
