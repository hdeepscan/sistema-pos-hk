import type { FastifyInstance } from "fastify";
import { prisma } from "../lib/prisma.js";
import { estadoSuscripcion } from "../lib/suscripcion.js";
import { validarCupon } from "../lib/cupones.js";
import { bloqueadoPor, ipCliente, sumarIntento } from "../lib/limite-intentos.js";

// Lo que ven los clientes de lo que configura el dueño: anuncios y validación de cupones.

export async function plataformaPublicaRoutes(app: FastifyInstance) {
  // Anuncios vigentes para el negocio del usuario.
  app.get("/anuncios/vigentes", { preHandler: [app.authenticate] }, async (request) => {
    const ahora = new Date();
    const empresa = await prisma.empresa.findUnique({
      where: { id: request.user.empresaId },
      select: { id: true, fechaVencimiento: true, planSuscripcion: true, bloqueada_por_admin: true, activo: true },
    });
    if (!empresa) return [];
    const estado = estadoSuscripcion(empresa);
    const anuncios = await prisma.anuncio.findMany({
      where: { activo: true, desde: { lte: ahora }, OR: [{ hasta: null }, { hasta: { gt: ahora } }] },
      orderBy: { desde: "desc" },
      take: 10,
    });
    return anuncios
      .filter((a) => {
        switch (a.dirigidoA) {
          case "PRUEBA":
            return estado === "prueba";
          case "PAGANDO":
            return estado === "activa" || estado === "por_vencer" || estado === "sin_vencimiento";
          case "VENCIDOS":
            return estado === "vencida";
          case "ELEGIDOS":
            return a.empresaIds.includes(empresa.id);
          default:
            return true;
        }
      })
      .map((a) => ({ id: a.id, titulo: a.titulo, mensaje: a.mensaje, tipo: a.tipo, desde: a.desde, hasta: a.hasta }));
  });

  // Validar un cupón antes de pagar (público: también se usa al registrarse).
  app.post("/pagos/cupon/validar", async (request, reply) => {
    const clave = `cupon:${ipCliente(request)}`;
    if (bloqueadoPor(clave, 20)) return reply.code(429).send({ error: "Demasiados intentos. Espera unos minutos." });
    sumarIntento(clave, 10 * 60_000);
    const { codigo, tipoPlan } = (request.body ?? {}) as { codigo?: string; tipoPlan?: string };
    if (!tipoPlan || !["MENSUAL", "TRIMESTRAL", "SEMESTRAL", "ANUAL"].includes(tipoPlan)) return reply.code(400).send({ error: "Elige un plan" });
    const plan = await prisma.precioPlan.findUnique({ where: { tipoPlan: tipoPlan as any } });
    if (!plan) return reply.code(404).send({ error: "Plan no encontrado" });
    // Si hay sesión, se revisa si el cupón es solo para el primer pago.
    let empresaId: string | null = null;
    try {
      await request.jwtVerify();
      empresaId = request.user?.empresaId ?? null;
    } catch {
      /* sin sesión: registro nuevo */
    }
    const precio = Number(plan.precioFinal);
    const r = await validarCupon(codigo, tipoPlan, precio, empresaId);
    if (!r.ok) return reply.code(400).send({ error: r.error });
    return { codigo: r.codigo, descuento: r.descuento, descripcion: r.descripcion, precio, total: precio - (r.descuento ?? 0) };
  });
}
