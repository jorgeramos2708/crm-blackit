// @ts-nocheck
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installGlobalErrorHandlers } from "./globalErrors";
import { toast } from "./toast";

vi.mock("./toast", () => ({ toast: { error: vi.fn() } }));

describe("manejo global de errores web", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("DEV", false);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("centraliza errores Vue, globales y promesas no controladas", () => {
    const app = { config: {} };
    const target = new EventTarget();
    installGlobalErrorHandlers(app, target);

    app.config.errorHandler(new Error("vue token=secret-vue"), null, "render");
    const errorEvent = new Event("error");
    errorEvent.error = new Error("window Authorization: Bearer secret-window");
    target.dispatchEvent(errorEvent);
    const rejectionEvent = new Event("unhandledrejection");
    rejectionEvent.reason = {
      config: { headers: { Authorization: "Bearer secret-promise" } },
      response: { data: "detalle interno" },
    };
    target.dispatchEvent(rejectionEvent);

    const generic =
      "Ocurrió un error inesperado. Recarga la página e inténtalo de nuevo.";
    expect(toast.error).toHaveBeenCalledTimes(3);
    expect(toast.error.mock.calls).toEqual([[generic], [generic], [generic]]);
    expect(console.error).not.toHaveBeenCalled();
  });
});
