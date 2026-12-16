import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("axios", () => ({ default: { get: vi.fn() } }));

import axios from "axios";
import { loadMarca, marca } from "./marca";

const mockedGet = vi.mocked(axios.get);

describe("marca Blackit", () => {
  beforeEach(() => {
    mockedGet.mockReset();
    marca.value = {
      nombre: "Blackit",
      color: "",
      logo: "/blackit-logo.png",
      fondo: "",
      tema: { fondo: "#f3f6fb", panel: "#e9eef6" },
    };
  });

  it("reemplaza el nombre y logo legacy de Varko sin mostrar Varko CRM", async () => {
    mockedGet.mockResolvedValue({
      data: {
        nombre: "Varko",
        logo: "data:image/svg+xml,%3Csvg%20aria-label%3D%22Varko%20CRM%22%3E%3C/svg%3E",
        color: "",
        fondo: "",
        tema: { fondo: "#f3f6fb", panel: "#e9eef6" },
      },
    });

    await loadMarca();

    expect(marca.value.nombre).toBe("Blackit");
    expect(marca.value.logo).toBe("/blackit-logo.png");
    expect(document.title).toBe("BLACKit! - CRM");
    expect(document.title).not.toContain("Varko");
  });

  it("conserva una personalización que no sea legacy", async () => {
    mockedGet.mockResolvedValue({
      data: {
        nombre: "Acme",
        logo: "data:image/png;base64,YXNzbWV0",
        color: "#123456",
        fondo: "",
        tema: { fondo: "#f3f6fb", panel: "#e9eef6" },
      },
    });

    await loadMarca();

    expect(marca.value.nombre).toBe("Acme");
    expect(marca.value.logo).toBe("data:image/png;base64,YXNzbWV0");
    // El título es fijo del despliegue, no varía con el nombre de marca.
    expect(document.title).toBe("BLACKit! - CRM");
  });
});
