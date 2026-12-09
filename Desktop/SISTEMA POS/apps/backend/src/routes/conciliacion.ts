import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { asegurarPlanCuentas, ymdCO } from "../lib/contabilidad-auto.js";
import {
  aplicarSugerencia,
  asegurarReglas,
  conciliarAutomatico,
  conciliarConLineas,
  crearDesdeMovimiento,
  deshacerConciliacion,
  importarExtracto,
  normalizar,
  reporteConciliacion,
  type Sugerencia,
} from "../lib/conciliacion.js";

// Conciliacion bancaria: cargar extractos, cruzarlos con CENTRALA, reglas,
// reporte del mes y cierre. Incluida para todos los planes.

function puede(req: FastifyRequest, reply: FastifyReply, permiso: "contabilidad.ver" | "contabilidad.administrar") {
  if (req.user.permisos.includes(permiso)) return true;
  reply.code(403).send({ error: "No tienes permiso para la conciliación bancaria" });
  return false;
}

const MES = /^\d{4}-\d{2}$/;

async function cuentaPropia(empresaId: string, id: string) {
  return prisma.cuentaBancaria.findFirst({ where: { id, empresaId } });
}

// Los errores del motor se muestran tal cual (ya vienen en espanol y claros).
async function intentar<T>(reply: FastifyReply, fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : "No se pudo completar" });
  }
}

const ImportarSchema = z.object({
  nombreArchivo: z.string().min(1).max(200),
  formato: z.string().max(60).optional().nullable(),
  saldoFinal: z.number().finite().optional().nullable(),
  filas: z
    .array(
      z.object({
        fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        descripcion: z.string().max(500).default(""),
        referencia: z.string().max(120).optional().nullable(),
        valor: z.number().finite(),
        saldo: z.number().finite().optional().nullable(),
      }),
    )
    .min(1)
    .max(20000),
});

const ReglaSchema = z.object({
  nombre: z.string().trim().min(2).max(80),
  patron: z.string().trim().min(2).max(300),
  sentido: z.enum(["CARGO", "ABONO", "AMBOS"]),
  cuentaCodigo: z.string().trim().min(4).max(12),
  activa: z.boolean().optional(),
});

