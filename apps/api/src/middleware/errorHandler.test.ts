import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { registerErrorHandlers } from "./errorHandler.js";

describe("manejadores globales de errores HTTP", () => {
  let app: FastifyInstance;

  beforeEach(() => {
    app = Fastify({ logger: false });
    registerErrorHandlers(app);
    app.get("/client-error", async () => {
      const error: any = new Error("Entrada inválida");
      error.statusCode = 400;
      error.code = "BAD_INPUT";
      throw error;
    });
    app.get("/pg-error", async () => {
      const error: any = new Error("invalid uuid with database detail");
      error.cause = { code: "22P02" };
      throw error;
    });
    app.get("/boom", async () => {
      throw new Error("SQL secreto: no debe salir del servidor");
    });
    app.get("/pg-direct-error", async () => {
      const error: any = new Error("invalid uuid with direct database detail");
      error.code = "22P02";
      throw error;
    });
    app.get("/already-sent", async (_req, reply) => {
      await reply.send({ ok: true });
      throw new Error("no debe reemplazar la respuesta ya enviada");
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it("conserva errores 4xx explícitos y mapea UUID inválido a 404", async () => {
    const client = await app.inject("/client-error");
    expect(client.statusCode).toBe(400);
    expect(client.json()).toMatchObject({
      error: "Entrada inválida",
      code: "BAD_INPUT",
    });
    expect(client.json().requestId).toBeTruthy();

    const pg = await app.inject("/pg-error");
    expect(pg.statusCode).toBe(404);
    expect(pg.json()).toMatchObject({
      error: "No encontrado",
      code: "NOT_FOUND",
    });
    expect(pg.json().requestId).toBeTruthy();
    expect(pg.body).not.toContain("database detail");

    const direct = await app.inject("/pg-direct-error");
    expect(direct.statusCode).toBe(404);
    expect(direct.body).not.toContain("direct database detail");
  });

  it("devuelve 404 uniforme y un 500 genérico sin detalles internos", async () => {
    const missing = await app.inject("/no-existe");
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({
      error: "Ruta no encontrada",
      code: "NOT_FOUND",
    });

    const boom = await app.inject("/boom");
    expect(boom.statusCode).toBe(500);
    expect(boom.json()).toMatchObject({
      error: "Error interno del servidor",
      code: "INTERNAL_ERROR",
    });
    expect(boom.json().requestId).toBeTruthy();
    expect(boom.body).not.toContain("SQL secreto");
    expect(boom.body).not.toContain("database detail");
  });

  it("no intenta enviar una segunda respuesta cuando reply.sent ya es verdadero", async () => {
    const response = await app.inject("/already-sent");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
  });
});
