import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import GraficaBarras from "./GraficaBarras.vue";

describe("GraficaBarras compatibilidad SVG", () => {
  beforeEach(() => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    });
  });

  it("emite transforms numéricos y keySplines SMIL dentro de [0,1]", async () => {
    const wrapper = mount(GraficaBarras, {
      props: {
        datos: [
          { etiqueta: "Nuevo", valor: 10 },
          { etiqueta: "Cierre", valor: 4 },
        ],
        animar: true,
      },
    });
    await flushPromises();

    for (const element of wrapper.findAll("g.bar-group")) {
      expect(element.attributes("transform")).toMatch(
        /^translate\(0, \d+(\.\d+)?\)$/,
      );
      expect(element.attributes("transform")).not.toContain("undefined");
    }
    for (const element of wrapper.findAll("animate")) {
      const values = element.attributes("keySplines")!.split(/\s+/).map(Number);
      expect(values).toHaveLength(4);
      expect(values.every((value) => value >= 0 && value <= 1)).toBe(true);
    }
    wrapper.unmount();
  });
});
