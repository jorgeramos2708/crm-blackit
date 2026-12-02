import { beforeEach, describe, expect, it, vi } from "vitest";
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

vi.mock("vue-router", async (importOriginal) => ({
  ...(await importOriginal()),
  useRoute: () => ({ path: "/settings", query: {} }),
}));

import axios from "axios";
import Settings from "./Settings.vue";
import { useAuthStore } from "../stores/auth";
import { estadoConfirm } from "../utils/confirm";

const mockedGet = axios.get as unknown as ReturnType<typeof vi.fn>;
const mockedPost = axios.post as unknown as ReturnType<typeof vi.fn>;
const mockedPut = axios.put as unknown as ReturnType<typeof vi.fn>;
const mockedDelete = axios.delete as unknown as ReturnType<typeof vi.fn>;

const root = {
  id: "root",
  email: "root@test.local",
  name: "Root",
  role: "superadmin",
  activo: true,
  managerId: null,
};
const managerA = {
  id: "manager-a",
  email: "manager-a@test.local",
  name: "Manager A",
  role: "gerencial",
  activo: true,
  managerId: "root",
};
const branchA = {
  id: "branch-a",
  email: "branch-a@test.local",
  name: "Branch A",
  role: "gerencial",
  activo: true,
  managerId: "manager-a",
};
const salesA = {
  id: "sales-a",
  email: "sales-a@test.local",
  name: "Sales A",
  role: "ventas",
  activo: true,
  managerId: "branch-a",
};
const managerB = {
  id: "manager-b",
  email: "manager-b@test.local",
  name: "Manager B",
  role: "gerencial",
  activo: true,
  managerId: "root",
};
const salesB = {
  id: "sales-b",
  email: "sales-b@test.local",
  name: "Sales B",
  role: "ventas",
  activo: true,
  managerId: "manager-b",
};
const inactive = {
  id: "inactive",
  email: "inactive@test.local",
  name: "Inactive",
  role: "gerencial",
  activo: false,
  managerId: "root",
};

let users: any[];

function mockApi() {
  mockedGet.mockImplementation((url: string) => {
    if (url === "/api/users") return Promise.resolve({ data: users });
    if (["/api/api-tokens", "/api/equipos", "/api/pipelines"].includes(url)) {
      return Promise.resolve({ data: [] });
    }
    if (url.startsWith("/api/pipeline-stages?")) {
      return Promise.resolve({ data: [] });
    }
    if (url === "/api/webhooks") {
      return Promise.resolve({ data: { endpoints: [], eventos: [] } });
    }
    if (url === "/api/ajustes/marca") {
      return Promise.resolve({ data: { tema: {} } });
    }
    if (url === "/api/asistencia/profiles") {
      return Promise.resolve({
        data: {
          tenant: { nombre: "BLACKit", subdominio: "blackit" },
          items: [],
        },
      });
    }
    if (url === "/api/asistencia/devices") {
      return Promise.resolve({ data: [] });
    }
    if (url.endsWith("/status")) {
      return Promise.resolve({ data: { connected: false } });
    }
    if (url.endsWith("/config")) {
      return Promise.resolve({ data: { configured: false } });
    }
    return Promise.resolve({ data: {} });
  });
  mockedPost.mockResolvedValue({ data: {} });
  mockedPut.mockResolvedValue({ data: {} });
  mockedDelete.mockResolvedValue({ data: { ok: true } });
}

async function mountSettings(actor: any) {
  setActivePinia(createPinia());
  const auth = useAuthStore();
  auth.user = actor;
  const wrapper = mount(Settings, {
    attachTo: document.body,
    global: {
      stubs: {
        Icon: true,
        RouterLink: { template: "<a><slot /></a>" },
        Modal: {
          props: ["open"],
          template:
            '<div v-if="open" data-testid="modal"><slot name="title" /><slot /></div>',
        },
      },
    },
  });
  await flushPromises();
  return wrapper;
}

async function openNewUser(wrapper: any) {
  await wrapper.get('[data-testid="add-user"]').trigger("click");
  await flushPromises();
}

function roleValues(wrapper: any) {
  return wrapper
    .get('[aria-label="Rol"]')
    .findAll("option")
    .map((option: any) => option.attributes("value"));
}

function managerValues(wrapper: any) {
  return wrapper
    .get('[aria-label="Jefe directo"]')
    .findAll("option")
    .map((option: any) => option.attributes("value"));
}

