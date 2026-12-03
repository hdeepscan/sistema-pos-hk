import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { randomBytes } from "node:crypto";
import { prisma } from "../lib/prisma.js";
import { verificarSuperAdmin } from "./admin.js";
import {
  calcularNuevoVencimiento,
  diasRestantes,
  estadoSuscripcion,
  NOMBRE_PLAN,
  PLANES,
  sumarDias,
} from "../lib/suscripcion.js";
import { saldoFacturacion } from "../lib/facturacion.js";
import { enviarCorreo } from "../utils/mailer.js";
import { URL_PLATAFORMA } from "../lib/email-bienvenida.js";
import { facturarCobroCentrala, facturarCobroEnSegundoPlano, facturasDePagos, negocioCentrala } from "../lib/facturacion-centrala.js";

// Panel de CENTRALA: control de la suscripción de cada negocio (indicadores, ficha del cliente,
// cambio de plan, pagos manuales y recordatorios de renovación). Solo el dueño de la plataforma.

const escapar = (t: string) =>
  t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

async function auditar(request: FastifyRequest, accion: string, empresaId: string, detalles: unknown) {
  await prisma.adminAuditoria.create({
    data: {
      super_admin_id: (request as any).superAdmin.id,
      accion,
      entidad: "empresas",
      entidad_id: empresaId,
      detalles: JSON.stringify(detalles),
    },
  });
}

function avisar<T>(nombre: string, err: unknown, valor: T): T {
  console.error(`[admin] No se pudo calcular "${nombre}":`, err instanceof Error ? err.message : err);
  return valor;
}

