import { toast } from "./toast";

const GENERIC_MESSAGE =
  "Ocurrió un error inesperado. Recarga la página e inténtalo de nuevo.";

export function installGlobalErrorHandlers(app, target = window) {
  app.config.errorHandler = (error, _instance, info) => {
    if (import.meta.env.DEV) console.error("[Vue]", info, error);
    toast.error(GENERIC_MESSAGE);
  };

  target.addEventListener("error", (event) => {
    if (import.meta.env.DEV) {
      console.error("[Window]", event.error || event.message);
    }
    toast.error(GENERIC_MESSAGE);
  });

  target.addEventListener("unhandledrejection", (event) => {
    if (import.meta.env.DEV) console.error("[Promise]", event.reason);
    toast.error(GENERIC_MESSAGE);
  });
}
