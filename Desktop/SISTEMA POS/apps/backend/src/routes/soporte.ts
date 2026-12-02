import type { FastifyInstance } from "fastify";
import { prisma } from "../lib/prisma.js";
import { verificarSuperAdmin } from "./admin.js";
import { avisarDueno, clavePublicaPush, enviarPush } from "../lib/plataforma.js";
import { emitAEmpresa, emitAlDueno } from "../lib/ws.js";
import { bloqueadoPor, sumarIntento } from "../lib/limite-intentos.js";

// Chat de soporte entre cada negocio y CENTRALA, y suscripción a notificaciones push.

const MAX_TEXTO = 4000;

function mensajeDto(m: { id: string; deAdmin: boolean; autorNombre: string; texto: string; creadoEn: Date }) {
  return { id: m.id, deAdmin: m.deAdmin, autorNombre: m.autorNombre, texto: m.texto, creadoEn: m.creadoEn };
}

export async function soporteRoutes(app: FastifyInstance) {
  // ---------- Notificaciones push (cualquier usuario con sesión) ----------

  app.get("/push/clave-publica", { preHandler: [app.authenticate] }, async () => ({ clave: await clavePublicaPush() }));

  app.post("/push/suscribir", { preHandler: [app.authenticate] }, async (request, reply) => {
    const b = (request.body ?? {}) as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
    if (!b.endpoint || !/^https:\/\//.test(b.endpoint) || !b.keys?.p256dh || !b.keys?.auth) {
      return reply.code(400).send({ error: "Suscripción no válida" });
    }
    const datos = { usuarioId: request.user.usuarioId, p256dh: b.keys.p256dh, auth: b.keys.auth };
    await prisma.suscripcionPush.upsert({ where: { endpoint: b.endpoint }, create: { endpoint: b.endpoint, ...datos }, update: datos });
    return { ok: true };
  });

  app.delete("/push/suscribir", { preHandler: [app.authenticate] }, async (request) => {
    const { endpoint } = (request.body ?? {}) as { endpoint?: string };
    if (endpoint) await prisma.suscripcionPush.deleteMany({ where: { endpoint, usuarioId: request.user.usuarioId } });
    return { ok: true };
  });

  // ---------- Chat de soporte: lado del cliente ----------

  app.get("/soporte/conversacion", { preHandler: [app.authenticate] }, async (request) => {
    const { empresaId } = request.user;
    const conv = await prisma.conversacionSoporte.findUnique({
      where: { empresaId },
      include: { mensajes: { orderBy: { creadoEn: "asc" }, take: 300 } },
    });
    if (!conv) return { mensajes: [], noLeidos: 0 };
    if (conv.noLeidosCliente > 0) {
      await prisma.conversacionSoporte.update({ where: { id: conv.id }, data: { noLeidosCliente: 0 } });
    }
    return { mensajes: conv.mensajes.map(mensajeDto), noLeidos: 0, estado: conv.estado };
  });

  app.get("/soporte/no-leidos", { preHandler: [app.authenticate] }, async (request) => {
    const conv = await prisma.conversacionSoporte.findUnique({ where: { empresaId: request.user.empresaId }, select: { noLeidosCliente: true } });
    return { noLeidos: conv?.noLeidosCliente ?? 0 };
  });

  app.post("/soporte/mensajes", { preHandler: [app.authenticate] }, async (request, reply) => {
    const { empresaId, usuarioId } = request.user;
    const texto = String((request.body as any)?.texto ?? "").trim();
    if (!texto) return reply.code(400).send({ error: "Escribe un mensaje" });
    if (texto.length > MAX_TEXTO) return reply.code(400).send({ error: "El mensaje es muy largo" });
    const clave = `soporte:${usuarioId}`;
    if (bloqueadoPor(clave, 20)) return reply.code(429).send({ error: "Estás enviando muchos mensajes seguidos. Espera un momento." });
    sumarIntento(clave, 60_000);

    const [usuario, empresa] = await Promise.all([
      prisma.usuario.findUnique({ where: { id: usuarioId }, select: { nombre: true } }),
      prisma.empresa.findUnique({ where: { id: empresaId }, select: { nombre: true } }),
    ]);
    const conv = await prisma.conversacionSoporte.upsert({
      where: { empresaId },
      create: { empresaId, noLeidosAdmin: 1, ultimoMensajeEn: new Date() },
      update: { noLeidosAdmin: { increment: 1 }, ultimoMensajeEn: new Date(), estado: "ABIERTA" },
    });
    const mensaje = await prisma.mensajeSoporte.create({
      data: { conversacionId: conv.id, deAdmin: false, autorId: usuarioId, autorNombre: usuario?.nombre ?? "Usuario", texto },
    });

    emitAlDueno("soporte:mensaje", { conversacionId: conv.id, empresaId, empresa: empresa?.nombre ?? "", mensaje: mensajeDto(mensaje) });
    void avisarDueno({
      tipo: "SOPORTE",
      titulo: `💬 ${empresa?.nombre ?? "Un cliente"} escribió a soporte`,
      cuerpo: `${usuario?.nombre ?? "Usuario"}: ${texto.slice(0, 300)}`,
      url: `#/centrala-admin/soporte?c=${conv.id}`,
      etiqueta: `soporte-${conv.id}`,
      correo: true,
    });
    return mensajeDto(mensaje);
  });

  // ---------- Chat de soporte: lado del dueño ----------

  const guardias = { preHandler: [app.authenticate, verificarSuperAdmin] };

  app.get("/admin/soporte", guardias, async () => {
    const convs = await prisma.conversacionSoporte.findMany({
      orderBy: { ultimoMensajeEn: "desc" },
      take: 200,
      include: { mensajes: { orderBy: { creadoEn: "desc" }, take: 1 } },
    });
    const empresas = await prisma.empresa.findMany({
      where: { id: { in: convs.map((c) => c.empresaId) } },
      select: { id: true, nombre: true },
    });
    const nombre = new Map(empresas.map((e) => [e.id, e.nombre]));
    return convs.map((c) => ({
      id: c.id,
      empresaId: c.empresaId,
      empresa: nombre.get(c.empresaId) ?? "(negocio eliminado)",
      estado: c.estado,
      noLeidos: c.noLeidosAdmin,
      ultimoMensajeEn: c.ultimoMensajeEn,
      ultimo: c.mensajes[0] ? mensajeDto(c.mensajes[0]) : null,
    }));
  });

  app.get("/admin/soporte/:id", guardias, async (request, reply) => {
    const { id } = request.params as { id: string };
    const conv = await prisma.conversacionSoporte.findUnique({
      where: { id },
      include: { mensajes: { orderBy: { creadoEn: "asc" }, take: 500 } },
    });
    if (!conv) return reply.code(404).send({ error: "Conversación no encontrada" });
    if (conv.noLeidosAdmin > 0) await prisma.conversacionSoporte.update({ where: { id }, data: { noLeidosAdmin: 0 } });
    const empresa = await prisma.empresa.findUnique({ where: { id: conv.empresaId }, select: { nombre: true } });
    return {
      id: conv.id,
      empresaId: conv.empresaId,
      empresa: empresa?.nombre ?? "(negocio eliminado)",
      estado: conv.estado,
      mensajes: conv.mensajes.map(mensajeDto),
    };
  });

  app.post("/admin/soporte/:id/mensajes", guardias, async (request, reply) => {
    const { id } = request.params as { id: string };
    const texto = String((request.body as any)?.texto ?? "").trim();
    if (!texto) return reply.code(400).send({ error: "Escribe un mensaje" });
    if (texto.length > MAX_TEXTO) return reply.code(400).send({ error: "El mensaje es muy largo" });
    const conv = await prisma.conversacionSoporte.findUnique({ where: { id } });
    if (!conv) return reply.code(404).send({ error: "Conversación no encontrada" });

    const mensaje = await prisma.mensajeSoporte.create({
      data: { conversacionId: id, deAdmin: true, autorId: request.user.usuarioId, autorNombre: "Soporte CENTRALA", texto },
    });
    await prisma.conversacionSoporte.update({
      where: { id },
      data: { noLeidosCliente: { increment: 1 }, ultimoMensajeEn: new Date(), estado: "ABIERTA" },
    });
    emitAEmpresa(conv.empresaId, "soporte:respuesta", { mensaje: mensajeDto(mensaje) });
    // Push a los usuarios de ese negocio que activaron las notificaciones.
    const usuarios = await prisma.usuario.findMany({ where: { empresaId: conv.empresaId, activo: true }, select: { id: true } });
    void enviarPush(
      usuarios.map((u) => u.id),
      { titulo: "💬 Soporte CENTRALA te respondió", cuerpo: texto.slice(0, 200), url: "#/?soporte=1", etiqueta: "soporte" }
    );
    return mensajeDto(mensaje);
  });

  app.patch("/admin/soporte/:id", guardias, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { estado } = (request.body ?? {}) as { estado?: string };
    if (estado !== "ABIERTA" && estado !== "CERRADA") return reply.code(400).send({ error: "Estado no válido" });
    const r = await prisma.conversacionSoporte.updateMany({ where: { id }, data: { estado } });
    if (r.count === 0) return reply.code(404).send({ error: "Conversación no encontrada" });
    return { ok: true };
  });
}
