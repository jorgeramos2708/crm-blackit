import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { nextTick } from "vue";

const route = { query: {} as Record<string, string> };
vi.mock("vue-router", async (importOriginal) => ({
  ...(await importOriginal()),
  useRoute: () => route,
}));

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
import Contactos from "./Contactos.vue";
import { useAuthStore } from "../stores/auth";
import { estadoToasts } from "../utils/toast";

const mockedGet = axios.get as unknown as ReturnType<typeof vi.fn>;
const mockedPost = axios.post as unknown as ReturnType<typeof vi.fn>;
const mockedPut = axios.put as unknown as ReturnType<typeof vi.fn>;

const admin = {
  id: "admin-1",
  name: "Admin Actor",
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
  managerId: admin.id,
};
const inactive = {
  id: "inactive-1",
  name: "Inactivo",
  email: "inactive@test.local",
  role: "ventas",
  activo: false,
};
const users = [admin, sales, inactive];
const companies = [
  { id: "company-1", nombre: "Acme", propietarioId: sales.id },
  { id: "company-2", nombre: "Globex", propietarioId: admin.id },
];
const filas = [
  {
    id: "contact-1",
    nombre: "Ana López",
    email: "ana@acme.com",
    telefono: "+525500000000",
    empresaId: companies[0].id,
    empresa: "Acme",
    cargo: "CTO",
    propietarioId: sales.id,
  },
];

function actorFor(role: string) {
  return {
    ...admin,
    id: `${role}-1`,
    name: `${role} actor`,
    email: `${role}@test.local`,
    role,
  };
}

function mockApi(
  lista: unknown[],
  companyList: unknown[],
  userList: unknown[],
) {
  mockedGet.mockImplementation((url: string) => {
    if (url === "/api/contactos") {
      return Promise.resolve({ data: { data: lista, total: lista.length } });
    }
    if (url === "/api/companies") {
      return Promise.resolve({
        data: { data: companyList, total: companyList.length },
      });
    }
    if (url === "/api/users") return Promise.resolve({ data: userList });
    return Promise.resolve({ data: {} });
  });
}

function control(name: string): HTMLInputElement | HTMLSelectElement {
  const element = document.body.querySelector(`[name="${name}"]`);
  expect(element, `control ${name}`).not.toBeNull();
  return element as HTMLInputElement | HTMLSelectElement;
}

async function setControl(name: string, value: string) {
  const element = control(name);
  element.value = value;
  element.dispatchEvent(
    new Event(element.tagName === "SELECT" ? "change" : "input", {
      bubbles: true,
    }),
  );
  await nextTick();
}

async function fillRequired() {
  await setControl("nombre", "Contacto Nuevo");
  await setControl("cargo", "Director de TI");
  await setControl("empresaId", companies[0].id);
  await setControl("email", "nuevo@acme.com");
  await setControl("telefono", "+52 55 1234 5678");
}

async function submitForm() {
  const form = document.body.querySelector(
    '[data-testid="contacto-form"]',
  ) as HTMLFormElement | null;
  expect(form).not.toBeNull();
  form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await flushPromises();
}

async function openNew() {
  const button = Array.from(document.body.querySelectorAll("button")).find(
    (item) => item.getAttribute("title") === "Nuevo Contacto",
  );
  expect(button).toBeDefined();
  button!.click();
  await flushPromises();
}

