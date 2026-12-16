import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { nextTick } from "vue";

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
import Empresas from "./Empresas.vue";
import { useAuthStore } from "../stores/auth";
import { estadoToasts } from "../utils/toast";
import { COMMERCIAL_CATALOGS } from "../utils/commercialCatalogs";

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
  {
    id: "company-1",
    nombre: "Acme",
    dominio: "acme.com",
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

function mockApi(companyList: any[], userList: unknown[]) {
  mockedGet.mockImplementation((url: string) => {
    if (url === "/api/companies") {
      return Promise.resolve({
        data: { data: companyList, total: companyList.length },
      });
    }
    if (url.startsWith("/api/companies/")) {
      const id = url.split("/").pop();
      const company =
        companyList.find((item) => item.id === id) || companyList[0];
      return Promise.resolve({
        data: {
          ...company,
          contactos: [
            { id: "contact-1", nombre: "Ana", email: "ana@acme.com" },
          ],
          oportunidades: [
            {
              id: "opp-1",
              nombre: "Renovación Acme",
              empresaId: company.id,
              contactoId: "contact-1",
              esPrincipal: true,
              estadoCierre: "abierto",
              importe: 1200,
            },
          ],
          cotizaciones: [
            {
              id: "quote-1",
              folio: "COT-2026-0001",
              oportunidadId: "opp-1",
              empresaId: company.id,
              contactoId: "contact-1",
              estado: "aceptado",
              esVigente: true,
              total: 1200,
            },
          ],
          resumen: {
            oportunidadPrincipalId: "opp-1",
            importePrincipal: 1200,
            totalOportunidades: 1,
            totalCotizaciones: 1,
          },
        },
      });
    }
    if (url === "/api/contactos") {
      return Promise.resolve({ data: { data: [], total: 0 } });
    }
    if (url === "/api/users") return Promise.resolve({ data: userList });
    return Promise.resolve({ data: [] });
  });
}

function control(
  name: string,
): HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement {
  const element = document.body.querySelector(`[name="${name}"]`);
  expect(element, `control ${name}`).not.toBeNull();
  return element as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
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

async function fillComplementary() {
  await setControl("dominio", "nueva.com");
  await setControl("razonSocial", "Nueva SA de CV");
  await setControl("direccion", "Av. Principal 123");
  await setControl("ciudad", "Monterrey");
  await setControl("estado", "Nuevo León");
  await setControl("vertical", "PyMe");
  await setControl("giro", "Tecnología y Desarrollo");
  await setControl("origen", "Referidor");
  await setControl("condicionesCompra", "30 días");
}

async function submitForm() {
  const form = document.body.querySelector(
    '[data-testid="empresa-form"]',
  ) as HTMLFormElement | null;
  expect(form).not.toBeNull();
  form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await flushPromises();
}

async function openNew() {
  const button = Array.from(document.body.querySelectorAll("button")).find(
    (item) => item.getAttribute("title") === "Nueva Empresa",
  );
  expect(button).toBeDefined();
  button!.click();
  await flushPromises();
}

async function selectCompany(name = "Acme") {
  const item = Array.from(document.body.querySelectorAll("ul > li")).find(
    (element) => element.textContent?.includes(name),
  );
  expect(item).toBeDefined();
  (item as HTMLElement).click();
  await flushPromises();
}

describe("Empresas", () => {
  let mounted: any = null;

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    estadoToasts.items.value = [];
    mockedPost.mockResolvedValue({ data: { id: "new-company" } });
    mockedPut.mockResolvedValue({ data: { id: "company-1" } });
  });

  afterEach(() => {
    mounted?.unmount();
    mounted = null;
    document.body.innerHTML = "";
  });

  function mountEmpresas({
    user = admin,
    companyList = companies,
    userList = users,
  }: {
    user?: Record<string, unknown>;
    companyList?: any[];
    userList?: unknown[];
  } = {}) {
    const auth = useAuthStore();
    auth.user = user;
    mockApi(companyList, userList);
    mounted = mount(Empresas, {
      global: { stubs: { CustomFields: true } },
      attachTo: document.body,
    });
    return mounted;
  }

  it("muestra empresa y propietario en la lista", async () => {
    const w = mountEmpresas();
    await flushPromises();
    expect(w.text()).toContain("Acme");
    expect(w.text()).toContain("Venta Uno");
  });

  it("rechaza altas sin nombre u owner", async () => {
    mountEmpresas({ companyList: [] });
    await flushPromises();
    await openNew();
    await submitForm();
    expect(mockedPost).not.toHaveBeenCalled();

    await setControl("nombre", "Nueva");
    await setControl("propietarioId", "");
    await submitForm();
    expect(mockedPost).not.toHaveBeenCalled();
  });

  it("crea con owner default y todos los complementarios", async () => {
    mountEmpresas({ companyList: [] });
    await flushPromises();
    await openNew();
    expect(control("propietarioId").value).toBe(admin.id);

    await setControl("nombre", "Nueva");
    await fillComplementary();
    await submitForm();
    expect(mockedPost).toHaveBeenCalledWith("/api/companies", {
      nombre: "Nueva",
      dominio: "nueva.com",
      razonSocial: "Nueva SA de CV",
      direccion: "Av. Principal 123",
      ciudad: "Monterrey",
      estado: "Nuevo León",
      vertical: "PyMe",
      giro: "Tecnología y Desarrollo",
      origen: "Referidor",
      condicionesCompra: "30 días",
      propietarioId: admin.id,
      custom: {},
    });
  });

  it("despliega Vertical/Giro/Origen y conserva opciones históricas", async () => {
    mountEmpresas({ companyList: [] });
    await flushPromises();
    await openNew();
    for (const field of ["vertical", "giro", "origen"] as const) {
      const select = control(field) as HTMLSelectElement;
      expect(select.tagName).toBe("SELECT");
      expect(
        Array.from(select.options)
          .map((option) => option.value)
          .filter(Boolean),
      ).toEqual(COMMERCIAL_CATALOGS[field]);
    }

    mounted.unmount();
    document.body.innerHTML = "";
    const legacy = {
      ...companies[0],
      id: "legacy-catalogs",
      vertical: "Vertical histórica",
      giro: "Giro histórico",
      origen: "Referido histórico",
    };
    mountEmpresas({ companyList: [legacy] });
    await flushPromises();
    await selectCompany("Acme");
    const edit = document.body.querySelector(
      'button[title="Editar"]',
    ) as HTMLButtonElement;
    edit.click();
    await flushPromises();
    for (const field of ["vertical", "giro", "origen"] as const) {
      expect(
        Array.from((control(field) as HTMLSelectElement).options).map(
          (option) => option.value,
        ),
      ).toContain(legacy[field]);
    }
    await submitForm();
    expect(mockedPut).toHaveBeenCalledWith(
      "/api/companies/legacy-catalogs",
      expect.objectContaining({
        vertical: "Vertical histórica",
        giro: "Giro histórico",
        origen: "Referido histórico",
      }),
    );
  });

  it("permite asignación manual con usuarios activos del alcance API", async () => {
    mountEmpresas({ companyList: [] });
    await flushPromises();
    await openNew();
    const owner = control("propietarioId") as HTMLSelectElement;
    expect(owner.textContent).toContain(sales.name);
    expect(owner.textContent).not.toContain(inactive.name);

    await setControl("nombre", "Nueva");
    await setControl("propietarioId", sales.id);
    await submitForm();
    expect(mockedPost).toHaveBeenCalledWith(
      "/api/companies",
      expect.objectContaining({ propietarioId: sales.id }),
    );
  });

  it("Ventas solo ve su usuario y no consulta el catálogo", async () => {
    const salesActor = actorFor("ventas");
    mountEmpresas({ user: salesActor, companyList: [] });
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
    await setControl("nombre", "Propia");
    await submitForm();
    expect(mockedPost).toHaveBeenCalledWith(
      "/api/companies",
      expect.objectContaining({ propietarioId: salesActor.id }),
    );
  });

  it("Admon no puede crear ni editar la empresa o sus relaciones", async () => {
    mountEmpresas({ user: actorFor("admon") });
    await flushPromises();
    expect(
      document.body.querySelector('button[title="Nueva Empresa"]'),
    ).toBeNull();
    await selectCompany();

    expect(document.body.querySelector('button[title="Editar"]')).toBeNull();
    expect(document.body.querySelector('button[title="Eliminar"]')).toBeNull();
    const commentsTab = Array.from(
      document.body.querySelectorAll("button"),
    ).find((button) => button.textContent === "Comentarios") as
      HTMLButtonElement | undefined;
    expect(commentsTab).toBeDefined();
    commentsTab!.click();
    await flushPromises();
    expect(
      document.body.querySelector('[data-testid="entity-comments"]'),
    ).not.toBeNull();
    expect(document.body.textContent).not.toContain("Subir archivo");
    expect(
      Array.from(document.body.querySelectorAll("button")).some(
        (button) => button.textContent === "Vincular",
      ),
    ).toBe(false);
    expect(
      Array.from(document.body.querySelectorAll("button")).some(
        (button) => button.textContent === "Quitar",
      ),
    ).toBe(false);
    expect(mockedGet).not.toHaveBeenCalledWith("/api/users");
  });

  it("completa un legado sin permitir limpiar nombre u owner", async () => {
    const legacy = {
      ...companies[0],
      id: "legacy-1",
      nombre: "Legado SA",
      propietarioId: null,
      razonSocial: null,
      ciudad: null,
    };
    mountEmpresas({ companyList: [legacy] });
    await flushPromises();
    await selectCompany("Legado SA");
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

    await setControl("nombre", "Legado completo");
    await fillComplementary();
    await submitForm();
    expect(mockedPut).toHaveBeenCalledWith(
      "/api/companies/legacy-1",
      expect.objectContaining({
        nombre: "Legado completo",
        propietarioId: admin.id,
        razonSocial: "Nueva SA de CV",
        ciudad: "Monterrey",
        condicionesCompra: "30 días",
      }),
    );
  });

  it("ficha 360° muestra sus seis secciones y acciones precargadas sin CRUD paralelo", async () => {
    mountEmpresas();
    await flushPromises();
    await selectCompany();

    for (const tab of [
      "Resumen",
      "Contactos",
      "Oportunidades",
      "Cotizaciones",
      "Expediente",
      "Historial",
    ]) {
      expect(document.body.textContent).toContain(tab);
    }
    expect(document.body.textContent).toContain("Oportunidad principal");
    expect(document.body.textContent).toContain("Renovación Acme");
    expect(document.body.textContent).toContain("COT-2026-0001");

    const links = Array.from(document.body.querySelectorAll("a")).map(
      (link) => link.getAttribute("href") || "",
    );
    expect(links).toEqual(
      expect.arrayContaining([
        "/contactos?empresaId=company-1&crear=1",
        "/negocios?empresaId=company-1&crear=1",
        "/presupuestos?empresaId=company-1&crear=1",
        "/negocios?empresaId=company-1",
        "/presupuestos?empresaId=company-1",
      ]),
    );
    expect(mockedGet).toHaveBeenCalledWith("/api/companies/company-1");
    expect(mockedGet).toHaveBeenCalledWith("/api/archivos", {
      params: { entityType: "presupuesto", entityId: "quote-1" },
    });
    expect(mockedGet).toHaveBeenCalledWith("/api/timeline", {
      params: { entityType: "oportunidad", entityId: "opp-1" },
    });
    expect(mockedGet).toHaveBeenCalledWith("/api/timeline", {
      params: { entityType: "presupuesto", entityId: "quote-1" },
    });
  });

  it("guarda primero la empresa y luego sube Word/Excel/PDF desde la sección entre Origen y Condiciones", async () => {
    mockedPost.mockImplementation((url: string) =>
      Promise.resolve({
        data:
          url === "/api/companies"
            ? { id: "company-with-documents", nombre: "Nueva" }
            : {
                id: `file-${url}`,
                nombre: "cotizacion.pdf",
                createdAt: "2026-12-02T12:00:00.000Z",
              },
      }),
    );
    mountEmpresas({ companyList: [] });
    await flushPromises();
    await openNew();
    await setControl("nombre", "Nueva");
    const section = document.body.querySelector(
      '[data-testid="company-documents-section"]',
    ) as HTMLElement;
    expect(section).not.toBeNull();
    expect(
      control("origen").compareDocumentPosition(section) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      section.compareDocumentPosition(control("condicionesCompra")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const input = section.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    const pdf = new File(["%PDF-1.7"], "cotizacion.pdf", {
      type: "application/pdf",
    });
    const xlsx = new File(["PK"], "cotizacion.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    Object.defineProperty(input, "files", { value: [pdf, xlsx] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await nextTick();
    expect(section.textContent).toContain("cotizacion.pdf");
    expect(section.textContent).toContain("Pendiente");
    await submitForm();

    const calls = mockedPost.mock.calls.filter((args: any[]) =>
      ["/api/companies", "/api/archivos"].includes(args[0]),
    );
    expect(calls.map((args: any[]) => args[0])).toEqual([
      "/api/companies",
      "/api/archivos",
      "/api/archivos",
    ]);
    for (const args of calls.slice(1)) {
      const payload = args[1] as FormData;
      expect(payload.get("entityType")).toBe("empresa");
      expect(payload.get("entityId")).toBe("company-with-documents");
      expect(payload.get("documentKind")).toBe("cotizacion");
    }
  });

  it("conserva la empresa y los documentos fallidos para reintentar sin duplicarla", async () => {
    let failUpload = true;
    mockedPost.mockImplementation((url: string) => {
      if (url === "/api/companies") {
        return Promise.resolve({
          data: { id: "company-doc-retry", nombre: "Nueva" },
        });
      }
      if (url === "/api/archivos" && failUpload) {
        return Promise.reject(new Error("storage unavailable"));
      }
      return Promise.resolve({
        data: {
          id: "file-retry",
          nombre: "cotizacion.pdf",
          createdAt: "2026-12-02T12:00:00.000Z",
        },
      });
    });
    mockedPut.mockResolvedValue({
      data: { id: "company-doc-retry", nombre: "Nueva" },
    });
    mountEmpresas({ companyList: [] });
    await flushPromises();
    await openNew();
    await setControl("nombre", "Nueva");
    const input = document.body.querySelector(
      '[data-testid="company-documents-section"] input[type="file"]',
    ) as HTMLInputElement;
    Object.defineProperty(input, "files", {
      value: [
        new File(["%PDF-1.7"], "cotizacion.pdf", {
          type: "application/pdf",
        }),
      ],
    });
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await submitForm();

    expect(
      document.body.querySelector('[data-testid="empresa-form"]'),
    ).not.toBeNull();
    expect(
      document.body.querySelector('[data-testid="company-document-pending"]'),
    ).not.toBeNull();
    expect(
      document.body.querySelector('[role="alert"]')?.textContent,
    ).toContain("reintentar");

    failUpload = false;
    await submitForm();
    expect(
      mockedPost.mock.calls.filter(
        (args: any[]) => args[0] === "/api/companies",
      ),
    ).toHaveLength(1);
    expect(mockedPut).toHaveBeenCalledWith(
      "/api/companies/company-doc-retry",
      expect.any(Object),
    );
    expect(
      mockedPost.mock.calls.filter(
        (args: any[]) => args[0] === "/api/archivos",
      ),
    ).toHaveLength(2);
    expect(
      document.body.querySelector('[data-testid="empresa-form"]'),
    ).toBeNull();
  });

  it("lista documentos existentes por fecha de subida descendente", async () => {
    mountEmpresas();
    const originalGet = mockedGet.getMockImplementation();
    mockedGet.mockImplementation((url: string, config?: any) => {
      if (url === "/api/archivos" && config?.params?.entityType === "empresa") {
        return Promise.resolve({
          data: [
            {
              id: "old-pdf",
              nombre: "cotizacion-anterior.pdf",
              mime: "application/pdf",
              tamano: 1024,
              createdAt: "2026-11-30T10:00:00.000Z",
            },
            {
              id: "ignored-image",
              nombre: "logo.png",
              mime: "image/png",
              createdAt: "2026-12-02T10:00:00.000Z",
            },
            {
              id: "new-word",
              nombre: "cotizacion-vigente.docx",
              mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
              tamano: 2048,
              createdAt: "2026-12-02T10:00:00.000Z",
            },
          ],
        });
      }
      return originalGet?.(url, config);
    });
    await flushPromises();
    await selectCompany();
    const edit = document.body.querySelector(
      'button[title="Editar"]',
    ) as HTMLButtonElement;
    edit.click();
    await flushPromises();
    const rows = Array.from(
      document.body.querySelectorAll(
        '[data-testid="company-document-existing"]',
      ),
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("cotizacion-vigente.docx");
    expect(rows[1].textContent).toContain("cotizacion-anterior.pdf");
    expect(rows[0].textContent).toContain("2026");
    expect(rows[0].querySelector("a")?.getAttribute("href")).toBe(
      "/api/archivos/new-word/download",
    );
    expect(
      rows[0].querySelector('button[title="Eliminar documento"]'),
    ).not.toBeNull();
  });

  it("separa documentos por tipo: cotizaciones y expediente", async () => {
    mountEmpresas();
    const originalGet = mockedGet.getMockImplementation();
    mockedGet.mockImplementation((url: string, config?: any) => {
      if (url === "/api/archivos" && config?.params?.entityType === "empresa") {
        return Promise.resolve({
          data: [
            {
              id: "cot-1",
              nombre: "cotizacion-vigente.pdf",
              mime: "application/pdf",
              tamano: 1024,
              documentKind: "cotizacion",
              createdAt: "2026-12-02T10:00:00.000Z",
            },
            {
              id: "exp-1",
              nombre: "acta-constitutiva.pdf",
              mime: "application/pdf",
              tamano: 2048,
              documentKind: "expediente",
              createdAt: "2026-12-01T10:00:00.000Z",
            },
          ],
        });
      }
      return originalGet?.(url, config);
    });
    await flushPromises();
    await selectCompany();
    const edit = document.body.querySelector(
      'button[title="Editar"]',
    ) as HTMLButtonElement;
    edit.click();
    await flushPromises();

    const cotizaciones = document.body.querySelector(
      '[data-testid="company-cotizaciones"]',
    )!;
    const expediente = document.body.querySelector(
      '[data-testid="company-expediente"]',
    )!;
    expect(cotizaciones.textContent).toContain("cotizacion-vigente.pdf");
    expect(cotizaciones.textContent).not.toContain("acta-constitutiva.pdf");
    expect(expediente.textContent).toContain("acta-constitutiva.pdf");
    expect(expediente.textContent).not.toContain("cotizacion-vigente.pdf");
    expect(
      document.body.querySelector('[data-testid="company-cotizaciones"] h4')
        ?.textContent,
    ).toBe("Cotizaciones");
    expect(
      document.body.querySelector('[data-testid="company-expediente"] h4')
        ?.textContent,
    ).toBe("Expediente");
    expect(document.body.textContent).toContain("Cotizaciones y Expediente");
  });

  it("adjunta PDF a una cotización desde la ficha reutilizando /api/archivos", async () => {
    mountEmpresas();
    await flushPromises();
    await selectCompany();
    const tab = Array.from(document.body.querySelectorAll("button")).find(
      (button) => button.textContent === "Cotizaciones",
    ) as HTMLButtonElement;
    tab.click();
    await flushPromises();
    const input = document.body.querySelector(
      '[data-testid="quote-file-quote-1"]',
    ) as HTMLInputElement;
    expect(input).not.toBeNull();
    const file = new File(["%PDF-1.4"], "cotizacion.pdf", {
      type: "application/pdf",
    });
    Object.defineProperty(input, "files", { value: [file] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await flushPromises();

    expect(mockedPost).toHaveBeenCalledWith(
      "/api/archivos",
      expect.any(FormData),
    );
    const call = mockedPost.mock.calls.find(
      (args: any[]) => args[0] === "/api/archivos",
    );
    expect(call).toBeDefined();
    const payload = call![1] as FormData;
    expect(payload.get("entityType")).toBe("presupuesto");
    expect(payload.get("entityId")).toBe("quote-1");
    expect(payload.get("file")).toBe(file);
  });
});