export async function adminSuscripcionesRoutes(app: FastifyInstance) {
  const guardias = { preHandler: [app.authenticate, verificarSuperAdmin] };

  // Indicadores reales del panel (antes eran números escritos a mano).
  app.get("/resumen", guardias, async () => {
    const ahora = new Date();
    const inicioMes = new Date(ahora.getFullYear(), ahora.getMonth(), 1);
    const inicioMesAnterior = new Date(ahora.getFullYear(), ahora.getMonth() - 1, 1);
    const [empresas, pagosMes, pagosMesAnterior, ventasMes, emisor] = await Promise.all([
      prisma.empresa.findMany({
        select: { activo: true, planSuscripcion: true, fechaVencimiento: true, bloqueada_por_admin: true, fechaRegistro: true },
      }),
      prisma.pago
        .findMany({
          where: { estado: "COMPLETADO", fechaPago: { gte: inicioMes } },
          select: { monto: true, tipoPlan: true },
        })
        .catch((err) => avisar("pagos del mes", err, [] as any[])),
      prisma.pago
        .aggregate({
          where: { estado: "COMPLETADO", fechaPago: { gte: inicioMesAnterior, lt: inicioMes } },
          _sum: { monto: true },
        })
        .catch((err) => avisar("pagos del mes pasado", err, { _sum: { monto: 0 } } as any)),
      prisma.venta
        .aggregate({ where: { fecha: { gte: inicioMes } }, _count: { _all: true }, _sum: { total: true } })
        .catch((err) => avisar("ventas del mes", err, { _count: { _all: 0 }, _sum: { total: 0 } } as any)),
      negocioCentrala().catch(() => null),
    ]);

    const conteo: Record<string, number> = { activa: 0, prueba: 0, por_vencer: 0, vencida: 0, bloqueada: 0, sin_vencimiento: 0 };
    for (const e of empresas) conteo[estadoSuscripcion(e)]++;

    const ingresosPorTipo: Record<string, number> = {};
    for (const p of pagosMes) ingresosPorTipo[p.tipoPlan] = (ingresosPorTipo[p.tipoPlan] ?? 0) + Number(p.monto);

    return {
      totalClientes: empresas.length,
      ...conteo,
      // Pagan: activos y por vencer (y los que no tienen fecha, que son cuentas antiguas)
      pagando: conteo.activa + conteo.por_vencer,
      nuevosMes: empresas.filter((e) => e.fechaRegistro >= inicioMes).length,
      ingresosMes: (pagosMes as { monto: unknown }[]).reduce((a: number, p) => a + Number(p.monto), 0),
      pagosMes: pagosMes.length,
      ingresosMesAnterior: Number(pagosMesAnterior._sum.monto ?? 0),
      ingresosPorTipo,
      ventasPlataformaMes: { cantidad: ventasMes._count._all, total: Number(ventasMes._sum.total ?? 0) },
      emisorFacturas: emisor ? { nombre: emisor.nombre, conectado: emisor.conectado } : null,
    };
  });

  // Ficha completa de un negocio.
  app.get("/clientes/:id/ficha", guardias, async (request, reply) => {
    const { id } = request.params as { id: string };
    const empresa = await prisma.empresa.findUnique({
      where: { id },
      select: {
        id: true,
        nombre: true,
        activo: true,
        planSuscripcion: true,
        fechaVencimiento: true,
        fechaRegistro: true,
        celular: true,
        limiteUsuarios: true,
        bloqueada_por_admin: true,
        razon_bloqueo: true,
        fecha_ultimo_bloqueo: true,
        etiquetas: true,
        shopifyConfig: { select: { shopDomain: true } },
        metaConfig: { select: { id: true } },
      },
    });
    if (!empresa) return reply.code(404).send({ error: "Cliente no encontrado" });

    const ahora = new Date();
    const inicioMes = new Date(ahora.getFullYear(), ahora.getMonth(), 1);
    const [usuarios, pagos, ventasMes, ventasTotal, ultimaVenta, productos, clientes, sucursales, canales, historial, facturacion] =
      await Promise.all([
        prisma.usuario.findMany({
          where: { empresaId: id },
          select: { id: true, nombre: true, email: true, rol: true, activo: true, creadoEn: true },
          orderBy: { creadoEn: "asc" },
        }),
        prisma.pago.findMany({
          where: { empresaId: id },
          select: { id: true, referenciaPago: true, estado: true, monto: true, tipoPlan: true, metodoPago: true, fechaPago: true, creado: true, usuariosAdicionales: true },
          orderBy: { creado: "desc" },
          take: 50,
        }),
        prisma.venta.aggregate({ where: { empresaId: id, fecha: { gte: inicioMes } }, _count: { _all: true }, _sum: { total: true } }),
        prisma.venta.count({ where: { empresaId: id } }),
        prisma.venta.findFirst({ where: { empresaId: id }, orderBy: { fecha: "desc" }, select: { fecha: true, total: true } }),
        prisma.producto.count({ where: { empresaId: id } }),
        prisma.cliente.count({ where: { empresaId: id } }),
        prisma.sucursal.count({ where: { empresaId: id, activo: true } }),
        prisma.canalMensajeria.findMany({ where: { empresaId: id, activo: true }, select: { tipo: true, nombre: true } }),
        prisma.adminAuditoria.findMany({ where: { entidad_id: id }, orderBy: { fecha: "desc" }, take: 30 }),
        saldoFacturacion(id).catch(() => null),
      ]);
    const facturas = await facturasDePagos(pagos.filter((p) => p.estado === "COMPLETADO").map((p) => p.id));

    return {
      id: empresa.id,
      nombre: empresa.nombre,
      fechaRegistro: empresa.fechaRegistro,
      celular: empresa.celular,
      etiquetas: empresa.etiquetas,
      suscripcion: {
        plan: empresa.planSuscripcion,
        planNombre: NOMBRE_PLAN[empresa.planSuscripcion] ?? empresa.planSuscripcion,
        estado: estadoSuscripcion(empresa),
        fechaVencimiento: empresa.fechaVencimiento,
        diasRestantes: diasRestantes(empresa.fechaVencimiento, ahora),
        bloqueada: empresa.bloqueada_por_admin,
        razonBloqueo: empresa.razon_bloqueo,
        fechaBloqueo: empresa.fecha_ultimo_bloqueo,
        limiteUsuarios: empresa.limiteUsuarios,
      },
      usuarios,
      pagos: pagos.map((p) => ({ ...p, monto: Number(p.monto), factura: facturas.get(p.id) ?? null })),
      totalPagado: pagos.filter((p) => p.estado === "COMPLETADO").reduce((a, p) => a + Number(p.monto), 0),
      uso: {
        ventasMes: ventasMes._count._all,
        ventasMesTotal: Number(ventasMes._sum.total ?? 0),
        ventasTotal,
        ultimaVenta: ultimaVenta ? { fecha: ultimaVenta.fecha, total: Number(ultimaVenta.total) } : null,
        productos,
        clientes,
        sucursales,
      },
      integraciones: {
        shopify: empresa.shopifyConfig?.shopDomain ?? null,
        metaAnuncios: !!empresa.metaConfig,
        mensajeria: canales,
        facturacionElectronica: facturacion ? { disponibles: facturacion.disponibles, periodoHasta: facturacion.periodoHasta } : null,
      },
      historial: historial.map((h) => ({ id: h.id, accion: h.accion, detalles: h.detalles, fecha: h.fecha })),
    };
  });

  // Cambiar plan, poner fecha exacta, sumar/restar días o cambiar el límite de usuarios.
  app.patch("/clientes/:id/suscripcion", guardias, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as {
      plan?: string;
      fechaVencimiento?: string | null;
      dias?: number;
      limiteUsuarios?: number;
      nota?: string;
    };
    const empresa = await prisma.empresa.findUnique({ where: { id }, select: { fechaVencimiento: true, planSuscripcion: true } });
    if (!empresa) return reply.code(404).send({ error: "Cliente no encontrado" });

    const data: Record<string, unknown> = {};
    if (body.plan !== undefined) {
      if (!(PLANES as readonly string[]).includes(body.plan)) return reply.code(400).send({ error: "Plan no válido" });
      data.planSuscripcion = body.plan;
      data.plan = body.plan;
      data.tipo_licencia = body.plan;
    }
    let nuevaFecha: Date | null | undefined;
    if (body.fechaVencimiento !== undefined) {
      if (body.fechaVencimiento === null || body.fechaVencimiento === "") {
        nuevaFecha = null; // nunca vence
      } else {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(body.fechaVencimiento);
        if (!m) return reply.code(400).send({ error: "Fecha no válida" });
        // Vence al final de ese día, hora de Colombia (UTC-5).
        nuevaFecha = new Date(`${m[1]}-${m[2]}-${m[3]}T23:59:59-05:00`);
      }
    } else if (body.dias !== undefined) {
      const dias = Math.round(Number(body.dias));
      if (!Number.isFinite(dias) || dias === 0 || Math.abs(dias) > 3650) return reply.code(400).send({ error: "Días no válidos" });
      nuevaFecha = sumarDias(empresa.fechaVencimiento, dias);
    }
    if (nuevaFecha !== undefined) {
      data.fechaVencimiento = nuevaFecha;
      data.dias_restantes = Math.max(0, diasRestantes(nuevaFecha) ?? 0);
      if (!nuevaFecha || nuevaFecha > new Date()) data.estado = "activa";
    }
    if (body.limiteUsuarios !== undefined) {
      const limite = Math.round(Number(body.limiteUsuarios));
      if (!Number.isFinite(limite) || limite < 1 || limite > 500) return reply.code(400).send({ error: "Límite de usuarios no válido" });
      data.limiteUsuarios = limite;
    }
    if (Object.keys(data).length === 0) return reply.code(400).send({ error: "No hay cambios" });

    await prisma.empresa.update({ where: { id }, data });
    await auditar(request, "CAMBIAR_SUSCRIPCION", id, {
      antes: { plan: empresa.planSuscripcion, fechaVencimiento: empresa.fechaVencimiento },
      cambios: { ...body },
    });
    return { ok: true };
  });

  // Pago recibido por fuera de Wompi (transferencia, Nequi, efectivo): queda en el historial y
  // extiende la suscripción igual que un pago en línea.
  app.post("/clientes/:id/pago-manual", guardias, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { plan?: string; monto?: number; metodo?: string; referencia?: string; nota?: string };
    if (!body.plan || !(PLANES as readonly string[]).includes(body.plan) || body.plan === "TRIAL_5D") {
      return reply.code(400).send({ error: "Elige el plan que pagó (mensual, trimestral o anual)" });
    }
    const monto = Number(body.monto);
    if (!Number.isFinite(monto) || monto <= 0 || monto > 100_000_000) return reply.code(400).send({ error: "Monto no válido" });
    const metodo = String(body.metodo ?? "Transferencia").trim().slice(0, 40) || "Transferencia";

    const empresa = await prisma.empresa.findUnique({ where: { id }, select: { fechaVencimiento: true } });
    if (!empresa) return reply.code(404).send({ error: "Cliente no encontrado" });

    const nuevaFecha = calcularNuevoVencimiento(body.plan, empresa.fechaVencimiento);
    const ahora = new Date();
    const referencia = `MANUAL-${ahora.getTime()}-${randomBytes(3).toString("hex")}`;
    const [pagoCreado] = await prisma.$transaction([
      prisma.pago.create({
        data: {
          empresaId: id,
          referenciaPago: referencia,
          estado: "COMPLETADO",
          monto,
          tipoPlan: body.plan as any,
          metodoPago: `Manual · ${metodo}`,
          transaccionId: body.referencia ? String(body.referencia).slice(0, 100) : null,
          fechaPago: ahora,
          datosRegistro: JSON.stringify({ tipoCompra: "PAGO_MANUAL", nota: body.nota ? String(body.nota).slice(0, 500) : null }),
        },
      }),
      prisma.empresa.update({
        where: { id },
        data: {
          planSuscripcion: body.plan,
          plan: body.plan,
          tipo_licencia: body.plan,
          fechaVencimiento: nuevaFecha,
          dias_restantes: Math.max(0, diasRestantes(nuevaFecha) ?? 0),
          estado: "activa",
        },
      }),
    ]);
    await auditar(request, "PAGO_MANUAL", id, { plan: body.plan, monto, metodo, referencia: body.referencia ?? null, nuevaFecha });
    facturarCobroEnSegundoPlano(pagoCreado.id);
    return { ok: true, fechaVencimiento: nuevaFecha };
  });

  // Facturar un cobro a mano: cobros hechos antes de conectar la cuenta de CENTRALA, o reintentar.
  app.post("/pagos/:pagoId/facturar", guardias, async (request, reply) => {
    const { pagoId } = request.params as { pagoId: string };
    try {
      const r = await facturarCobroCentrala(pagoId);
      if (r.estado === "SIN_CONEXION" || r.estado === "OMITIDO") return reply.code(400).send({ error: r.motivo });
      return r;
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : "No se pudo facturar el cobro" });
    }
  });

  // Recordatorio de renovación por correo al administrador de cada negocio elegido.
  app.post("/recordatorios", guardias, async (request, reply) => {
    const { empresaIds } = (request.body ?? {}) as { empresaIds?: string[] };
    if (!Array.isArray(empresaIds) || empresaIds.length === 0 || empresaIds.length > 200) {
      return reply.code(400).send({ error: "Elige a quién enviar el recordatorio" });
    }
    const empresas = await prisma.empresa.findMany({
      where: { id: { in: empresaIds } },
      select: {
        id: true,
        nombre: true,
        planSuscripcion: true,
        fechaVencimiento: true,
        usuarios: { where: { rol: "ADMIN", activo: true }, select: { nombre: true, email: true } },
      },
    });
    const enviados: string[] = [];
    const fallidos: { nombre: string; motivo: string }[] = [];
    for (const e of empresas) {
      if (e.usuarios.length === 0) {
        fallidos.push({ nombre: e.nombre, motivo: "No tiene administrador activo" });
        continue;
      }
      const dias = diasRestantes(e.fechaVencimiento);
      const fecha = e.fechaVencimiento?.toLocaleDateString("es-CO", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Bogota" });
      const frase =
        dias === null
          ? "Queremos recordarte que puedes renovar tu plan de CENTRALA en cualquier momento."
          : dias <= 0
            ? `Tu plan de CENTRALA venció el <strong>${fecha}</strong>. Tu cuenta quedó en modo solo consulta: puedes ver tu información, pero para seguir vendiendo debes renovar.`
            : `Tu plan de CENTRALA vence el <strong>${fecha}</strong> (${dias === 1 ? "mañana" : `en ${dias} días`}). Renueva a tiempo para no interrumpir tus ventas; los días que te quedan se suman al nuevo periodo.`;
      for (const u of e.usuarios) {
        const html = `<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;background:#f8fafc;padding:24px;color:#0f172a">
<div style="max-width:520px;margin:auto;background:#fff;border-radius:12px;padding:28px;border:1px solid #e2e8f0">
<img src="${URL_PLATAFORMA}/email/centrala-logo.png" alt="CENTRALA" style="height:36px;margin-bottom:16px">
<h2 style="margin:0 0 12px">Hola ${escapar(u.nombre)},</h2>
<p style="line-height:1.6">${frase}</p>
<p style="line-height:1.6">Negocio: <strong>${escapar(e.nombre)}</strong><br>Plan actual: ${NOMBRE_PLAN[e.planSuscripcion] ?? e.planSuscripcion}</p>
<p style="text-align:center;margin:28px 0"><a href="${URL_PLATAFORMA}/#/suscripcion" style="background:#2563eb;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:bold">Renovar mi plan</a></p>
<p style="font-size:13px;color:#64748b">Si ya pagaste, ignora este mensaje. ¿Dudas? Responde este correo.</p>
</div></body></html>`;
        try {
          await enviarCorreo(u.email, dias !== null && dias <= 0 ? "Tu plan de CENTRALA venció" : "Tu plan de CENTRALA está por vencer", html);
          enviados.push(`${e.nombre} (${u.email})`);
        } catch (err) {
          fallidos.push({ nombre: `${e.nombre} (${u.email})`, motivo: err instanceof Error ? err.message : "Error enviando" });
        }
      }
      await auditar(request, "RECORDATORIO_RENOVACION", e.id, { dias });
    }
    return { enviados, fallidos };
  });
}

