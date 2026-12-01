import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  calcularNomina,
  NOVEDADES_VACIAS,
  PARAMETROS_POR_DEFECTO,
  type EmpleadoNomina as EmpleadoCalculo,
  type NovedadesNomina,
  type ParametrosNomina,
  type ResultadoNomina,
} from "@sistema-pos/shared";
import { prisma } from "../lib/prisma.js";
import { registrarAuditoria } from "../lib/auditoria.js";
import { mensajeDeValidacion } from "../lib/errores.js";

// Módulo de nómina: trabajadores, parámetros del año y liquidaciones (quincena o mes) con
// novedades (horas extra, recargos, incapacidades, licencias, vacaciones, ausencias,
// bonificaciones y deducciones). Al pagar una liquidación se registra como gasto.

const EmpleadoSchema = z.object({
  nombre: z.string().trim().min(1, "Escribe el nombre"),
  tipoDocumento: z.enum(["CC", "CE", "PPT", "PA", "TI", "NIT"]).default("CC"),
  documento: z.string().trim().min(3, "Escribe el número de documento"),
  cargo: z.string().trim().max(120).nullable().optional(),
  fechaIngreso: z.coerce.date(),
  fechaRetiro: z.coerce.date().nullable().optional(),
  tipoContrato: z.enum(["INDEFINIDO", "FIJO", "OBRA_LABOR", "APRENDIZAJE"]).default("INDEFINIDO"),
  salarioBasico: z.number().positive("Escribe el salario"),
  auxilioTransporte: z.enum(["AUTO", "SI", "NO"]).default("AUTO"),
  periodicidad: z.enum(["QUINCENAL", "MENSUAL"]).default("QUINCENAL"),
  eps: z.string().trim().max(120).nullable().optional(),
  fondoPension: z.string().trim().max(120).nullable().optional(),
  fondoCesantias: z.string().trim().max(120).nullable().optional(),
  arlClase: z.number().int().min(1).max(5).default(1),
  cajaCompensacion: z.string().trim().max(120).nullable().optional(),
  banco: z.string().trim().max(80).nullable().optional(),
  tipoCuenta: z.string().trim().max(40).nullable().optional(),
  numeroCuenta: z.string().trim().max(40).nullable().optional(),
  email: z.string().trim().max(200).nullable().optional(),
  telefono: z.string().trim().max(40).nullable().optional(),
  activo: z.boolean().optional(),
});

const ParametrosSchema = z.object({
  salarioMinimo: z.number().positive("Escribe el salario mínimo"),
  auxilioTransporte: z.number().min(0),
  horasMes: z.number().int().min(100).max(260),
  extraDiurna: z.number().min(0).max(500),
  extraNocturna: z.number().min(0).max(500),
  recargoNocturno: z.number().min(0).max(500),
  recargoDominical: z.number().min(0).max(500),
  extraDominicalDiurna: z.number().min(0).max(500),
  extraDominicalNocturna: z.number().min(0).max(500),
  recargoDominicalNocturno: z.number().min(0).max(500),
  exoneradaAportes: z.boolean(),
});

const num = z.number().min(0).max(1000);
const NovedadesSchema = z.object({
  horas: z.record(num).default({}),
  incapacidades: z.array(z.object({ tipo: z.enum(["GENERAL", "LABORAL", "MATERNIDAD"]), dias: num })).default([]),
  licencias: z
    .array(z.object({ tipo: z.enum(["REMUNERADA", "NO_REMUNERADA"]), dias: num, concepto: z.string().max(120).optional() }))
    .default([]),
  vacacionesDias: num.default(0),
  ausenciasDias: num.default(0),
  bonificaciones: z
    .array(z.object({ concepto: z.string().max(120), valor: z.number().min(0), salarial: z.boolean() }))
    .default([]),
  deducciones: z
    .array(
      z.object({
        concepto: z.string().max(120),
        valor: z.number().min(0),
        tipo: z.enum(["LIBRANZA", "PRESTAMO", "EMBARGO", "RETENCION", "OTRA"]).optional(),
      })
    )
    .default([]),
});

