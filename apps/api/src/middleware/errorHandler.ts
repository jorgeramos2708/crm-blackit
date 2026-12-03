import type { FastifyInstance } from "fastify";

export function registerErrorHandlers(app: FastifyInstance): void {
  app.setNotFoundHandler((req, reply) => {
    return reply.code(404).send({
      error: "Ruta no encontrada",
      code: "NOT_FOUND",
      requestId: String(req.id),
    });
  });

  app.setErrorHandler((error: any, req, reply) => {
    if (reply.sent) return reply;
    const pgCode = error?.cause?.code || error?.code;
    if (pgCode === "22P02") {
      return reply.code(404).send({
        error: "No encontrado",
        code: "NOT_FOUND",
        requestId: String(req.id),
      });
    }

    const statusCode = Number(error?.statusCode);
    if (statusCode >= 400 && statusCode < 500) {
      return reply.code(statusCode).send({
        error: error?.message || "Solicitud inválida",
        ...(typeof error?.code === "string" ? { code: error.code } : {}),
        requestId: String(req.id),
      });
    }

    req.log.error(
      { err: error, method: req.method, url: req.url, requestId: req.id },
      "Error no controlado procesando la solicitud",
    );
    return reply.code(500).send({
      error: "Error interno del servidor",
      code: "INTERNAL_ERROR",
      requestId: String(req.id),
    });
  });
}
