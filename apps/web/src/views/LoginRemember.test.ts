import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { webcrypto } from "node:crypto";
import Login from "./Login.vue";
import {
  encryptRememberPassword,
  decryptRememberPassword,
} from "../utils/secureRemember";

// jsdom no expone crypto.subtle: usar el webcrypto de Node.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, "crypto", {
    value: webcrypto,
    configurable: true,
  });
}

const { mockedPost } = vi.hoisted(() => ({ mockedPost: vi.fn() }));

vi.mock("axios", () => ({
  default: {
    get: vi.fn().mockResolvedValue({ data: {} }),
    post: mockedPost,
    defaults: { withCredentials: true, baseURL: "", headers: { common: {} } },
  },
}));
vi.mock("vue-router", () => ({
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("../stores/auth", () => ({
  useAuthStore: () => ({
    isAuthenticated: false,
    checkAuth: vi.fn().mockResolvedValue(false),
    login: vi.fn().mockResolvedValue(true),
    error: null,
  }),
}));
vi.mock("../utils/marca", () => ({
  marca: { value: { logo: "", nombre: "BLACKit!" } },
  loadMarca: vi.fn(),
}));

function mountLogin() {
  return mount(Login, {
    global: {
      stubs: {
        BrandLogo: true,
        Icon: true,
        RouterLink: {
          props: ["to"],
          template: '<a :data-to="to"><slot /></a>',
        },
      },
    },
  });
}

async function fillAndSubmit(wrapper: any, email: string, password: string) {
  const emailInput = wrapper.get('input[name="email"]');
  const passwordInput = wrapper.get('input[name="password"]');
  emailInput.setValue(email);
  passwordInput.setValue(password);
  const form = wrapper.get("form");
  await form.trigger("submit");
  await flushPromises();
}

describe("Recuérdame — persistencia de credenciales", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("guarda credenciales al iniciar sesión con el casillero marcado", async () => {
    const wrapper = mountLogin();
    await flushPromises();
    const checkbox = wrapper.get("#remember-me");
    await checkbox.setValue(true);

    await fillAndSubmit(wrapper, "admin@blackit.com.mx", "password123");

    expect(localStorage.getItem("blackit_remember_email")).toBe(
      "admin@blackit.com.mx",
    );
    // La contraseña NUNCA queda en texto plano: el valor guardado es un
    // payload cifrado que no contiene la contraseña legible.
    const stored = localStorage.getItem("blackit_remember_password");
    expect(stored).toBeTruthy();
    expect(stored).not.toBe("password123");
    expect(stored).not.toContain("password123");
    expect(await decryptRememberPassword(stored)).toBe("password123");
  });

  it("borra credenciales si el casillero está desmarcado", async () => {
    localStorage.setItem("blackit_remember_email", "admin@blackit.com.mx");
    localStorage.setItem("blackit_remember_password", "password123");
    const wrapper = mountLogin();
    await flushPromises();
    const checkbox = wrapper.get("#remember-me");
    await checkbox.setValue(false);

    await fillAndSubmit(wrapper, "admin@blackit.com.mx", "password123");

    expect(localStorage.getItem("blackit_remember_email")).toBeNull();
    expect(localStorage.getItem("blackit_remember_password")).toBeNull();
  });

  it("pre-llena email, contraseña y casillero al volver al login", async () => {
    localStorage.setItem("blackit_remember_email", "admin@blackit.com.mx");
    localStorage.setItem(
      "blackit_remember_password",
      await encryptRememberPassword("password123"),
    );

    const wrapper = mountLogin();
    await flushPromises();
    // WebCrypto resuelve fuera de las microtareas: dar una vuelta extra.
    await new Promise((resolve) => setTimeout(resolve, 25));
    await flushPromises();

    expect(wrapper.get('input[name="email"]').element.value).toBe(
      "admin@blackit.com.mx",
    );
    expect(wrapper.get('input[name="password"]').element.value).toBe(
      "password123",
    );
    expect(wrapper.get("#remember-me").element.checked).toBe(true);
  });

  it("el casillero recibe clics sobre toda la etiqueta", async () => {
    const wrapper = mountLogin();
    await flushPromises();
    const label = wrapper.get(".form-checkbox");
    const checkbox = wrapper.get("#remember-me");
    expect(checkbox.element.checked).toBe(false);
    await label.trigger("click");
    expect(checkbox.element.checked).toBe(true);
  });
});
