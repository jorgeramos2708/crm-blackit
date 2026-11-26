import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { nextTick } from "vue";

const route = {
  path: "/negocios",
  query: { empresaId: "company-1", crear: "1" },
};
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
import Negocios from "./Negocios.vue";
import { useAuthStore } from "../stores/auth";

const mockedGet = axios.get as unknown as ReturnType<typeof vi.fn>;
const mockedPost = axios.post as unknown as ReturnType<typeof vi.fn>;
const admin = {
  id: "admin-1",
  name: "Admin",
  email: "admin@test.local",
  role: "admin",
  activo: true,
};
const company = { id: "company-1", nombre: "Acme", propietarioId: admin.id };
const contact = {
  id: "contact-1",
  nombre: "Ana",
  empresaId: company.id,
  propietarioId: admin.id,
};

describe("Negocios — relación comercial T009", () => {
  let mounted: any = null;

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    route.query = { empresaId: company.id, crear: "1" };
    useAuthStore().user = admin;
    mockedGet.mockImplementation((url: string) => {
      if (url === "/api/config")
        return Promise.resolve({ data: { currency: "MXN" } });
      if (url === "/api/pipelines")
        return Promise.resolve({
          data: { data: [{ id: "pipeline-1", nombre: "Ventas" }] },
        });
      if (url === "/api/pipeline-stages")
        return Promise.resolve({
          data: {
            data: [
              {
                id: "stage-1",
                pipelineId: "pipeline-1",
                nombre: "Nuevo",
                probabilidad: 50,
              },
            ],
          },
        });
      if (url === "/api/oportunidades")
        return Promise.resolve({ data: { data: [], total: 0 } });
      if (url === "/api/companies")
        return Promise.resolve({ data: { data: [company], total: 1 } });
      if (url === "/api/contactos")
        return Promise.resolve({
          data: {
            data: [
              contact,
              { id: "contact-2", nombre: "Ajeno", empresaId: "company-2" },
            ],
            total: 2,
          },
        });
      if (url === "/api/users") return Promise.resolve({ data: [admin] });
      return Promise.resolve({ data: [] });
    });
    mockedPost.mockResolvedValue({ data: { id: "opp-new" } });
  });

  afterEach(() => {
    mounted?.unmount();
    mounted = null;
    document.body.innerHTML = "";
  });

  it("precarga empresa, limita contactos y crea con owner y principal explícitos", async () => {
    mounted = mount(Negocios, { attachTo: document.body });
    await flushPromises();
    const form = document.body.querySelector(
      '[data-testid="opportunity-form"]',
    ) as HTMLFormElement;
    expect(form).not.toBeNull();
    const companySelect = document.body.querySelector(
      '[name="empresaId"]',
    ) as HTMLSelectElement;
    const contactSelect = document.body.querySelector(
      '[name="contactoId"]',
    ) as HTMLSelectElement;
    expect(companySelect.value).toBe(company.id);
    expect(
      Array.from(contactSelect.options).map((option) => option.value),
    ).toContain(contact.id);
    expect(
      Array.from(contactSelect.options).map((option) => option.value),
    ).not.toContain("contact-2");
    contactSelect.value = contact.id;
    contactSelect.dispatchEvent(new Event("change", { bubbles: true }));

    const name = form.querySelector('[name="nombre"]') as HTMLInputElement;
    name.value = "Renovación Acme";
    name.dispatchEvent(new Event("input", { bubbles: true }));
    const amount = form.querySelector('[name="importe"]') as HTMLInputElement;
    amount.value = "1200";
    amount.dispatchEvent(new Event("input", { bubbles: true }));
    const principal = form.querySelector(
      '[name="esPrincipal"]',
    ) as HTMLInputElement;
    principal.checked = true;
    principal.dispatchEvent(new Event("change", { bubbles: true }));
    await nextTick();
    form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
    await flushPromises();

    expect(mockedPost).toHaveBeenCalledWith(
      "/api/oportunidades",
      expect.objectContaining({
        nombre: "Renovación Acme",
        empresaId: company.id,
        contactoId: contact.id,
        propietarioId: admin.id,
        esPrincipal: true,
        importe: 1200,
        pipelineId: "pipeline-1",
        stageId: "stage-1",
      }),
    );
    expect(mockedGet).toHaveBeenCalledWith("/api/oportunidades", {
      params: expect.objectContaining({ empresaId: company.id }),
    });
  });
});