function parametrosDto(p: any): ParametrosNomina {
  return {
    salarioMinimo: Number(p.salarioMinimo),
    auxilioTransporte: Number(p.auxilioTransporte),
    horasMes: Number(p.horasMes),
    extraDiurna: Number(p.extraDiurna),
    extraNocturna: Number(p.extraNocturna),
    recargoNocturno: Number(p.recargoNocturno),
    recargoDominical: Number(p.recargoDominical),
    extraDominicalDiurna: Number(p.extraDominicalDiurna),
    extraDominicalNocturna: Number(p.extraDominicalNocturna),
    recargoDominicalNocturno: Number(p.recargoDominicalNocturno),
    exoneradaAportes: !!p.exoneradaAportes,
  };
}

function empleadoParaCalculo(e: any): EmpleadoCalculo {
  return {
    salarioBasico: Number(e.salarioBasico),
    auxilioTransporte: e.auxilioTransporte,
    arlClase: Number(e.arlClase) || 1,
    tipoContrato: e.tipoContrato,
  };
}

function copiaEmpleado(e: any) {
  return {
    id: e.id,
    nombre: e.nombre,
    tipoDocumento: e.tipoDocumento,
    documento: e.documento,
    cargo: e.cargo,
    tipoContrato: e.tipoContrato,
    fechaIngreso: e.fechaIngreso,
    salarioBasico: Number(e.salarioBasico),
    auxilioTransporte: e.auxilioTransporte,
    arlClase: e.arlClase,
    eps: e.eps,
    fondoPension: e.fondoPension,
    banco: e.banco,
    tipoCuenta: e.tipoCuenta,
    numeroCuenta: e.numeroCuenta,
    email: e.email,
  };
}

/** Días del trabajador en el periodo: si ingresó o se retiró dentro del periodo, solo esos días. */
function diasDelEmpleado(e: { fechaIngreso: Date | string; fechaRetiro?: Date | string | null }, inicio: Date, fin: Date, dias: number) {
  const dia = 24 * 60 * 60_000;
  const ingreso = new Date(e.fechaIngreso);
  const retiro = e.fechaRetiro ? new Date(e.fechaRetiro) : null;
  let desde = inicio;
  let hasta = fin;
  if (ingreso > desde) desde = ingreso;
  if (retiro && retiro < hasta) hasta = retiro;
  if (hasta < desde) return 0;
  if (desde.getTime() === inicio.getTime() && hasta.getTime() === fin.getTime()) return dias;
  return Math.min(dias, Math.floor((hasta.getTime() - desde.getTime()) / dia) + 1);
}

async function totalesPeriodo(periodoId: string) {
  const lineas = await prisma.lineaNomina.findMany({ where: { periodoId } });
  let devengado = 0;
  let deducido = 0;
  let neto = 0;
  let costo = 0;
  for (const l of lineas) {
    const c = l.calculo as unknown as ResultadoNomina;
    devengado += c.totalDevengado;
    deducido += c.totalDeducciones;
    neto += c.neto;
    costo += c.costoEmpresa;
  }
  await prisma.periodoNomina.update({
    where: { id: periodoId },
    data: { totalDevengado: devengado, totalDeducido: deducido, totalNeto: neto, costoEmpresa: costo },
  });
}

