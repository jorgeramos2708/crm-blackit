import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import axios from "axios";
import SettingsAttendance from "./SettingsAttendance.vue";
import { estadoConfirm } from "../../utils/confirm";

vi.mock("axios", () => ({
  default: {
    get: vi.fn(),
    put: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
  },
}));

const mockedGet = axios.get as unknown as ReturnType<typeof vi.fn>;
const mockedPut = axios.put as unknown as ReturnType<typeof vi.fn>;
const mockedPost = axios.post as unknown as ReturnType<typeof vi.fn>;
const mockedDelete = axios.delete as unknown as ReturnType<typeof vi.fn>;
const users = [
  { id: "u1", name: "Cuenta Uno", activo: true },
  { id: "u2", name: "Cuenta Dos", activo: true },
];

async function mountSettings() {
  const wrapper = mount(SettingsAttendance, {
    props: { usuarios: users },
  });
  await flushPromises();
  return wrapper;
}

describe("Configuración de asistencia", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedGet.mockImplementation((url: string) => {
      if (url === "/api/asistencia/profiles") {
        return Promise.resolve({
          data: {
            tenant: { nombre: "BLACKit", subdominio: "blackit" },
            items: [
              {
                userId: "u1",
                displayName: "Empleado Uno",
                normalizedName: "empleado uno",
                activo: true,
              },
            ],
          },
        });
      }
      return Promise.resolve({
        data: [{ id: "d1", nombre: "Recepción", activo: true }],
      });
    });
    mockedPut.mockResolvedValue({ data: {} });
    mockedPost.mockResolvedValue({ data: { id: "d2", nombre: "Oficina" } });
    mockedDelete.mockResolvedValue({ data: { ok: true } });
  });

  it("guarda nombres y permite abrir el checador del tenant", async () => {
    const wrapper = await mountSettings();
    expect(wrapper.get('[data-testid="profile-name-u1"]').element.value).toBe(
      "Empleado Uno",
    );
    expect(wrapper.get('[data-testid="open-kiosk"]').attributes("href")).toBe(
      "/asistencia/blackit",
    );

    await wrapper
      .get('[data-testid="profile-name-u2"]')
      .setValue("Empleado Dos");
    await wrapper.get('[data-testid="save-profile-u2"]').trigger("click");
    await flushPromises();
    expect(mockedPut).toHaveBeenCalledWith("/api/asistencia/profiles/u2", {
      displayName: "Empleado Dos",
      activo: true,
    });
  });

  it("vincula un kiosko nuevo y revoca uno existente con confirmación", async () => {
    const wrapper = await mountSettings();
    await wrapper.get('[data-testid="new-device-name"]').setValue("Oficina");
    await wrapper.get("form").trigger("submit.prevent");
    await flushPromises();
    expect(mockedPost).toHaveBeenCalledWith("/api/asistencia/devices", {
      nombre: "Oficina",
    });

    await wrapper.get('[data-testid="revoke-device-d1"]').trigger("click");
    expect(mockedDelete).not.toHaveBeenCalled();
    expect(estadoConfirm.visible.value).toBe(true);
    estadoConfirm.responder(true);
    await flushPromises();
    expect(mockedDelete).toHaveBeenCalledWith("/api/asistencia/devices/d1");
  });
});
