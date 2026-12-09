import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import {
  GRUPOS_PUC,
  ORIGENES_AUTO,
  asegurarPlanCuentas,
  finDiaCO,
  inicioDiaCO,
  saldoSegunNaturaleza,
  sincronizarContabilidad,
  ymdCO,
} from "../lib/contabilidad-auto.js";

// Contabilidad: plan de cuentas, libro diario, mayor e informes. Los asientos de
// las operaciones los arma sola la sincronizacion (lib/contabilidad-auto.ts);
// aqui solo se crean a mano los asientos de ajuste.

const r2 = (n: number) => Math.round(n * 100) / 100;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

function puede(req: FastifyRequest, reply: FastifyReply, permiso: "contabilidad.ver" | "contabilidad.administrar") {
  if (req.user.permisos.includes(permiso)) return true;
  reply.code(403).send({ error: "No tienes permiso para Contabilidad" });
  return false;
}

// Rango de fechas (dias de Colombia). Por defecto, el mes en curso.
function rango(q: { desde?: string; hasta?: string }) {
  const hoy = ymdCO(new Date());
  const desde = q.desde && YMD.test(q.desde) ? q.desde : `${hoy.slice(0, 7)}-01`;
  const hasta = q.hasta && YMD.test(q.hasta) ? q.hasta : hoy;
  return { desde, hasta, ini: inicioDiaCO(desde), fin: finDiaCO(hasta) };
}

const LineaSchema = z.object({
  cuentaId: z.string().min(1),
  descripcion: z.string().max(200).optional().nullable(),
  debe: z.coerce.number().min(0).default(0),
  haber: z.coerce.number().min(0).default(0),
});
const AsientoSchema = z.object({
  fecha: z.string().regex(YMD),
  descripcion: z.string().trim().min(1).max(200),
  referencia: z.string().max(60).optional().nullable(),
  lineas: z.array(LineaSchema).min(2),
});
const CuentaSchema = z.object({
  codigo: z.string().trim().regex(/^\d{4,10}$/, "El código debe tener solo números (4 a 10)"),
  nombre: z.string().trim().min(2).max(120),
  tipo: z.enum(["ACTIVO", "PASIVO", "PATRIMONIO", "INGRESO", "GASTO"]),
  descripcion: z.string().max(200).optional().nullable(),
});

