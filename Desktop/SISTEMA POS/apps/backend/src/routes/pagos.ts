/**
 * Rutas de pagos y checkout
 */

import type { FastifyInstance } from "fastify";
import { quienInvita } from "../lib/referidos.js";
import {
  obtenerPlanes,
  crearCheckout,
  crearCheckoutUsuarios,
  obtenerEstadoPago,
} from "../controllers/checkoutController.js";
import { webhookWompi } from "../controllers/webhookController.js";
import { authMiddleware } from "../middleware/authMiddleware.js";
import { configPruebaGratis, crearPruebaGratis } from "../lib/prueba-gratis.js";


export async function rutasPagos(fastify: FastifyInstance) {
  // Rutas públicas (sin autenticación)
  fastify.get("/pagos/planes", async (request, reply) => {
    return obtenerPlanes(request, reply);
  });

  // Prueba gratis para negocios nuevos (se activa desde el panel de CENTRALA)
  fastify.get("/pagos/prueba-gratis", async () => configPruebaGratis());
  fastify.post("/checkout/prueba-gratis", async (request, reply) => {
    const r = await crearPruebaGratis((request.body as any) ?? {}, request.ip);
    if ("codigo" in r) return reply.status(r.codigo).send({ error: r.error });
    return { success: true, email: r.email, dias: r.dias };
  });

  // Programa de referidos: quién invita (para mostrarlo en el registro).
  fastify.get("/pagos/referido/:codigo", async (request) => quienInvita((request.params as any).codigo));

  // Webhook de Wompi (público, firma validada dentro del controlador)
  fastify.post("/pagos/webhook", async (request, reply) => {
    return webhookWompi(request, reply);
  });

  // (Se quitaron las rutas de prueba /pagos/seed, /pagos/test-wompi y /pagos/test-wompi-transaction:
  // respondían sin sesión, mostraban parte de las llaves de Wompi y usaban la llave privada.)

  // Registro nuevo es público; renovaciones requieren sesión
  fastify.post("/checkout/crear", async (request, reply) => {
    const esRegistro = (request.body as any)?.isRegistration === true;
    if (!esRegistro) {
      await authMiddleware(request, reply);
      if (reply.sent) return;
    }
    return crearCheckout(request, reply);
  });

  // Obtener estado de pago (público - necesario para flujo de registro)
  fastify.get("/pagos/estado/:referenciaPago", async (request, reply) => {
    return obtenerEstadoPago(request, reply);
  });

  // Checkout de usuarios adicionales ($10,000 COP c/u) - requiere autenticación
  fastify.post(
    "/checkout/usuarios-adicionales",
    { preHandler: authMiddleware },
    async (request, reply) => {
      return crearCheckoutUsuarios(request, reply);
    }
  );
}
