import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import axios from "axios";
import AttendanceReports from "./AttendanceReports.vue";
import { useAuthStore } from "../stores/auth";

vi.mock("axios", () => ({
  default: { get: vi.fn(), defaults: { headers: { common: {} } } },
}));

const mockedGet = axios.get as unknown as ReturnType<typeof vi.fn>;
const reportResponse = {
  data: {
    rows: [
      {
        id: "day-1",
        userId: "u1",
        workDate: "2026-11-15",
        displayName: "Empleado Uno",
        entryAt: "2026-11-15T14:00:00.000Z",
        exitAt: "2026-11-15T23:00:00.000Z",
        entryDevice: { id: "d1", nombre: "Recepción" },
        exitDevice: { id: "d1", nombre: "Recepción" },
        estado: "completa",
      },
    ],
    summary: { daysWorked: 1, complete: 1, incomplete: 0, employees: 1 },
    byEmployee: [
      {
        userId: "u1",
        displayName: "Empleado Uno",
        daysWorked: 1,
        complete: 1,
        incomplete: 0,
      },
    ],
    pagination: { page: 1, pageSize: 50, total: 1, pages: 1 },
  },
};

async function mountReports(role = "admin") {
  setActivePinia(createPinia());
  const auth = useAuthStore();
  auth.user = {
    id: role === "ventas" ? "u1" : "admin",
    role,
    name: "Admin",
    email: "admin@test.local",
    permisos: { asistencia: { r: true, w: true, x: true } },
  } as any;
  const wrapper = mount(AttendanceReports, {
    global: { stubs: { Icon: true, Badge: true, EmptyState: true } },
  });
  await flushPromises();
  return wrapper;
}

describe("Reportes de asistencia", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedGet.mockImplementation((url: string) => {
      if (url === "/api/asistencia/reportes/filtros") {
        return Promise.resolve({
          data: {
            employees: [
              { userId: "u1", displayName: "Empleado Uno" },
              { userId: "u2", displayName: "Empleado Dos" },
            ],
            devices: [{ id: "d1", nombre: "Recepción" }],
          },
        });
      }
      if (url === "/api/asistencia/reportes/export") {
        return Promise.resolve({ data: new Blob(["csv"]) });
      }
      return Promise.resolve(reportResponse);
    });
    Object.assign(URL, {
      createObjectURL: vi.fn(() => "blob:attendance"),
      revokeObjectURL: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });

  it("muestra días trabajados, resumen y exporta los mismos filtros", async () => {
    const wrapper = await mountReports();
    expect(wrapper.text()).toContain("Empleado Uno");
    expect(wrapper.text()).toContain("Días trabajados");
    expect(wrapper.text()).not.toContain("Horas trabajadas");

    await wrapper.get('[data-testid="filter-user"]').setValue("u2");
    await wrapper.get('[data-testid="filter-device"]').setValue("d1");
    await wrapper.get('[data-testid="filter-status"]').setValue("sin_salida");
    await wrapper.get('[data-testid="apply-filters"]').trigger("click");
    await flushPromises();
    const reportCall = mockedGet.mock.calls
      .filter(([url]) => url === "/api/asistencia/reportes")
      .at(-1);
    expect(reportCall[1].params).toMatchObject({
      userId: "u2",
      deviceId: "d1",
      estado: "sin_salida",
      page: 1,
    });

    await wrapper.get('[data-testid="export-csv"]').trigger("click");
    await flushPromises();
    const exportCall = mockedGet.mock.calls.find(
      ([url]) => url === "/api/asistencia/reportes/export",
    );
    expect(exportCall[1]).toMatchObject({ responseType: "blob" });
    expect(exportCall[1].params).toMatchObject({
      userId: "u2",
      deviceId: "d1",
      estado: "sin_salida",
    });
    expect(URL.createObjectURL).toHaveBeenCalled();

    await wrapper.get('[data-testid="tab-summary"]').trigger("click");
    expect(wrapper.get('[data-testid="employee-summary"]').text()).toContain(
      "Empleado Uno",
    );
  });

  it("Ventas consulta únicamente su propio usuario y no ve el selector", async () => {
    const wrapper = await mountReports("ventas");
    expect(wrapper.find('[data-testid="filter-user"]').exists()).toBe(false);
    const reportCall = mockedGet.mock.calls.find(
      ([url]) => url === "/api/asistencia/reportes",
    );
    expect(reportCall[1].params.userId).toBe("u1");
  });
});
