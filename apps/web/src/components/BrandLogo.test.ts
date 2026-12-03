import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import { ref } from "vue";
import BrandLogo from "./BrandLogo.vue";

function mountLogo(
  theme: "light" | "dark",
  transparent = true,
  darkBackground = false,
) {
  return mount(BrandLogo, {
    props: { transparent, animated: false, darkBackground },
    global: {
      provide: { theme: { theme: ref(theme) } },
    },
  });
}

describe("BrandLogo", () => {
  it("usa la variante de tinta negra sobre fondo claro", () => {
    const wrapper = mountLogo("light");
    expect(wrapper.get("image").attributes("href")).toBe(
      "/blackit-mark-transparent-ink.svg?v=9",
    );
    expect(wrapper.get("text").attributes("fill")).toBe("#0f172a");
    expect(wrapper.get('rect[x="514"]').attributes("fill")).toBe("#0f172a");
  });

  it("usa la variante con it blanco sobre fondo oscuro", () => {
    const wrapper = mountLogo("dark", true, true);
    expect(wrapper.get("image").attributes("href")).toBe(
      "/blackit-mark-transparent.svg?v=9",
    );
    expect(wrapper.get("text").attributes("fill")).toBe("#ffffff");
    expect(wrapper.get('rect[x="514"]').attributes("fill")).toBe("#ffffff");
  });

  it("mantiene detalles blancos en un sidebar oscuro aunque el tema sea claro", () => {
    const wrapper = mountLogo("light", true, true);
    expect(wrapper.get("image").attributes("href")).toBe(
      "/blackit-mark-transparent.svg?v=9",
    );
    expect(wrapper.get("text").attributes("fill")).toBe("#ffffff");
    expect(wrapper.get('rect[x="514"]').attributes("fill")).toBe("#ffffff");
  });

  it("mantiene la variante blanca del login y permite un logo personalizado", async () => {
    const wrapper = mountLogo("light", false);
    expect(wrapper.get("image").attributes("href")).toBe(
      "/blackit-mark.svg?v=9",
    );
    expect(wrapper.get("text").attributes("fill")).toBe("#ffffff");
    expect(wrapper.get('rect[x="514"]').attributes("fill")).toBe("#ffffff");
    await wrapper.setProps({ src: "/logo-personalizado.png" });
    expect(wrapper.get("image").attributes("href")).toBe(
      "/logo-personalizado.png",
    );
  });
});
