import type { FastifyInstance, FastifyReply } from "fastify";
import { prisma } from "../lib/prisma.js";
import { wompiService } from "../services/wompiService.js";
import { URL_PLATAFORMA } from "../lib/email-bienvenida.js";
import { NOMBRE_PLAN } from "../lib/suscripcion.js";
import { bloqueadoPor, ipCliente, sumarIntento } from "../lib/limite-intentos.js";
import { calcularEstadoCobro, leerDiasGracia, leerTokenPago, linkPago, planARenovar, precioDePlan } from "../lib/cobranza.js";

// Cobranza: estado del plan para el banner de la app y el link de pago directo a Wompi
// (el de los correos: no pide iniciar sesión).

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function pagina(reply: FastifyReply, titulo: string, cuerpo: string, opciones: { refrescar?: number; codigo?: number } = {}) {
  reply
    .code(opciones.codigo ?? 200)
    .header("Content-Type", "text/html; charset=utf-8")
    .header("Cache-Control", "no-store")
    .header("X-Robots-Tag", "noindex")
    .send(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${opciones.refrescar ? `<meta http-equiv="refresh" content="${opciones.refrescar}">` : ""}<title>${esc(titulo)} · CENTRALA</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;600;800&display=swap" rel="stylesheet">
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;font-family:'Plus Jakarta Sans',Arial,sans-serif;color:#0f172a;
background:#f2f6fd radial-gradient(circle at 20% 10%,rgba(47,140,255,.18),transparent 40%) ,radial-gradient(circle at 90% 90%,rgba(47,227,255,.16),transparent 40%)}
.c{background:#fff;max-width:460px;width:100%;border-radius:24px;padding:34px 28px;text-align:center;box-shadow:0 34px 70px -24px rgba(8,20,51,.4)}
img{height:36px;margin-bottom:18px}h1{font-size:24px;margin:0 0 10px;color:#081433}p{color:#3d4b66;line-height:1.6;margin:0 0 18px}
a.b{display:inline-block;background:linear-gradient(120deg,#1F5BFF 0%,#2F8CFF 45%,#2FE3FF 100%);color:#fff;text-decoration:none;font-weight:800;padding:14px 30px;border-radius:999px}
.i{font-size:46px;margin-bottom:6px}.s{font-size:13px;color:#8a97ad;margin:14px 0 0}
</style></head><body><div class="c"><img src="${URL_PLATAFORMA}/email/centrala-logo.png" alt="CENTRALA">${cuerpo}</div></body></html>`);
}

export async function cobranzaRoutes(app: FastifyInstance) {
  // Estado del plan para el aviso dentro de CENTRALA.
  app.get("/cobro/estado", { preHandler: [app.authenticate] }, async (request) => {
    const e = await prisma.empresa.findUnique({
      where: { id: request.user.empresaId },
      select: { id: true, planSuscripcion: true, fechaVencimiento: true },
    });
    if (!e) return { fase: "sin_vencimiento" };
    const estado = calcularEstadoCobro(e.fechaVencimiento, e.planSuscripcion, await leerDiasGracia());
    const plan = planARenovar(e.planSuscripcion);
    const necesitaLink = estado.fase !== "al_dia" && estado.fase !== "sin_vencimiento";
    return {
      ...estado,
      fechaVencimiento: e.fechaVencimiento,
      plan: e.planSuscripcion,
      planRenovar: plan,
      planRenovarNombre: NOMBRE_PLAN[plan] ?? plan,
      monto: necesitaLink ? await precioDePlan(plan) : null,
      linkPago: necesitaLink ? linkPago(e.id) : null,
    };
  });

  // Link de pago directo: crea la orden de renovación y manda a Wompi.
  app.get("/pagar/:token", async (request, reply) => {
    const ip = ipCliente(request);
    if (bloqueadoPor(`pagar:${ip}`, 30)) {
      return pagina(reply, "Espera un momento", `<div class="i">⏳</div><h1>Espera un momento</h1><p>Abriste el link muchas veces. Intenta de nuevo en unos minutos.</p>`, { codigo: 429 });
    }
    sumarIntento(`pagar:${ip}`, 60 * 60_000);
    const empresaId = leerTokenPago((request.params as { token: string }).token);
    const empresa = empresaId
      ? await prisma.empresa.findUnique({
          where: { id: empresaId },
          select: { id: true, nombre: true, planSuscripcion: true, activo: true, usuarios: { where: { rol: "ADMIN", activo: true }, select: { nombre: true, email: true, }, take: 1 }, celular: true },
        })
      : null;
    if (!empresa || !empresa.activo) {
      return pagina(
        reply,
        "Link vencido",
        `<div class="i">🔗</div><h1>Este link ya no sirve</h1><p>Los links de pago duran 20 días. Entra a CENTRALA y renueva desde <b>Mi plan</b>, o escríbenos a soporte.</p><a class="b" href="${URL_PLATAFORMA}/#/suscripcion">Entrar a CENTRALA</a>`,
        { codigo: 410 }
      );
    }
    const plan = planARenovar(empresa.planSuscripcion);
    const monto = await precioDePlan(plan);
    if (!monto) return pagina(reply, "Plan no disponible", `<h1>Ese plan no está disponible</h1><p>Entra a CENTRALA para elegir otro plan.</p><a class="b" href="${URL_PLATAFORMA}/#/suscripcion">Ver planes</a>`, { codigo: 404 });

    const referenciaPago = `POS-${empresa.id}-${Date.now()}`;
    const admin = empresa.usuarios[0];
    try {
      const orden = await wompiService.crearOrdenPago({
        empresaId: empresa.id,
        referenciaPago,
        tipoPlan: plan as any,
        monto,
        usuariosAdicionales: 0,
        email: admin?.email ?? "",
        nombre: admin?.nombre ?? empresa.nombre,
        telefono: empresa.celular ?? "",
        redirectUrl: `${URL_PLATAFORMA}/pagar/listo/${referenciaPago}`,
      });
      await prisma.pago.create({
        data: { empresaId: empresa.id, referenciaPago, estado: "PENDIENTE", monto, tipoPlan: plan as any, usuariosAdicionales: 0 },
      });
      return reply.header("Cache-Control", "no-store").redirect(orden.url);
    } catch (err) {
      request.log.error({ err }, "No se pudo crear el pago desde el link");
      return pagina(reply, "Error", `<div class="i">⚠️</div><h1>No pudimos abrir el pago</h1><p>Intenta de nuevo en un momento o entra a CENTRALA para renovar.</p><a class="b" href="${URL_PLATAFORMA}/#/suscripcion">Entrar a CENTRALA</a>`, { codigo: 502 });
    }
  });

  // A donde vuelve Wompi: muestra si el pago quedó (se refresca solo mientras llega la confirmación).
  app.get("/pagar/listo/:ref", async (request, reply) => {
    const { ref } = request.params as { ref: string };
    const intento = Math.min(20, Number((request.query as { n?: string }).n) || 0);
    const pago = /^POS-[\w-]{10,80}$/.test(ref)
      ? await prisma.pago.findUnique({ where: { referenciaPago: ref }, select: { estado: true, tipoPlan: true, empresaId: true } })
      : null;
    const empresaPago = pago?.empresaId ? await prisma.empresa.findUnique({ where: { id: pago.empresaId }, select: { nombre: true, fechaVencimiento: true } }) : null;
    if (!pago) return pagina(reply, "Pago no encontrado", `<h1>No encontramos ese pago</h1><a class="b" href="${URL_PLATAFORMA}">Entrar a CENTRALA</a>`, { codigo: 404 });
    if (pago.estado === "COMPLETADO") {
      const hasta = empresaPago?.fechaVencimiento?.toLocaleDateString("es-CO", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Bogota" });
      return pagina(
        reply,
        "Pago recibido",
        `<div class="i">🎉</div><h1>¡Pago recibido!</h1><p>${esc(empresaPago?.nombre ?? "Tu negocio")} ya tiene su plan ${NOMBRE_PLAN[pago.tipoPlan] ?? ""} activo${hasta ? ` hasta el <b>${hasta}</b>` : ""}. Ya puedes seguir vendiendo.</p><a class="b" href="${URL_PLATAFORMA}">Entrar a CENTRALA</a><p class="s">Te llegará la factura a tu correo.</p>`
      );
    }
    if (intento >= 20 || pago.estado === "FALLIDO") {
      return pagina(
        reply,
        "Pago sin confirmar",
        `<div class="i">🕐</div><h1>Aún no vemos el pago</h1><p>Si Wompi te lo aprobó, se activa solo en unos minutos (PSE puede tardar un poco). Si fue rechazado, puedes intentar de nuevo desde el link del correo.</p><a class="b" href="${URL_PLATAFORMA}">Entrar a CENTRALA</a>`
      );
    }
    reply.header("Refresh", `4; url=${URL_PLATAFORMA}/pagar/listo/${ref}?n=${intento + 1}`);
    return pagina(reply, "Confirmando pago", `<div class="i">⏳</div><h1>Confirmando tu pago…</h1><p>Esto toma unos segundos. No cierres esta página.</p>`, {});
  });
}


