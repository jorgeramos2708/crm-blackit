import { describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import Login from "./Login.vue";

vi.mock("axios", () => ({
  default: { get: vi.fn().mockResolvedValue({ data: {} }) },
}));
vi.mock("vue-router", () => ({
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("../stores/auth", () => ({
  useAuthStore: () => ({
    isAuthenticated: false,
    checkAuth: vi.fn().mockResolvedValue(false),
    login: vi.fn(),
    error: null,
  }),
}));
vi.mock("../utils/marca", () => ({
  marca: { value: { logo: "", nombre: "BLACKit!" } },
  loadMarca: vi.fn(),
}));

describe("Acceso público desde login", () => {
  it("ofrece checar entrada y salida sin mezclarlo con el formulario", async () => {
    const wrapper = mount(Login, {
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
    await flushPromises();
    const link = wrapper.get('[data-testid="attendance-link"]');
    expect(link.text()).toBe("Checar entrada/salida");
    expect(link.attributes("data-to")).toBe("/asistencia");
    expect(wrapper.get("form").text()).not.toContain("Checar entrada/salida");
  });
});