export async function nominaRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);
  app.addHook("preHandler", async (request, reply) => {
    if (!request.user?.permisos?.includes("nomina.administrar")) {
      return reply.code(403).send({ error: "No tienes permiso para administrar la nómina" });
    }
  });

  // ---------- Parámetros ----------

  app.get("/nomina/parametros", async (request) => {
    const p = await prisma.parametrosNomina.findUnique({ where: { empresaId: request.user.empresaId } });
    return p ? { configurado: true, ...parametrosDto(p) } : { configurado: false, salarioMinimo: 1750905, auxilioTransporte: 249095, ...PARAMETROS_POR_DEFECTO };
  });

  app.put("/nomina/parametros", async (request, reply) => {
    const parsed = ParametrosSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: mensajeDeValidacion(parsed.error) });
    const { empresaId } = request.user;
    const datos = parsed.data as ParametrosNomina;
    await prisma.parametrosNomina.upsert({ where: { empresaId }, create: { empresaId, ...datos }, update: datos });
    return { ok: true };
  });

  // ---------- Empleados ----------

  app.get("/nomina/empleados", async (request) => {
    const { todos } = request.query as { todos?: string };
    const lista = await prisma.empleadoNomina.findMany({
      where: { empresaId: request.user.empresaId, ...(todos ? {} : { activo: true }) },
      orderBy: { nombre: "asc" },
    });
    return lista.map((e) => ({ ...e, salarioBasico: Number(e.salarioBasico) }));
  });

  app.post("/nomina/empleados", async (request, reply) => {
    const parsed = EmpleadoSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: mensajeDeValidacion(parsed.error) });
    const { empresaId, usuarioId } = request.user;
    const existe = await prisma.empleadoNomina.findUnique({ where: { empresaId_documento: { empresaId, documento: parsed.data.documento } } });
    if (existe) return reply.code(409).send({ error: "Ya hay un trabajador con ese documento" });
    const e = await prisma.empleadoNomina.create({ data: { empresaId, ...parsed.data } as any });
    registrarAuditoria({ empresaId, usuarioId, accion: "NOMINA_EMPLEADO_CREADO", entidad: "EmpleadoNomina", entidadId: e.id, detalle: e.nombre });
    return reply.code(201).send({ ...e, salarioBasico: Number(e.salarioBasico) });
  });

  app.put("/nomina/empleados/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = EmpleadoSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: mensajeDeValidacion(parsed.error) });
    const { empresaId, usuarioId } = request.user;
    const otro = await prisma.empleadoNomina.findFirst({ where: { empresaId, documento: parsed.data.documento, id: { not: id } } });
    if (otro) return reply.code(409).send({ error: "Ya hay otro trabajador con ese documento" });
    const r = await prisma.empleadoNomina.updateMany({ where: { id, empresaId }, data: parsed.data as any });
    if (r.count === 0) return reply.code(404).send({ error: "Trabajador no encontrado" });
    registrarAuditoria({ empresaId, usuarioId, accion: "NOMINA_EMPLEADO_EDITADO", entidad: "EmpleadoNomina", entidadId: id, detalle: parsed.data.nombre });
    return { ok: true };
  });

  // Retirar (no se borra: queda en el historial de las liquidaciones).
  app.delete("/nomina/empleados/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const r = await prisma.empleadoNomina.updateMany({
      where: { id, empresaId: request.user.empresaId },
      data: { activo: false, fechaRetiro: new Date() },
    });
    if (r.count === 0) return reply.code(404).send({ error: "Trabajador no encontrado" });
    return { ok: true };
  });

  // ---------- Liquidaciones ----------

  app.get("/nomina/periodos", async (request) => {
    const lista = await prisma.periodoNomina.findMany({
      where: { empresaId: request.user.empresaId },
      orderBy: { fechaInicio: "desc" },
      take: 60,
      include: { _count: { select: { lineas: true } } },
    });
    return lista.map(({ _count, ...p }) => ({
      ...p,
      empleados: _count.lineas,
      totalDevengado: Number(p.totalDevengado),
      totalDeducido: Number(p.totalDeducido),
      totalNeto: Number(p.totalNeto),
      costoEmpresa: Number(p.costoEmpresa),
    }));
  });

  app.post("/nomina/periodos", async (request, reply) => {
    const body = z
      .object({
        tipo: z.enum(["QUINCENAL", "MENSUAL"]),
        fechaInicio: z.coerce.date(),
        fechaFin: z.coerce.date(),
        nombre: z.string().trim().max(120).optional(),
      })
      .safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: mensajeDeValidacion(body.error) });
    const { empresaId, usuarioId } = request.user;
    const { tipo, fechaInicio, fechaFin } = body.data;
    if (fechaFin < fechaInicio) return reply.code(400).send({ error: "La fecha final es antes de la inicial" });

    const param = await prisma.parametrosNomina.findUnique({ where: { empresaId } });
    if (!param) return reply.code(400).send({ error: "Primero configura el salario mínimo y el auxilio de transporte en Parámetros." });
    const parametros = parametrosDto(param);
    const dias = tipo === "QUINCENAL" ? 15 : 30;

    const empleados = await prisma.empleadoNomina.findMany({
      where: {
        empresaId,
        periodicidad: tipo,
        fechaIngreso: { lte: fechaFin },
        OR: [{ fechaRetiro: null }, { fechaRetiro: { gte: fechaInicio } }],
      },
      orderBy: { nombre: "asc" },
    });
    if (empleados.length === 0) {
      return reply.code(400).send({ error: `No hay trabajadores con pago ${tipo === "QUINCENAL" ? "quincenal" : "mensual"} en esas fechas.` });
    }

    const nombre =
      body.data.nombre ||
      `${tipo === "QUINCENAL" ? "Quincena" : "Mes"} ${fechaInicio.toLocaleDateString("es-CO", { day: "numeric", month: "short", timeZone: "UTC" })} – ${fechaFin.toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`;

    const periodo = await prisma.periodoNomina.create({
      data: { empresaId, nombre, tipo, fechaInicio, fechaFin, dias, parametros: parametros as any, creadoPorId: usuarioId },
    });
    for (const e of empleados) {
      const diasEmpleado = diasDelEmpleado(e, fechaInicio, fechaFin, dias);
      // Si ingresó a mitad del periodo, los días que no estaba se marcan como "no trabajados".
      const novedades: NovedadesNomina = { ...NOVEDADES_VACIAS, ausenciasDias: 0 };
      const calculo = calcularNomina(empleadoParaCalculo(e), novedades, parametros, { dias: diasEmpleado });
      await prisma.lineaNomina.create({
        data: {
          periodoId: periodo.id,
          empleadoId: e.id,
          empleado: { ...copiaEmpleado(e), diasEnPeriodo: diasEmpleado } as any,
          novedades: novedades as any,
          calculo: calculo as any,
          neto: calculo.neto,
        },
      });
    }
    await totalesPeriodo(periodo.id);
    registrarAuditoria({ empresaId, usuarioId, accion: "NOMINA_LIQUIDACION_CREADA", entidad: "PeriodoNomina", entidadId: periodo.id, detalle: nombre });
    return reply.code(201).send({ id: periodo.id });
  });

  app.get("/nomina/periodos/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const p = await prisma.periodoNomina.findFirst({
      where: { id, empresaId: request.user.empresaId },
      include: { lineas: true },
    });
    if (!p) return reply.code(404).send({ error: "Liquidación no encontrada" });
    return {
      ...p,
      totalDevengado: Number(p.totalDevengado),
      totalDeducido: Number(p.totalDeducido),
      totalNeto: Number(p.totalNeto),
      costoEmpresa: Number(p.costoEmpresa),
      lineas: p.lineas
        .map((l) => ({ ...l, neto: Number(l.neto) }))
        .sort((a, b) => String((a.empleado as any).nombre).localeCompare(String((b.empleado as any).nombre), "es")),
    };
  });

  // Guardar las novedades de un trabajador y recalcular.
  app.put("/nomina/periodos/:id/lineas/:lineaId", async (request, reply) => {
    const { id, lineaId } = request.params as { id: string; lineaId: string };
    const parsed = NovedadesSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: mensajeDeValidacion(parsed.error) });
    const p = await prisma.periodoNomina.findFirst({ where: { id, empresaId: request.user.empresaId } });
    if (!p) return reply.code(404).send({ error: "Liquidación no encontrada" });
    if (p.estado !== "BORRADOR") return reply.code(409).send({ error: "La liquidación ya está aprobada: reábrela para hacer cambios." });
    const linea = await prisma.lineaNomina.findFirst({ where: { id: lineaId, periodoId: id } });
    if (!linea) return reply.code(404).send({ error: "Trabajador no encontrado en la liquidación" });

    const emp = linea.empleado as any;
    const novedades = parsed.data as NovedadesNomina;
    const diasEmpleado = emp.diasEnPeriodo ?? p.dias;
    const totalDiasNovedad =
      novedades.incapacidades.reduce((a, i) => a + i.dias, 0) +
      novedades.licencias.reduce((a, l) => a + l.dias, 0) +
      novedades.vacacionesDias +
      novedades.ausenciasDias;
    if (totalDiasNovedad > diasEmpleado) {
      return reply.code(400).send({ error: `Las incapacidades, licencias, vacaciones y ausencias suman más de ${diasEmpleado} días.` });
    }
    const calculo = calcularNomina(empleadoParaCalculo(emp), novedades, p.parametros as any, { dias: diasEmpleado });
    await prisma.lineaNomina.update({
      where: { id: lineaId },
      data: { novedades: novedades as any, calculo: calculo as any, neto: calculo.neto },
    });
    await totalesPeriodo(id);
    return { calculo };
  });

  // Quitar a un trabajador de la liquidación.
  app.delete("/nomina/periodos/:id/lineas/:lineaId", async (request, reply) => {
    const { id, lineaId } = request.params as { id: string; lineaId: string };
    const p = await prisma.periodoNomina.findFirst({ where: { id, empresaId: request.user.empresaId } });
    if (!p) return reply.code(404).send({ error: "Liquidación no encontrada" });
    if (p.estado !== "BORRADOR") return reply.code(409).send({ error: "La liquidación ya está aprobada" });
    await prisma.lineaNomina.deleteMany({ where: { id: lineaId, periodoId: id } });
    await totalesPeriodo(id);
    return { ok: true };
  });

  // Cambiar el estado: aprobar, reabrir o marcar como pagada (al pagar se registra como gasto).
  app.post("/nomina/periodos/:id/estado", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z
      .object({
        estado: z.enum(["BORRADOR", "APROBADA", "PAGADA"]),
        metodoPago: z.enum(["EFECTIVO", "TRANSFERENCIA", "TARJETA", "BANCO"]).optional(),
        registrarGasto: z.boolean().optional(),
      })
      .safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "Datos inválidos" });
    const { empresaId, usuarioId } = request.user;
    const p = await prisma.periodoNomina.findFirst({ where: { id, empresaId }, include: { lineas: true } });
    if (!p) return reply.code(404).send({ error: "Liquidación no encontrada" });
    const { estado } = body.data;

    if (estado === "BORRADOR") {
      if (p.estado === "PAGADA") {
        // Se deshace el gasto que se había registrado al pagar.
        const ids = (p.gastoId ?? "").split(",").filter(Boolean);
        if (ids.length) await prisma.gasto.deleteMany({ where: { id: { in: ids }, empresaId } });
      }
      await prisma.periodoNomina.update({ where: { id }, data: { estado: "BORRADOR", aprobadaEn: null, pagadaEn: null, gastoId: null } });
    } else if (estado === "APROBADA") {
      if (p.lineas.length === 0) return reply.code(400).send({ error: "La liquidación no tiene trabajadores" });
      await prisma.periodoNomina.update({ where: { id }, data: { estado: "APROBADA", aprobadaEn: new Date() } });
    } else {
      if (p.estado === "BORRADOR") return reply.code(409).send({ error: "Primero aprueba la liquidación" });
      if (p.estado === "PAGADA") return { ok: true };
      const ids: string[] = [];
      if (body.data.registrarGasto !== false) {
        // Gastos: pago a trabajadores (neto), seguridad social y parafiscales (PILA) y descuentos a terceros.
        let neto = 0;
        let pila = 0;
        let terceros = 0;
        for (const l of p.lineas) {
          const c = l.calculo as unknown as ResultadoNomina;
          neto += c.neto;
          pila += c.aportesEmpleador.reduce((a, x) => a + x.valor, 0);
          for (const d of c.deducciones) {
            if (/^(Salud|Pensión|Fondo de solidaridad)/.test(d.concepto)) pila += d.valor;
            else terceros += d.valor;
          }
        }
        const metodoPago = body.data.metodoPago ?? "TRANSFERENCIA";
        const crear = async (descripcion: string, monto: number) => {
          if (monto <= 0) return;
          const g = await prisma.gasto.create({
            data: { empresaId, usuarioId, categoria: "Nómina", descripcion, monto, clasificacion: "GASTO", metodoPago },
          });
          ids.push(g.id);
        };
        await crear(`Nómina ${p.nombre} – pago a trabajadores`, neto);
        await crear(`Nómina ${p.nombre} – seguridad social y parafiscales (PILA)`, pila);
        await crear(`Nómina ${p.nombre} – descuentos a terceros (libranzas, embargos…)`, terceros);
      }
      await prisma.periodoNomina.update({ where: { id }, data: { estado: "PAGADA", pagadaEn: new Date(), gastoId: ids.join(",") || null } });
    }
    registrarAuditoria({ empresaId, usuarioId, accion: `NOMINA_${estado}`, entidad: "PeriodoNomina", entidadId: id, detalle: p.nombre });
    return { ok: true };
  });

  app.delete("/nomina/periodos/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const p = await prisma.periodoNomina.findFirst({ where: { id, empresaId: request.user.empresaId } });
    if (!p) return reply.code(404).send({ error: "Liquidación no encontrada" });
    if (p.estado !== "BORRADOR") return reply.code(409).send({ error: "Solo se pueden borrar liquidaciones en borrador" });
    await prisma.periodoNomina.delete({ where: { id } });
    return { ok: true };
  });
}
