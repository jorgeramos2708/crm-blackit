import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import axios from "axios";
import AttendanceKiosk from "./AttendanceKiosk.vue";

vi.mock("axios", () => ({
  default: { get: vi.fn(), post: vi.fn() },
}));
vi.mock("vue-router", () => ({
  useRoute: () => ({ params: { empresa: "blackit" } }),
}));
vi.mock("../utils/marca", () => ({
  marca: { value: { logo: "", nombre: "BLACKit!" } },
  loadMarca: vi.fn(),
}));

const mockedGet = axios.get as unknown as ReturnType<typeof vi.fn>;
const mockedPost = axios.post as unknown as ReturnType<typeof vi.fn>;

const authorizedStatus = {
  data: {
    authorized: true,
    device: { id: "device-1", nombre: "Recepción" },
    tenant: { nombre: "BLACKit", subdominio: "blackit" },
  },
};

async function mountKiosk() {
  const wrapper = mount(AttendanceKiosk, {
    global: { stubs: { BrandLogo: true } },
  });
  await flushPromises();
  return wrapper;
}

describe("Checador público", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedGet.mockResolvedValue(authorizedStatus);
    mockedPost.mockResolvedValue({
      data: {
        ok: true,
        action: "entrada",
        occurredAt: "2026-11-30T14:03:15.000Z",
        workDate: "2026-11-30",
        displayName: "José Pérez",
        nextAction: "salida",
      },
    });
  });

  it("registra una entrada usando solo el nombre completo", async () => {
    const wrapper = await mountKiosk();
    expect(mockedGet).toHaveBeenCalledWith(
      "/api/public/attendance/blackit/status",
    );
    await wrapper.get('[data-testid="employee-name"]').setValue("José Pérez");
    await wrapper.get('[data-testid="check-entry"]').trigger("click");
    await flushPromises();

    expect(mockedPost).toHaveBeenCalledWith(
      "/api/public/attendance/blackit/check",
      expect.objectContaining({
        employeeName: "José Pérez",
        action: "entrada",
        requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      }),
    );
    expect(wrapper.get('[data-testid="check-result"]').text()).toContain(
      "Entrada registrada",
    );
    expect(wrapper.get('[data-testid="check-result"]').text()).toContain(
      "José Pérez",
    );
    expect(wrapper.get('[data-testid="next-action"]').text()).toContain(
      "salida",
    );
  });

  it("usa un requestId nuevo para la salida posterior a una entrada", async () => {
    mockedPost
      .mockResolvedValueOnce({
        data: {
          ok: true,
          action: "entrada",
          occurredAt: "2026-11-30T14:03:15.000Z",
          workDate: "2026-11-30",
          displayName: "José Pérez",
          nextAction: "salida",
        },
      })
      .mockResolvedValueOnce({
        data: {
          ok: true,
          action: "salida",
          occurredAt: "2026-11-30T22:03:15.000Z",
          workDate: "2026-11-30",
          displayName: "José Pérez",
          nextAction: null,
        },
      });
    const wrapper = await mountKiosk();
    await wrapper.get('[data-testid="employee-name"]').setValue("José Pérez");
    await wrapper.get('[data-testid="check-entry"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="check-exit"]').trigger("click");
    await flushPromises();

    expect(mockedPost).toHaveBeenCalledTimes(2);
    const entryRequestId = mockedPost.mock.calls[0][1].requestId;
    const exitRequestId = mockedPost.mock.calls[1][1].requestId;
    expect(entryRequestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(exitRequestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(exitRequestId).not.toBe(entryRequestId);
  });

  it("muestra el bloqueo cuando el dispositivo no está autorizado", async () => {
    mockedGet.mockResolvedValue({
      data: {
        authorized: false,
        tenant: { nombre: "BLACKit", subdominio: "blackit" },
      },
    });
    const wrapper = await mountKiosk();
    expect(wrapper.get('[data-testid="device-unauthorized"]').text()).toContain(
      "dispositivo no está autorizado",
    );
    expect(wrapper.find('[data-testid="employee-name"]').exists()).toBe(false);
    expect(mockedPost).not.toHaveBeenCalled();
  });

  it("muestra el error del backend sin crear una segunda petición", async () => {
    mockedPost.mockRejectedValue({
      response: { data: { error: "Ya registraste tu entrada hoy" } },
    });
    const wrapper = await mountKiosk();
    await wrapper.get('[data-testid="employee-name"]').setValue("José Pérez");
    await wrapper.get('[data-testid="check-entry"]').trigger("click");
    await flushPromises();

    expect(wrapper.get('[data-testid="check-error"]').text()).toContain(
      "Ya registraste tu entrada hoy",
    );
    expect(mockedPost).toHaveBeenCalledTimes(1);
  });
});