export async function contabilidadRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  // Estado general: desde cuando se lleva y que falta revisar.
  app.get("/contabilidad/estado", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.ver")) return;
    const { empresaId } = req.user;
    const sync = await sincronizarContabilidad(empresaId, true);
    const emp = await prisma.empresa.findUnique({ where: { id: empresaId }, select: { contabilidadDesde: true } });
    const sinCuenta = await prisma.lineaAsiento.aggregate({
      where: {
        cuenta: { empresaId, codigo: "111095" },
        conciliacion: null,
        asiento: { estado: "CONTABILIZADO" },
      },
      _sum: { debe: true, haber: true },
      _count: true,
    });
    const asientos = await prisma.asientoContable.count({ where: { empresaId } });
    return {
      desde: emp?.contabilidadDesde ? ymdCO(emp.contabilidadDesde) : null,
      asientos,
      sync,
      sinCuenta: {
        cantidad: sinCuenta._count,
        valor: r2(Number(sinCuenta._sum.debe ?? 0) - Number(sinCuenta._sum.haber ?? 0)),
      },
    };
  });

  // Cambiar desde cuando se lleva la contabilidad (para traer meses anteriores).
  app.patch("/contabilidad/desde", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.administrar")) return;
    const p = z.object({ fecha: z.string().regex(YMD) }).safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Fecha no válida" });
    const fecha = inicioDiaCO(p.data.fecha);
    if (fecha > new Date()) return reply.code(400).send({ error: "La fecha no puede ser futura" });
    await prisma.empresa.update({ where: { id: req.user.empresaId }, data: { contabilidadDesde: fecha } });
    const sync = await sincronizarContabilidad(req.user.empresaId, true);
    return { ok: true, sync };
  });

  app.post("/contabilidad/sincronizar", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.ver")) return;
    return { sync: await sincronizarContabilidad(req.user.empresaId, true) };
  });

  // ===== PLAN DE CUENTAS =====

  app.get("/contabilidad/cuentas", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.ver")) return;
    await asegurarPlanCuentas(req.user.empresaId);
    return prisma.cuentaContable.findMany({ where: { empresaId: req.user.empresaId }, orderBy: { codigo: "asc" } });
  });

  app.post("/contabilidad/cuentas", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.administrar")) return;
    const p = CuentaSchema.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: p.error.issues[0]?.message ?? "Datos no válidos" });
    try {
      const cuenta = await prisma.cuentaContable.create({ data: { empresaId: req.user.empresaId, codigo: p.data.codigo!, nombre: p.data.nombre!, tipo: p.data.tipo!, descripcion: p.data.descripcion ?? null } });
      return reply.code(201).send(cuenta);
    } catch (err: any) {
      if (err?.code === "P2002") return reply.code(400).send({ error: "Ya existe una cuenta con ese código" });
      throw err;
    }
  });

  app.patch("/contabilidad/cuentas/:id", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.administrar")) return;
    const { id } = req.params as { id: string };
    const p = z.object({ nombre: z.string().trim().min(2).max(120).optional(), activa: z.boolean().optional() }).safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Datos no válidos" });
    const c = await prisma.cuentaContable.findFirst({ where: { id, empresaId: req.user.empresaId } });
    if (!c) return reply.code(404).send({ error: "Cuenta no encontrada" });
    if (c.sistema && p.data.activa === false) return reply.code(400).send({ error: "Las cuentas de CENTRALA no se pueden desactivar" });
    return prisma.cuentaContable.update({ where: { id }, data: p.data });
  });

  // ===== LIBRO DIARIO =====

  app.get("/contabilidad/asientos", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.ver")) return;
    const { empresaId } = req.user;
    await sincronizarContabilidad(empresaId);
    const q = req.query as { desde?: string; hasta?: string; origen?: string; buscar?: string; pagina?: string };
    const { ini, fin } = rango(q);
    const pagina = Math.max(1, Number(q.pagina) || 1);
    const where: any = { empresaId, fecha: { gte: ini, lte: fin } };
    if (q.origen === "MANUAL") where.origen = null;
    else if (q.origen) where.origen = q.origen;
    if (q.buscar?.trim()) {
      where.OR = [
        { descripcion: { contains: q.buscar.trim(), mode: "insensitive" } },
        { referencia: { contains: q.buscar.trim(), mode: "insensitive" } },
      ];
    }
    const [total, asientos] = await Promise.all([
      prisma.asientoContable.count({ where }),
      prisma.asientoContable.findMany({
        where,
        include: { lineas: { include: { cuenta: { select: { codigo: true, nombre: true } } }, orderBy: { orden: "asc" } } },
        orderBy: [{ fecha: "desc" }, { creadoEn: "desc" }],
        skip: (pagina - 1) * 50,
        take: 50,
      }),
    ]);
    return { total, pagina, paginas: Math.max(1, Math.ceil(total / 50)), asientos };
  });

  // Asiento manual (ajustes). Queda contabilizado de una vez.
  app.post("/contabilidad/asientos", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.administrar")) return;
    const { empresaId } = req.user;
    const p = AsientoSchema.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Revisa la fecha, la descripción y las líneas" });
    const lineas = p.data.lineas.filter((l) => l.debe > 0 || l.haber > 0);
    if (lineas.length < 2) return reply.code(400).send({ error: "El asiento necesita al menos dos líneas con valor" });
    if (lineas.some((l) => l.debe > 0 && l.haber > 0))
      return reply.code(400).send({ error: "Cada línea va al debe o al haber, no a los dos" });
    const debe = r2(lineas.reduce((s, l) => s + l.debe, 0));
    const haber = r2(lineas.reduce((s, l) => s + l.haber, 0));
    if (Math.abs(debe - haber) > 0.009) return reply.code(400).send({ error: "El debe y el haber no suman lo mismo" });
    const ids = [...new Set(lineas.map((l) => l.cuentaId))];
    const propias = await prisma.cuentaContable.count({ where: { empresaId, id: { in: ids } } });
    if (propias !== ids.length) return reply.code(400).send({ error: "Alguna cuenta no existe" });
    const asiento = await prisma.asientoContable.create({
      data: {
        empresaId,
        fecha: new Date(`${p.data.fecha}T12:00:00-05:00`),
        descripcion: p.data.descripcion,
        referencia: p.data.referencia || null,
        estado: "CONTABILIZADO",
        contabilizadoEn: new Date(),
        totalDebe: debe,
        totalHaber: haber,
        lineas: {
          create: lineas.map((l, orden) => ({ cuentaId: l.cuentaId, descripcion: l.descripcion || null, debe: l.debe, haber: l.haber, orden })),
        },
      },
    });
    return reply.code(201).send(asiento);
  });

  app.post("/contabilidad/asientos/:id/contabilizar", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.administrar")) return;
    const { id } = req.params as { id: string };
    const a = await prisma.asientoContable.findFirst({ where: { id, empresaId: req.user.empresaId } });
    if (!a) return reply.code(404).send({ error: "Asiento no encontrado" });
    if (a.estado !== "BORRADOR") return reply.code(400).send({ error: "Solo se contabilizan borradores" });
    return prisma.asientoContable.update({ where: { id }, data: { estado: "CONTABILIZADO", contabilizadoEn: new Date() } });
  });

  // Borrar un asiento manual (los automaticos se corrigen desde su operacion).
  app.delete("/contabilidad/asientos/:id", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.administrar")) return;
    const { id } = req.params as { id: string };
    const a = await prisma.asientoContable.findFirst({
      where: { id, empresaId: req.user.empresaId },
      include: { lineas: { select: { conciliacion: { select: { id: true } } } } },
    });
    if (!a) return reply.code(404).send({ error: "Asiento no encontrado" });
    if (a.origen && ORIGENES_AUTO.includes(a.origen))
      return reply.code(400).send({ error: "Este asiento lo hace CENTRALA solo. Corrige la venta, el gasto o la compra que lo generó." });
    if (a.lineas.some((l) => l.conciliacion))
      return reply.code(400).send({ error: "Este asiento está conciliado con el banco. Deshaz la conciliación primero." });
    await prisma.asientoContable.delete({ where: { id } });
    return { ok: true };
  });

  // ===== INFORMES =====

  // Saldos por cuenta: anterior al periodo, movimientos del periodo y final.
  // Con esto el frontend arma balance de prueba, estado de resultados y balance general.
  app.get("/contabilidad/informe", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.ver")) return;
    const { empresaId } = req.user;
    await sincronizarContabilidad(empresaId);
    const { desde, hasta, ini, fin } = rango(req.query as any);
    const base = { empresaId, estado: "CONTABILIZADO" as const };
    const [cuentas, antes, periodo] = await Promise.all([
      prisma.cuentaContable.findMany({ where: { empresaId }, orderBy: { codigo: "asc" } }),
      prisma.lineaAsiento.groupBy({
        by: ["cuentaId"],
        where: { asiento: { ...base, fecha: { lt: ini } } },
        _sum: { debe: true, haber: true },
      }),
      prisma.lineaAsiento.groupBy({
        by: ["cuentaId"],
        where: { asiento: { ...base, fecha: { gte: ini, lte: fin } } },
        _sum: { debe: true, haber: true },
      }),
    ]);
    const mAntes = new Map(antes.map((g) => [g.cuentaId, g._sum]));
    const mPer = new Map(periodo.map((g) => [g.cuentaId, g._sum]));
    const filas = cuentas
      .map((c) => {
        const a = mAntes.get(c.id);
        const p = mPer.get(c.id);
        const anterior = r2(saldoSegunNaturaleza(c.tipo, Number(a?.debe ?? 0), Number(a?.haber ?? 0)));
        const debe = r2(Number(p?.debe ?? 0));
        const haber = r2(Number(p?.haber ?? 0));
        const final = r2(anterior + saldoSegunNaturaleza(c.tipo, debe, haber));
        return { id: c.id, codigo: c.codigo, nombre: c.nombre, tipo: c.tipo, anterior, debe, haber, final };
      })
      .filter((f) => f.anterior || f.debe || f.haber || f.final);
    return { desde, hasta, grupos: GRUPOS_PUC, cuentas: filas };
  });

  // Libro mayor de una cuenta, con saldo corrido.
  app.get("/contabilidad/mayor", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.ver")) return;
    const { empresaId } = req.user;
    await sincronizarContabilidad(empresaId);
    const q = req.query as { cuentaId?: string; desde?: string; hasta?: string };
    const { desde, hasta, ini, fin } = rango(q);
    const cuenta = await prisma.cuentaContable.findFirst({ where: { id: q.cuentaId ?? "", empresaId } });
    if (!cuenta) return reply.code(404).send({ error: "Elige una cuenta" });
    const base = { empresaId, estado: "CONTABILIZADO" as const };
    const previo = await prisma.lineaAsiento.aggregate({
      where: { cuentaId: cuenta.id, asiento: { ...base, fecha: { lt: ini } } },
      _sum: { debe: true, haber: true },
    });
    const lineas = await prisma.lineaAsiento.findMany({
      where: { cuentaId: cuenta.id, asiento: { ...base, fecha: { gte: ini, lte: fin } } },
      include: { asiento: { select: { fecha: true, descripcion: true, referencia: true, origen: true } } },
      orderBy: [{ asiento: { fecha: "asc" } }, { orden: "asc" }],
      take: 3000,
    });
    let saldo = r2(saldoSegunNaturaleza(cuenta.tipo, Number(previo._sum.debe ?? 0), Number(previo._sum.haber ?? 0)));
    const saldoAnterior = saldo;
    const movimientos = lineas.map((l) => {
      const debe = Number(l.debe);
      const haber = Number(l.haber);
      saldo = r2(saldo + saldoSegunNaturaleza(cuenta.tipo, debe, haber));
      return {
        fecha: l.asiento.fecha,
        descripcion: l.descripcion ? `${l.asiento.descripcion} · ${l.descripcion}` : l.asiento.descripcion,
        referencia: l.asiento.referencia,
        origen: l.asiento.origen,
        debe,
        haber,
        saldo,
      };
    });
    return { desde, hasta, cuenta, saldoAnterior, saldoFinal: saldo, movimientos, recortado: lineas.length === 3000 };
  });
}
