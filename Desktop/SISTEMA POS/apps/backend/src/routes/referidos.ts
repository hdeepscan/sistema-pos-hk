import type { FastifyInstance } from "fastify";
import { resumenDelNegocio } from "../lib/referidos.js";

// "Invita y gana": el enlace del negocio para invitar a otros y la lista de sus invitados.
export async function referidosRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);
  app.get("/referidos/mio", async (request) => resumenDelNegocio(request.user.empresaId));
}