export async function conciliacionRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  // Tablero: una tarjeta por cuenta bancaria.
  app.get("/conciliacion/resumen", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.ver")) return;
    const { empresaId } = req.user;
    await asegurarPlanCuentas(empresaId);
    const cuentas = await prisma.cuentaBancaria.findMany({ where: { empresaId, activa: true }, orderBy: { creadoEn: "asc" } });
    const porEstado = await prisma.movimientoBancario.groupBy({
      by: ["cuentaBancariaId", "estado"],
      where: { empresaId },
      _count: true,
    });
    const sugeridos = await prisma.movimientoBancario.groupBy({
      by: ["cuentaBancariaId"],
      where: { empresaId, estado: "PENDIENTE", sugerencia: { not: null } },
      _count: true,
    });
    const autos = await prisma.movimientoBancario.groupBy({
      by: ["cuentaBancariaId"],
      where: { empresaId, estado: "CONCILIADO", metodo: { in: ["AUTO", "REGLA"] } },
      _count: true,
    });
    const ultimos = await prisma.extractoBancario.findMany({
      where: { empresaId },
      orderBy: { creadoEn: "desc" },
      distinct: ["cuentaBancariaId"],
      select: { cuentaBancariaId: true, creadoEn: true, fechaHasta: true, nombreArchivo: true },
    });
    const n = (id: string, estado: string) => porEstado.find((g) => g.cuentaBancariaId === id && g.estado === estado)?._count ?? 0;
    return cuentas.map((c) => {
      const conciliados = n(c.id, "CONCILIADO");
      const pendientes = n(c.id, "PENDIENTE");
      const ignorados = n(c.id, "IGNORADO");
      const total = conciliados + pendientes + ignorados;
      const ult = ultimos.find((u) => u.cuentaBancariaId === c.id);
      return {
        id: c.id,
        nombre: c.nombre,
        banco: c.banco,
        numeroCuenta: c.numeroCuenta,
        tipoCuenta: c.tipoCuenta,
        total,
        conciliados,
        pendientes,
        ignorados,
        sugeridos: sugeridos.find((g) => g.cuentaBancariaId === c.id)?._count ?? 0,
        automaticos: autos.find((g) => g.cuentaBancariaId === c.id)?._count ?? 0,
        avance: total ? Math.round(((conciliados + ignorados) / total) * 100) : null,
        ultimoExtracto: ult ? { fecha: ult.creadoEn, hasta: ult.fechaHasta ? ymdCO(ult.fechaHasta) : null, archivo: ult.nombreArchivo } : null,
      };
    });
  });

  // Cargar extracto: guarda las lineas nuevas y corre el cruce automatico.
  app.post("/conciliacion/cuentas/:id/importar", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.administrar")) return;
    const { empresaId } = req.user;
    const { id } = req.params as { id: string };
    if (!(await cuentaPropia(empresaId, id))) return reply.code(404).send({ error: "Cuenta no encontrada" });
    const p = ImportarSchema.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "El archivo no tiene el formato esperado" });
    return intentar(reply, async () => {
      const imp = await importarExtracto(empresaId, id, {
        nombreArchivo: p.data.nombreArchivo!,
        formato: p.data.formato,
        saldoFinal: p.data.saldoFinal,
        filas: p.data.filas as any,
      });
      const auto = await conciliarAutomatico(empresaId, id);
      return { ...imp, ...auto };
    });
  });

  app.post("/conciliacion/cuentas/:id/auto", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.administrar")) return;
    const { id } = req.params as { id: string };
    if (!(await cuentaPropia(req.user.empresaId, id))) return reply.code(404).send({ error: "Cuenta no encontrada" });
    return intentar(reply, () => conciliarAutomatico(req.user.empresaId, id));
  });

  // Movimientos del banco (con lo que los explica o la sugerencia).
  app.get("/conciliacion/cuentas/:id/movimientos", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.ver")) return;
    const { empresaId } = req.user;
    const { id } = req.params as { id: string };
    const q = req.query as { estado?: string; mes?: string; buscar?: string };
    if (!(await cuentaPropia(empresaId, id))) return reply.code(404).send({ error: "Cuenta no encontrada" });
    const where: any = { empresaId, cuentaBancariaId: id };
    if (q.estado === "SUGERIDO") Object.assign(where, { estado: "PENDIENTE", sugerencia: { not: null } });
    else if (q.estado === "SIN_PAREJA") Object.assign(where, { estado: "PENDIENTE", sugerencia: null });
    else if (q.estado) where.estado = q.estado;
    if (q.mes && MES.test(q.mes)) {
      const [y, m] = q.mes.split("-").map(Number);
      const ultimo = new Date(Date.UTC(y, m, 0)).getUTCDate();
      where.fecha = { gte: new Date(`${q.mes}-01T00:00:00-05:00`), lte: new Date(`${q.mes}-${ultimo}T23:59:59-05:00`) };
    }
    if (q.buscar?.trim()) where.descripcion = { contains: q.buscar.trim(), mode: "insensitive" };
    const movs = await prisma.movimientoBancario.findMany({
      where,
      orderBy: [{ fecha: "desc" }, { creadoEn: "desc" }],
      take: 800,
      include: {
        lineas: {
          include: {
            linea: { include: { asiento: { select: { descripcion: true, fecha: true, referencia: true } }, cuenta: { select: { codigo: true, nombre: true } } } },
          },
        },
      },
    });
    // Detalle de las lineas sugeridas.
    const idsSug = new Set<string>();
    const sugs = new Map<string, Sugerencia>();
    for (const m of movs) {
      if (!m.sugerencia) continue;
      try {
        const s = JSON.parse(m.sugerencia) as Sugerencia;
        sugs.set(m.id, s);
        s.lineaIds.forEach((x) => idsSug.add(x));
      } catch {
        /* sugerencia vieja */
      }
    }
    const lineasSug = idsSug.size
      ? await prisma.lineaAsiento.findMany({
          where: { id: { in: [...idsSug] } },
          include: { asiento: { select: { descripcion: true, fecha: true, referencia: true } } },
        })
      : [];
    const detalle = (l: { id: string; debe: any; haber: any; asiento: { descripcion: string; fecha: Date; referencia: string | null } }) => ({
      id: l.id,
      fecha: ymdCO(l.asiento.fecha),
      descripcion: l.asiento.descripcion,
      referencia: l.asiento.referencia,
      valor: Number(l.debe) - Number(l.haber),
    });
    return movs.map((m) => {
      const s = sugs.get(m.id);
      return {
        id: m.id,
        fecha: ymdCO(m.fecha),
        descripcion: m.descripcion,
        referencia: m.referencia,
        valor: Number(m.valor),
        saldo: m.saldo == null ? null : Number(m.saldo),
        estado: m.estado,
        metodo: m.metodo,
        confianza: m.confianza,
        enlazadas: m.lineas.map((x) => ({ ...detalle(x.linea), cuenta: `${x.linea.cuenta.codigo} ${x.linea.cuenta.nombre}` })),
        sugerencia: s
          ? {
              ...s,
              lineas: s.lineaIds.map((lid) => lineasSug.find((l) => l.id === lid)).filter(Boolean).map((l) => detalle(l!)),
            }
          : null,
      };
    });
  });

  // Lineas de CENTRALA sin conciliar (para "Buscar" a mano).
  app.get("/conciliacion/cuentas/:id/libros", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.ver")) return;
    const { empresaId } = req.user;
    const { id } = req.params as { id: string };
    if (!(await cuentaPropia(empresaId, id))) return reply.code(404).send({ error: "Cuenta no encontrada" });
    const plan = await asegurarPlanCuentas(empresaId);
    const bancoId = plan.porBanco.get(id)!;
    const sinCuentaId = plan.porCodigo.get("111095")!;
    const q = req.query as { cerca?: string; buscar?: string };
    const where: any = {
      cuentaId: { in: [bancoId, sinCuentaId] },
      conciliacion: null,
      asiento: { empresaId, estado: "CONTABILIZADO", origen: { not: "SALDO_BANCO" } },
    };
    if (q.cerca && /^\d{4}-\d{2}-\d{2}$/.test(q.cerca)) {
      const t = new Date(`${q.cerca}T12:00:00-05:00`).getTime();
      where.asiento.fecha = { gte: new Date(t - 20 * 86_400_000), lte: new Date(t + 10 * 86_400_000) };
    }
    if (q.buscar?.trim()) where.asiento.descripcion = { contains: q.buscar.trim(), mode: "insensitive" };
    const lineas = await prisma.lineaAsiento.findMany({
      where,
      include: { asiento: { select: { descripcion: true, fecha: true, referencia: true, medio: true } } },
      orderBy: { asiento: { fecha: "desc" } },
      take: 400,
    });
    return lineas.map((l) => ({
      id: l.id,
      fecha: ymdCO(l.asiento.fecha),
      descripcion: l.asiento.descripcion,
      referencia: l.asiento.referencia,
      medio: l.asiento.medio,
      valor: Number(l.debe) - Number(l.haber),
      sinCuenta: l.cuentaId === sinCuentaId,
    }));
  });

  // Aceptar la sugerencia del motor.
  app.post("/conciliacion/movimientos/:id/aceptar", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.administrar")) return;
    const { empresaId } = req.user;
    const { id } = req.params as { id: string };
    const mov = await prisma.movimientoBancario.findFirst({ where: { id, empresaId } });
    if (!mov?.sugerencia) return reply.code(404).send({ error: "Este movimiento no tiene sugerencia" });
    return intentar(reply, async () => {
      await aplicarSugerencia(empresaId, id, JSON.parse(mov.sugerencia!), "SUGERIDA");
      return { ok: true };
    });
  });

  // Aceptar todas las sugerencias de una cuenta.
  app.post("/conciliacion/cuentas/:id/aceptar-todas", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.administrar")) return;
    const { empresaId } = req.user;
    const { id } = req.params as { id: string };
    if (!(await cuentaPropia(empresaId, id))) return reply.code(404).send({ error: "Cuenta no encontrada" });
    const movs = await prisma.movimientoBancario.findMany({ where: { empresaId, cuentaBancariaId: id, estado: "PENDIENTE", sugerencia: { not: null } } });
    let ok = 0;
    let fallos = 0;
    for (const m of movs) {
      try {
        await aplicarSugerencia(empresaId, m.id, JSON.parse(m.sugerencia!), "SUGERIDA");
        ok++;
      } catch {
        fallos++;
      }
    }
    return { ok, fallos };
  });

  // Conciliar a mano con lineas elegidas.
  app.post("/conciliacion/movimientos/:id/conciliar", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.administrar")) return;
    const p = z.object({ lineaIds: z.array(z.string()).min(1).max(200), cuentaDiferencia: z.string().max(12).optional() }).safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Elige al menos un movimiento de CENTRALA" });
    const { id } = req.params as { id: string };
    return intentar(reply, async () => {
      await conciliarConLineas(req.user.empresaId, id, p.data.lineaIds!, { metodo: "MANUAL", cuentaDiferencia: p.data.cuentaDiferencia });
      return { ok: true };
    });
  });

  // Crear en CENTRALA lo que solo esta en el banco. Con "recordar", crea una regla.
  app.post("/conciliacion/movimientos/:id/crear", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.administrar")) return;
    const { empresaId } = req.user;
    const p = z
      .object({
        cuentaCodigo: z.string().max(12).optional(),
        cuentaId: z.string().optional(),
        descripcion: z.string().max(200).optional(),
        recordar: z.boolean().optional(),
        palabra: z.string().max(80).optional(),
      })
      .safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Datos no válidos" });
    const { id } = req.params as { id: string };
    const mov = await prisma.movimientoBancario.findFirst({ where: { id, empresaId } });
    if (!mov) return reply.code(404).send({ error: "Movimiento no encontrado" });
    return intentar(reply, async () => {
      await crearDesdeMovimiento(empresaId, id, { ...p.data, metodo: "MANUAL" });
      if (p.data.recordar) {
        const cuenta = p.data.cuentaId
          ? await prisma.cuentaContable.findFirst({ where: { id: p.data.cuentaId, empresaId } })
          : await prisma.cuentaContable.findFirst({ where: { empresaId, codigo: p.data.cuentaCodigo ?? "" } });
        const palabra = normalizar(p.data.palabra?.trim() || mov.descripcion.replace(/[0-9#*$.,:/-]+/g, " "));
        if (cuenta && palabra.length >= 3) {
          await prisma.reglaConciliacion.create({
            data: {
              empresaId,
              nombre: palabra.slice(0, 60),
              patron: palabra.slice(0, 120),
              sentido: Number(mov.valor) < 0 ? "CARGO" : "ABONO",
              cuentaCodigo: cuenta.codigo,
            },
          });
        }
      }
      return { ok: true };
    });
  });

  app.post("/conciliacion/movimientos/:id/ignorar", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.administrar")) return;
    const { id } = req.params as { id: string };
    const r = await prisma.movimientoBancario.updateMany({
      where: { id, empresaId: req.user.empresaId, estado: "PENDIENTE" },
      data: { estado: "IGNORADO", metodo: "MANUAL", sugerencia: null, conciliadoEn: new Date() },
    });
    if (!r.count) return reply.code(404).send({ error: "Movimiento no encontrado o ya conciliado" });
    return { ok: true };
  });

  app.post("/conciliacion/movimientos/:id/deshacer", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.administrar")) return;
    const { id } = req.params as { id: string };
    return intentar(reply, async () => {
      await deshacerConciliacion(req.user.empresaId, id);
      return { ok: true };
    });
  });

  // Borrar un extracto cargado por error (solo si nada de el esta conciliado).
  app.delete("/conciliacion/extractos/:id", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.administrar")) return;
    const { empresaId } = req.user;
    const { id } = req.params as { id: string };
    const ex = await prisma.extractoBancario.findFirst({ where: { id, empresaId } });
    if (!ex) return reply.code(404).send({ error: "Extracto no encontrado" });
    const usados = await prisma.movimientoBancario.count({ where: { extractoId: id, estado: { not: "PENDIENTE" } } });
    if (usados) return reply.code(400).send({ error: `Este extracto ya tiene ${usados} movimiento(s) conciliados. Deshazlos primero.` });
    await prisma.$transaction([
      prisma.movimientoBancario.deleteMany({ where: { extractoId: id } }),
      prisma.extractoBancario.delete({ where: { id } }),
    ]);
    return { ok: true };
  });

  app.get("/conciliacion/cuentas/:id/extractos", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.ver")) return;
    const { id } = req.params as { id: string };
    const lista = await prisma.extractoBancario.findMany({ where: { empresaId: req.user.empresaId, cuentaBancariaId: id }, orderBy: { creadoEn: "desc" }, take: 50 });
    return lista.map((e) => ({ ...e, fechaDesde: e.fechaDesde ? ymdCO(e.fechaDesde) : null, fechaHasta: e.fechaHasta ? ymdCO(e.fechaHasta) : null }));
  });

  // ===== Reglas =====

  app.get("/conciliacion/reglas", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.ver")) return;
    await asegurarReglas(req.user.empresaId);
    await asegurarPlanCuentas(req.user.empresaId);
    const [reglas, cuentas] = await Promise.all([
      prisma.reglaConciliacion.findMany({ where: { empresaId: req.user.empresaId }, orderBy: [{ sistema: "desc" }, { creadoEn: "asc" }] }),
      prisma.cuentaContable.findMany({ where: { empresaId: req.user.empresaId }, select: { codigo: true, nombre: true } }),
    ]);
    const nombre = new Map(cuentas.map((c) => [c.codigo, c.nombre]));
    return reglas.map((r) => ({ ...r, cuentaNombre: nombre.get(r.cuentaCodigo) ?? "Cuenta no encontrada" }));
  });

  app.post("/conciliacion/reglas", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.administrar")) return;
    const p = ReglaSchema.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Revisa el nombre, las palabras y la cuenta" });
    const existe = await prisma.cuentaContable.findFirst({ where: { empresaId: req.user.empresaId, codigo: p.data.cuentaCodigo } });
    if (!existe) return reply.code(400).send({ error: "La cuenta contable no existe" });
    return prisma.reglaConciliacion.create({
      data: {
        empresaId: req.user.empresaId,
        nombre: p.data.nombre!,
        patron: p.data.patron!,
        sentido: p.data.sentido!,
        cuentaCodigo: p.data.cuentaCodigo!,
        activa: p.data.activa ?? true,
      },
    });
  });

  app.patch("/conciliacion/reglas/:id", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.administrar")) return;
    const { id } = req.params as { id: string };
    const p = ReglaSchema.partial().safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Datos no válidos" });
    const r = await prisma.reglaConciliacion.updateMany({ where: { id, empresaId: req.user.empresaId }, data: p.data });
    if (!r.count) return reply.code(404).send({ error: "Regla no encontrada" });
    return { ok: true };
  });

  app.delete("/conciliacion/reglas/:id", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.administrar")) return;
    const { id } = req.params as { id: string };
    const r = await prisma.reglaConciliacion.deleteMany({ where: { id, empresaId: req.user.empresaId, sistema: false } });
    if (!r.count) return reply.code(400).send({ error: "Las reglas de CENTRALA no se borran; puedes apagarlas" });
    return { ok: true };
  });

  // ===== Reporte y cierre del mes =====

  app.get("/conciliacion/cuentas/:id/reporte", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.ver")) return;
    const { id } = req.params as { id: string };
    const q = req.query as { mes?: string; saldoExtracto?: string };
    if (!(await cuentaPropia(req.user.empresaId, id))) return reply.code(404).send({ error: "Cuenta no encontrada" });
    const mes = q.mes && MES.test(q.mes) ? q.mes : ymdCO(new Date()).slice(0, 7);
    const manual = q.saldoExtracto != null && q.saldoExtracto !== "" ? Number(q.saldoExtracto) : null;
    return intentar(reply, () => reporteConciliacion(req.user.empresaId, id, mes, manual));
  });

  app.post("/conciliacion/cuentas/:id/cerrar", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.administrar")) return;
    const { empresaId, usuarioId } = req.user;
    const { id } = req.params as { id: string };
    const p = z.object({ mes: z.string().regex(MES), saldoExtracto: z.number().finite().optional().nullable(), aunConDiferencia: z.boolean().optional() }).safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Mes no válido" });
    if (!(await cuentaPropia(empresaId, id))) return reply.code(404).send({ error: "Cuenta no encontrada" });
    return intentar(reply, async () => {
      const rep = await reporteConciliacion(empresaId, id, p.data.mes!, p.data.saldoExtracto ?? null);
      if (rep.cerrado) throw new Error("Ese mes ya está cerrado");
      if (Math.abs(rep.diferencia) >= 1 && !p.data.aunConDiferencia)
        throw new Error(`Todavía hay una diferencia de $${Math.round(rep.diferencia).toLocaleString("es-CO")}`);
      await prisma.cierreConciliacion.create({
        data: {
          empresaId,
          cuentaBancariaId: id,
          mes: p.data.mes!,
          saldoExtracto: rep.saldoExtracto,
          saldoLibros: rep.saldoLibros,
          diferencia: rep.diferencia,
          usuarioId,
        },
      });
      return { ok: true };
    });
  });

  app.delete("/conciliacion/cuentas/:id/cierres/:mes", async (req, reply) => {
    if (!puede(req, reply, "contabilidad.administrar")) return;
    const { id, mes } = req.params as { id: string; mes: string };
    const r = await prisma.cierreConciliacion.deleteMany({ where: { empresaId: req.user.empresaId, cuentaBancariaId: id, mes } });
    if (!r.count) return reply.code(404).send({ error: "Ese mes no está cerrado" });
    return { ok: true };
  });
}
