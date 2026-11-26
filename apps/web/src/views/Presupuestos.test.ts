import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { nextTick } from "vue";

const route = {
  query: { empresaId: "company-1", oportunidadId: "opp-1", crear: "1" },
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
import Presupuestos from "./Presupuestos.vue";

const mockedGet = axios.get as unknown as ReturnType<typeof vi.fn>;
const mockedPost = axios.post as unknown as ReturnType<typeof vi.fn>;
const opportunity = {
  id: "opp-1",
  nombre: "Renovación Acme",
  empresaId: "company-1",
  contactoId: "contact-1",
  importeManual: 900,
};

describe("Presupuestos — herencia T009", () => {
  let mounted: any = null;

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    route.query = {
      empresaId: "company-1",
      oportunidadId: opportunity.id,
      crear: "1",
    };
    mockedGet.mockImplementation((url: string) => {
      if (url === "/api/config")
        return Promise.resolve({ data: { currency: "MXN" } });
      if (url === "/api/oportunidades")
        return Promise.resolve({
          data: {
            data: [
              opportunity,
              {
                id: "opp-2",
                nombre: "Otra",
                empresaId: "company-2",
                contactoId: "contact-2",
              },
            ],
          },
        });
      if (url === "/api/contactos")
        return Promise.resolve({
          data: {
            data: [{ id: "contact-1", nombre: "Ana", empresaId: "company-1" }],
          },
        });
      if (url === "/api/companies")
        return Promise.resolve({
          data: { data: [{ id: "company-1", nombre: "Acme" }] },
        });
      if (url === "/api/productos") return Promise.resolve({ data: [] });
      if (url === "/api/presupuestos") return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    });
    mockedPost.mockResolvedValue({ data: { id: "quote-new" } });
  });

  afterEach(() => {
    mounted?.unmount();
    mounted = null;
    document.body.innerHTML = "";
  });

  it("requiere oportunidad, precarga padre y muestra empresa/contacto heredados de sólo lectura", async () => {
    mounted = mount(Presupuestos, { attachTo: document.body });
    await flushPromises();
    const form = document.body.querySelector(
      '[data-testid="quote-form"]',
    ) as HTMLFormElement;
    expect(form).not.toBeNull();
    const parent = form.querySelector(
      '[name="oportunidadId"]',
    ) as HTMLSelectElement;
    const company = form.querySelector(
      '[name="empresaId"]',
    ) as HTMLSelectElement;
    const contact = form.querySelector(
      '[name="contactoId"]',
    ) as HTMLSelectElement;
    expect(parent.value).toBe(opportunity.id);
    expect(parent.required).toBe(true);
    expect(company.value).toBe(opportunity.empresaId);
    expect(contact.value).toBe(opportunity.contactoId);
    expect(company.disabled).toBe(true);
    expect(contact.disabled).toBe(true);
    expect(
      Array.from(parent.options).map((option) => option.value),
    ).not.toContain("opp-2");

    const addLine = Array.from(form.querySelectorAll("button")).find(
      (button) => button.textContent === "+ Línea",
    ) as HTMLButtonElement;
    addLine.click();
    await nextTick();
    const description = form.querySelector(
      '[placeholder="Concepto"]',
    ) as HTMLInputElement;
    description.value = "Servicio";
    description.dispatchEvent(new Event("input", { bubbles: true }));
    const quantity = form.querySelector(
      '[placeholder="Cant."]',
    ) as HTMLInputElement;
    quantity.value = "2";
    quantity.dispatchEvent(new Event("input", { bubbles: true }));
    const price = form.querySelector(
      '[placeholder="Precio"]',
    ) as HTMLInputElement;
    price.value = "500";
    price.dispatchEvent(new Event("input", { bubbles: true }));
    await nextTick();
    form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
    await flushPromises();

    expect(mockedPost).toHaveBeenCalledWith(
      "/api/presupuestos",
      expect.objectContaining({
        oportunidadId: opportunity.id,
        empresaId: opportunity.empresaId,
        contactoId: opportunity.contactoId,
        items: [
          expect.objectContaining({
            descripcion: "Servicio",
            cantidad: 2,
            precio: 500,
          }),
        ],
      }),
    );
    expect(mockedGet).toHaveBeenCalledWith("/api/presupuestos", {
      params: expect.objectContaining({ empresaId: "company-1" }),
    });
  });
});