describe("Contactos", () => {
  let mounted: any = null;

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    route.query = {};
    estadoToasts.items.value = [];
    mockedPost.mockResolvedValue({ data: { id: "new-contact" } });
    mockedPut.mockResolvedValue({ data: { id: "contact-1" } });
  });

  afterEach(() => {
    mounted?.unmount();
    mounted = null;
    document.body.innerHTML = "";
  });

  function mountContactos({
    user = admin,
    lista = filas,
    companyList = companies,
    userList = users,
  }: {
    user?: Record<string, unknown>;
    lista?: unknown[];
    companyList?: unknown[];
    userList?: unknown[];
  } = {}) {
    const auth = useAuthStore();
    auth.user = user;
    mockApi(lista, companyList, userList);
    mounted = mount(Contactos, {
      global: { stubs: { CustomFields: true, VistasGuardadas: true } },
      attachTo: document.body,
    });
    return mounted;
  }

  it("lista los contactos y el nombre del propietario", async () => {
    const w = mountContactos();
    await flushPromises();
    expect(w.text()).toContain("Ana López");
    expect(w.text()).toContain("ana@acme.com");
    expect(w.text()).toContain("Venta Uno");
  });

  it("muestra estado vacío sin contactos", async () => {
    const w = mountContactos({ lista: [] });
    await flushPromises();
    expect(w.text()).toContain("Crea el primero");
  });

  it("rechaza altas incompletas sin llamar al API", async () => {
    mountContactos({ lista: [] });
    await flushPromises();
    await openNew();
    await fillRequired();

    for (const [field, value] of [
      ["nombre", "Contacto Nuevo"],
      ["cargo", "Director de TI"],
      ["empresaId", companies[0].id],
      ["email", "nuevo@acme.com"],
      ["telefono", "+52 55 1234 5678"],
      ["propietarioId", admin.id],
    ] as const) {
      await setControl(field, "");
      await submitForm();
      expect(mockedPost, field).not.toHaveBeenCalled();
      await setControl(field, value);
    }
  });

  it("crea con owner del actor, empresa relacional y complementarios", async () => {
    mountContactos({ lista: [] });
    await flushPromises();
    await openNew();

    expect(control("propietarioId").value).toBe(admin.id);
    expect(document.body.textContent).toContain("Ubicación trabajo");
    expect(document.body.querySelector('input[name="empresa"]')).toBeNull();
    await fillRequired();
    await setControl("rol", "Fundador");
    await setControl("ubicacion", "Monterrey, NL");
    await setControl("tipo", "tomador_decision");
    await submitForm();

    expect(mockedPost).toHaveBeenCalledWith(
      "/api/contactos",
      expect.objectContaining({
        nombre: "Contacto Nuevo",
        cargo: "Director de TI",
        empresaId: companies[0].id,
        email: "nuevo@acme.com",
        telefono: "+52 55 1234 5678",
        propietarioId: admin.id,
        rol: "Fundador",
        ubicacion: "Monterrey, NL",
        tipo: "tomador_decision",
      }),
    );
    expect(mockedPost.mock.calls[0][1]).not.toHaveProperty("empresa");
  });

  it.each(["superadmin", "admin", "gerencial"])(
    "%s asigna solo usuarios activos devueltos por /api/users",
    async (role) => {
      const actor = actorFor(role);
      const scopedUsers = [{ ...actor }, sales, inactive];
      mountContactos({ user: actor, lista: [], userList: scopedUsers });
      await flushPromises();
      await openNew();

      const owner = control("propietarioId") as HTMLSelectElement;
      expect(owner.disabled).toBe(false);
      expect(owner.value).toBe(actor.id);
      expect(owner.textContent).toContain(sales.name);
      expect(owner.textContent).not.toContain(inactive.name);
      await fillRequired();
      await setControl("propietarioId", sales.id);
      await submitForm();
      expect(mockedPost).toHaveBeenCalledWith(
        "/api/contactos",
        expect.objectContaining({ propietarioId: sales.id }),
      );
    },
  );

  it("Ventas conserva su propio owner, sin catálogo ni reasignación", async () => {
    const salesActor = actorFor("ventas");
    mountContactos({ user: salesActor, lista: [] });
    await flushPromises();
    await openNew();

    const owner = control("propietarioId") as HTMLSelectElement;
    expect(mockedGet).not.toHaveBeenCalledWith("/api/users");
    expect(owner.disabled).toBe(true);
    expect(owner.value).toBe(salesActor.id);
    expect(
      Array.from(owner.options)
        .filter((option) => option.value)
        .map((option) => option.value),
    ).toEqual([salesActor.id]);
    await fillRequired();
    await submitForm();
    expect(mockedPost).toHaveBeenCalledWith(
      "/api/contactos",
      expect.objectContaining({ propietarioId: salesActor.id }),
    );
    expect(document.body.querySelector('button[title="Eliminar"]')).toBeNull();
  });

  it("Admon no ve acciones de edición", async () => {
    mountContactos({ user: actorFor("admon") });
    await flushPromises();
    expect(
      document.body.querySelector('button[title="Nuevo Contacto"]'),
    ).toBeNull();
    expect(document.body.querySelector('button[title="Editar"]')).toBeNull();
    expect(document.body.querySelector('button[title="Eliminar"]')).toBeNull();
    const commentButton = document.body.querySelector(
      '[data-testid="comments-contact-1"]',
    ) as HTMLButtonElement | null;
    expect(commentButton).not.toBeNull();
    commentButton!.click();
    await flushPromises();
    expect(
      document.body.querySelector('[data-testid="entity-comments"]'),
    ).not.toBeNull();
    expect(mockedGet).not.toHaveBeenCalledWith("/api/users");
  });

  it("permite completar un legado pero no limpiar obligatorios", async () => {
    const legacy = {
      ...filas[0],
      id: "legacy-1",
      nombre: "Legado",
      cargo: "",
      empresaId: null,
      email: "",
      telefono: "",
      propietarioId: null,
    };
    mountContactos({ lista: [legacy] });
    await flushPromises();
    const edit = document.body.querySelector(
      'button[title="Editar"]',
    ) as HTMLButtonElement | null;
    expect(edit).not.toBeNull();
    edit!.click();
    await flushPromises();

    expect(control("propietarioId").value).toBe(admin.id);
    await setControl("nombre", "");
    await submitForm();
    expect(mockedPut).not.toHaveBeenCalled();

    await fillRequired();
    await submitForm();
    expect(mockedPut).toHaveBeenCalledWith(
      "/api/contactos/legacy-1",
      expect.objectContaining({
        nombre: "Contacto Nuevo",
        cargo: "Director de TI",
        empresaId: companies[0].id,
        email: "nuevo@acme.com",
        telefono: "+52 55 1234 5678",
        propietarioId: admin.id,
      }),
    );
  });

  it("Cancelar cierra el modal sin congelar la UI", async () => {
    mountContactos({ lista: [] });
    await flushPromises();
    await openNew();
    const cancelar = Array.from(document.body.querySelectorAll("button")).find(
      (button) => button.textContent === "Cancelar",
    );
    expect(cancelar).toBeDefined();
    cancelar!.click();
    await flushPromises();
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(document.body.querySelector(".modal-shell")).toBeNull();
  });

  it("abre el alta precargada desde la ficha 360° de empresa", async () => {
    route.query = { empresaId: companies[0].id, crear: "1" };
    mountContactos({ lista: [] });
    await flushPromises();
    expect(
      document.body.querySelector('[data-testid="contacto-form"]'),
    ).not.toBeNull();
    expect(control("empresaId").value).toBe(companies[0].id);
    expect(control("propietarioId").value).toBe(admin.id);
  });
});
