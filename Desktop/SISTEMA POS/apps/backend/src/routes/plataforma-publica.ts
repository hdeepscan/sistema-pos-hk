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
      .map((a) => ({
        id: a.id,
        titulo: a.titulo,
        mensaje: a.mensaje,
        tipo: a.tipo,
        formato: a.formato,
        mediaTipo: a.mediaTipo,
        mediaUrl: a.mediaId ? `/anuncios/media/${a.mediaId}` : null,
        mediaEnlace: a.mediaEnlace,
        botonTexto: a.botonTexto,
        botonUrl: a.botonUrl,
        frecuencia: a.frecuencia,
        desde: a.desde,
        hasta: a.hasta,
      }));
  });

  // Imágenes y videos de los anuncios. Sin sesión (una etiqueta <img>/<video> no manda el token);
  // el id es aleatorio. Soporta "Range" para poder adelantar los videos (Safari lo exige).
  app.get("/anuncios/media/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!/^[0-9a-f-]{36}$/i.test(id)) return reply.code(404).send({ error: "No encontrado" });
    const m = await prisma.anuncioMedia.findUnique({ where: { id } });
    if (!m) return reply.code(404).send({ error: "No encontrado" });
    const datos = Buffer.from(m.datos);
    reply
      .header("Content-Type", m.mime)
      .header("Cache-Control", "public, max-age=31536000, immutable")
      .header("X-Content-Type-Options", "nosniff")
      .header("Accept-Ranges", "bytes");
    const rango = /^bytes=(\d*)-(\d*)$/.exec(String(request.headers.range ?? ""));
    if (rango && (rango[1] || rango[2])) {
      let inicio = rango[1] ? Number(rango[1]) : datos.length - Number(rango[2]);
      let fin = rango[1] && rango[2] ? Number(rango[2]) : datos.length - 1;
      inicio = Math.max(0, inicio);
      fin = Math.min(fin, datos.length - 1);
      if (inicio > fin) return reply.code(416).header("Content-Range", `bytes */${datos.length}`).send();
      return reply
        .code(206)
        .header("Content-Range", `bytes ${inicio}-${fin}/${datos.length}`)
        .header("Content-Length", fin - inicio + 1)
        .send(datos.subarray(inicio, fin + 1));
    }
    return reply.header("Content-Length", datos.length).send(datos);
  });

  // Contar vistas y clics (el navegador avisa una vez por persona/sesión).
  app.post("/anuncios/:id/evento", { preHandler: [app.authenticate] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const tipo = (request.body as { tipo?: string } | null)?.tipo;
    if (tipo !== "VISTA" && tipo !== "CLIC") return reply.code(400).send({ error: "Evento no válido" });
    const clave = `anuncio:${request.user.usuarioId}:${id}:${tipo}`;
    // Máximo 3 por persona cada 6 horas (evita inflar las cifras).
    if (bloqueadoPor(clave, 3)) return { ok: true };
    sumarIntento(clave, 6 * 3600_000);
    await prisma.anuncio.updateMany({ where: { id }, data: tipo === "VISTA" ? { vistas: { increment: 1 } } : { clics: { increment: 1 } } });
    return { ok: true };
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