describe("Settings / Usuarios", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    users = [root, managerA, branchA, salesA, managerB, salesB, inactive];
    mockApi();
    document.body.innerHTML = "";
  });

  it("SuperAdmin puede elegir exactamente los cinco perfiles", async () => {
    const wrapper = await mountSettings(root);
    await openNewUser(wrapper);

    expect(roleValues(wrapper)).toEqual([
      "superadmin",
      "admin",
      "gerencial",
      "ventas",
      "admon",
    ]);
  });

  it("Admin solo puede elegir gerencial, ventas y admon", async () => {
    const wrapper = await mountSettings({ ...root, role: "admin" });
    await openNewUser(wrapper);

    expect(roleValues(wrapper)).toEqual(["gerencial", "ventas", "admon"]);
  });

  it("Gerencial solo crea ventas bajo sí mismo", async () => {
    const scopedUsers = [managerA, branchA, salesA];
    users = scopedUsers;
    const wrapper = await mountSettings(managerA);
    await openNewUser(wrapper);

    expect(roleValues(wrapper)).toEqual(["ventas"]);
    expect(managerValues(wrapper)).toEqual(["manager-a"]);
    expect(
      wrapper.get('[aria-label="Jefe directo"]').attributes(),
    ).toHaveProperty("disabled");

    await wrapper.get('input[name="name"]').setValue("Nuevo");
    await wrapper.get('input[name="email"]').setValue("nuevo@test.local");
    await wrapper.get('input[name="password"]').setValue("Test1234!");
    await wrapper.get('[data-testid="user-form"]').trigger("submit.prevent");

    expect(mockedPost).toHaveBeenCalledWith(
      "/api/users",
      expect.objectContaining({ role: "ventas", managerId: "manager-a" }),
    );
  });

  it("renderiza dos ramas y descendientes como árbol recursivo", async () => {
    const wrapper = await mountSettings({ ...root, role: "admin" });

    const tree = wrapper.get('[data-testid="user-tree"]');
    const firstBranch = tree.get('[data-user-id="manager-a"]');
    const secondBranch = tree.get('[data-user-id="manager-b"]');
    expect(firstBranch.get('[data-user-id="branch-a"]').exists()).toBe(true);
    expect(firstBranch.get('[data-user-id="sales-a"]').exists()).toBe(true);
    expect(firstBranch.find('[data-user-id="sales-b"]').exists()).toBe(false);
    expect(secondBranch.get('[data-user-id="sales-b"]').exists()).toBe(true);
  });

  it("matriz de permisos usa Ver, Editar y Ejecutar con ayuda contextual", async () => {
    users = [root, salesA];
    const wrapper = await mountSettings(root);
    await wrapper.get('[data-testid="permissions-sales-a"]').trigger("click");
    await flushPromises();

    for (const [key, label, help] of [
      ["r", "Ver", "consultar"],
      ["w", "Editar", "crear y modificar"],
      ["x", "Ejecutar", "eliminar registros"],
    ]) {
      expect(
        wrapper.get(`[data-testid="permission-label-${key}"]`).text(),
      ).toBe(label);
      expect(
        wrapper
          .get(`[data-testid="permission-info-${key}"]`)
          .attributes("title"),
      ).toContain(help);
    }
    expect(wrapper.get('[aria-label="contactos: Ver"]').exists()).toBe(true);
    expect(wrapper.get('[aria-label="contactos: Editar"]').exists()).toBe(true);
    expect(wrapper.get('[aria-label="contactos: Ejecutar"]').exists()).toBe(
      true,
    );
  });

  it("conserva cuatro ranuras de acciones alineadas aunque falte un botón", async () => {
    users = [root, salesA];
    const wrapper = await mountSettings(root);

    for (const id of ["root", "sales-a"]) {
      const actions = wrapper.get(`[data-testid="actions-${id}"]`);
      expect(actions.classes()).toContain("grid");
      for (const slot of ["permissions", "edit", "toggle", "delete"]) {
        expect(
          actions.find(`[data-action-slot="${slot}"]`).exists(),
          `${id}: ${slot}`,
        ).toBe(true);
      }
    }
  });

  it("ofrece solo jefes activos y elegibles y reasigna antes de desactivar", async () => {
    const wrapper = await mountSettings({ ...root, role: "admin" });
    await wrapper.get('[data-testid="edit-manager-a"]').trigger("click");
    await flushPromises();

    expect(managerValues(wrapper)).toEqual([
      "",
      "root",
      "manager-b",
      "sales-b",
    ]);

    await wrapper.get('[data-testid="user-active"]').setValue(false);
    const reassignment = wrapper.get('[aria-label="Reasignar subordinados a"]');
    expect(reassignment.attributes()).toHaveProperty("required");
    await reassignment.setValue("manager-b");
    await wrapper.get('[data-testid="user-form"]').trigger("submit.prevent");

    expect(mockedPut).toHaveBeenCalledTimes(1);
    expect(mockedPut).toHaveBeenCalledWith(
      "/api/users/manager-a",
      expect.objectContaining({
        activo: false,
        reassignSubordinatesTo: "manager-b",
      }),
    );
  });

  it("ofrece desactivar y eliminar como acciones distintas", async () => {
    users = [root, salesA];
    const wrapper = await mountSettings(root);

    expect(wrapper.get('[data-testid="toggle-sales-a"]').text()).toContain(
      "Desactivar",
    );
    expect(wrapper.find('[data-testid="delete-root"]').exists()).toBe(false);
    await wrapper.get('[data-testid="delete-sales-a"]').trigger("click");
    expect(mockedDelete).not.toHaveBeenCalled();
    expect(estadoConfirm.visible.value).toBe(true);
    estadoConfirm.responder(true);
    await flushPromises();

    expect(mockedPut).not.toHaveBeenCalled();
    expect(mockedDelete).toHaveBeenCalledWith("/api/users/sales-a");
    expect(
      mockedGet.mock.calls.filter(([url]) => url === "/api/users"),
    ).toHaveLength(2);
  });

  it("Admin no muestra acciones de edición sobre SuperAdmin", async () => {
    const wrapper = await mountSettings({
      id: "admin",
      email: "admin@test.local",
      name: "Admin",
      role: "admin",
      managerId: null,
    });

    expect(wrapper.find('[data-testid="edit-root"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="toggle-root"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="delete-root"]').exists()).toBe(false);
  });

  it("Admin no recibe admin/superadmin como opciones al editar otro Admin", async () => {
    const adminTarget = { ...root, id: "admin-target", role: "admin" };
    users = [adminTarget, managerA, salesA];
    const wrapper = await mountSettings({
      id: "admin",
      email: "admin@test.local",
      name: "Admin",
      role: "admin",
      managerId: null,
    });
    await wrapper.get('[data-testid="edit-admin-target"]').trigger("click");
    await flushPromises();

    expect(wrapper.find('[aria-label="Rol"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="role-readonly"]').text()).toBe("admin");
  });

  it.each(["ventas", "admon"])(
    "%s no ve gestión ni consulta usuarios",
    async (role) => {
      const wrapper = await mountSettings({
        id: role,
        email: `${role}@test.local`,
        name: role,
        role,
        managerId: "manager-a",
      });

      expect(wrapper.find('[data-testid="settings-users"]').exists()).toBe(
        false,
      );
      expect(mockedGet).not.toHaveBeenCalledWith("/api/users");
    },
  );

  it.each(["admin", "superadmin"])(
    "%s ve la configuración de pipelines y etapas",
    async (role) => {
      const wrapper = await mountSettings({ ...root, role });
      expect(wrapper.find('[data-testid="settings-pipelines"]').exists()).toBe(
        true,
      );
    },
  );

  it.each(["admin", "superadmin"])(
    "%s puede configurar asistencia",
    async (role) => {
      const wrapper = await mountSettings({ ...root, role });
      expect(wrapper.find('[data-testid="settings-attendance"]').exists()).toBe(
        true,
      );
    },
  );

  it.each(["gerencial", "ventas", "admon"])(
    "%s no puede configurar asistencia",
    async (role) => {
      const wrapper = await mountSettings({ ...root, role });
      expect(wrapper.find('[data-testid="settings-attendance"]').exists()).toBe(
        false,
      );
    },
  );

  it.each(["gerencial", "ventas", "admon"])(
    "%s no ve ni consulta la configuración de pipelines",
    async (role) => {
      const wrapper = await mountSettings({ ...root, role });
      expect(wrapper.find('[data-testid="settings-pipelines"]').exists()).toBe(
        false,
      );
      expect(mockedGet).not.toHaveBeenCalledWith("/api/pipelines");
      expect(mockedGet).not.toHaveBeenCalledWith(
        expect.stringContaining("includeInactive=1"),
      );
    },
  );
});
