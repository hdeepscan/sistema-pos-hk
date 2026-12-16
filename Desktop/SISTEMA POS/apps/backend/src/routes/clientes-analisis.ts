import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { prisma } from "../lib/prisma.js";

// Reporte de clientes (quién compra más, quién vuelve, quién se está perdiendo) y exportación de
// ventas con datos del cliente para subirlas a Meta como conversiones offline.
// Las fechas de los filtros son días de Colombia (UTC-5).

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const DIA_MS = 24 * 60 * 60 * 1000;
const CANALES = ["POS", "SHOPIFY", "WHATSAPP", "OTRO"];

function rango(desde?: string, hasta?: string) {
  let d = desde && FECHA.test(desde) ? desde : undefined;
  let h = hasta && FECHA.test(hasta) ? hasta : undefined;
  if (d && h && d > h) [d, h] = [h, d];
  const fin = h ? new Date(`${h}T23:59:59.999-05:00`) : new Date();
  const inicio = d ? new Date(`${d}T00:00:00.000-05:00`) : new Date(fin.getTime() - 30 * DIA_MS);
  return { inicio, fin };
}

const diaCO = (f: Date) => new Date(f.getTime() - 5 * 3600 * 1000).toISOString().slice(0, 10);
const mesCO = (f: Date) => diaCO(f).slice(0, 7);

function puedeVer(request: FastifyRequest, reply: FastifyReply) {
  if (!request.user.permisos.includes("reportes.ver")) {
    reply.code(403).send({ error: "No tienes permiso para ver reportes" });
    return false;
  }
  return true;
}

interface Filtros {
  desde?: string;
  hasta?: string;
  sucursalId?: string;
  canal?: string;
}

function filtroVentas(empresaId: string, q: Filtros) {
  return {
    empresaId,
    ...(q.sucursalId ? { sucursalId: String(q.sucursalId) } : {}),
    ...(q.canal && CANALES.includes(q.canal) ? { canal: q.canal as any } : {}),
  };
}

/** Celular en formato internacional sin signos (Colombia por defecto): 573001234567. */
export function celularMeta(tel: string | null | undefined): string {
  let d = String(tel ?? "").replace(/\D/g, "");
  if (!d) return "";
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 10 && d.startsWith("3")) return `57${d}`;
  if (d.length === 12 && d.startsWith("57")) return d;
  return d.length >= 8 ? d : "";
}

function csv(valor: unknown) {
  const s = String(valor ?? "");
  // Evita que Excel interprete fórmulas en datos escritos por los usuarios.
  const seguro = /^[=+\-@]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro;
}

export async function clientesAnalisisRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  // ---------- Panel de clientes ----------
  app.get("/reportes/clientes", async (request, reply) => {
    if (!puedeVer(request, reply)) return;
    const { empresaId } = request.user;
    const q = request.query as Filtros;
    const { inicio, fin } = rango(q.desde, q.hasta);
    const base = filtroVentas(empresaId, q);
    const inicioTendencia = new Date(`${mesCO(new Date(fin.getTime() - 150 * DIA_MS))}-01T00:00:00.000-05:00`);

    const [ventasPeriodo, totalPeriodo, historico, ventasTendencia] = await Promise.all([
      prisma.venta.findMany({
        where: { ...base, fecha: { gte: inicio, lte: fin }, clienteId: { not: null } },
        select: { clienteId: true, total: true, fecha: true, devoluciones: { select: { montoDevuelto: true } } },
      }),
      prisma.venta.aggregate({ where: { ...base, fecha: { gte: inicio, lte: fin } }, _sum: { total: true }, _count: true }),
      // Historia completa de cada cliente (para saber si es nuevo, si volvió o si se está perdiendo).
      prisma.venta.groupBy({
        by: ["clienteId"],
        where: { ...base, clienteId: { not: null }, fecha: { lte: fin } },
        _sum: { total: true },
        _count: true,
        _min: { fecha: true },
        _max: { fecha: true },
      }),
      prisma.venta.findMany({
        where: { ...base, clienteId: { not: null }, fecha: { gte: inicioTendencia, lte: fin } },
        select: { clienteId: true, fecha: true },
      }),
    ]);

    const hist = new Map(historico.map((h) => [h.clienteId as string, h]));

    // Métricas del período por cliente (neto de devoluciones).
    const porCliente = new Map<string, { total: number; compras: number; ultima: Date }>();
    let totalIdentificado = 0;
    for (const v of ventasPeriodo) {
      const neto = Number(v.total) - v.devoluciones.reduce((a, d) => a + Number(d.montoDevuelto), 0);
      totalIdentificado += neto;
      const c = porCliente.get(v.clienteId!) ?? { total: 0, compras: 0, ultima: v.fecha };
      c.total += neto;
      c.compras += 1;
      if (v.fecha > c.ultima) c.ultima = v.fecha;
      porCliente.set(v.clienteId!, c);
    }

    // Datos de los clientes que aparecen en alguna lista.
    const enRiesgoIds = historico
      .filter((h) => h._count >= 2 && h._max.fecha && fin.getTime() - h._max.fecha.getTime() > 45 * DIA_MS)
      .sort((a, b) => Number(b._sum.total ?? 0) - Number(a._sum.total ?? 0))
      .slice(0, 10)
      .map((h) => h.clienteId as string);
    const ids = [...new Set([...porCliente.keys(), ...enRiesgoIds])];
    const clientes = await prisma.cliente.findMany({
      where: { empresaId, id: { in: ids } },
      select: { id: true, nombre: true, telefono: true, email: true, ciudad: true },
    });
    const datos = new Map(clientes.map((c) => [c.id, c]));

    let nuevos = 0;
    let recurrentes = 0;
    const filas = [...porCliente.entries()].map(([id, c]) => {
      const h = hist.get(id);
      const primera = h?._min.fecha ?? c.ultima;
      const esNuevo = primera >= inicio;
      const esRecurrente = !esNuevo || c.compras >= 2;
      if (esNuevo) nuevos++;
      if (esRecurrente) recurrentes++;
      const d = datos.get(id);
      return {
        id,
        nombre: d?.nombre ?? "Cliente",
        telefono: d?.telefono ?? null,
        email: d?.email ?? null,
        ciudad: d?.ciudad ?? null,
        total: Math.round(c.total),
        compras: c.compras,
        ticket: Math.round(c.total / c.compras),
        ultimaCompra: c.ultima,
        primeraCompra: primera,
        comprasHistoricas: h?._count ?? c.compras,
        totalHistorico: Math.round(Number(h?._sum.total ?? c.total)),
        tipo: esNuevo ? (c.compras >= 2 ? "NUEVO_REPITIO" : "NUEVO") : "RECURRENTE",
      };
    });

    const top = [...filas].sort((a, b) => b.total - a.total);
    const frecuentes = [...filas].sort((a, b) => b.compras - a.compras || b.total - a.total).slice(0, 10);
    const enRiesgo = enRiesgoIds.map((id) => {
      const h = hist.get(id)!;
      const d = datos.get(id);
      return {
        id,
        nombre: d?.nombre ?? "Cliente",
        telefono: d?.telefono ?? null,
        totalHistorico: Math.round(Number(h._sum.total ?? 0)),
        comprasHistoricas: h._count,
        ultimaCompra: h._max.fecha,
        diasSinComprar: Math.floor((fin.getTime() - (h._max.fecha?.getTime() ?? 0)) / DIA_MS),
      };
    });

    // Tendencia de los últimos 6 meses: clientes únicos, nuevos y que volvieron.
    const porMes = new Map<string, Set<string>>();
    for (const v of ventasTendencia) {
      const m = mesCO(v.fecha);
      if (!porMes.has(m)) porMes.set(m, new Set());
      porMes.get(m)!.add(v.clienteId!);
    }
    const tendencia = [...porMes.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([mes, set]) => {
        let n = 0;
        for (const id of set) {
          const p = hist.get(id)?._min.fecha;
          if (p && mesCO(p) === mes) n++;
        }
        return { mes, clientes: set.size, nuevos: n, recurrentes: set.size - n };
      });

    const total80 = top.reduce((a, c) => a + c.total, 0);
    const top10Total = top.slice(0, 10).reduce((a, c) => a + c.total, 0);

    return {
      resumen: {
        clientesActivos: filas.length,
        nuevos,
        recurrentes,
        tasaRecurrencia: filas.length ? Math.round((recurrentes / filas.length) * 100) : 0,
        ticketPromedio: ventasPeriodo.length ? Math.round(totalIdentificado / ventasPeriodo.length) : 0,
        valorPorCliente: filas.length ? Math.round(totalIdentificado / filas.length) : 0,
        ventasConCliente: ventasPeriodo.length,
        ventasTotales: totalPeriodo._count,
        porcentajeIdentificado: totalPeriodo._count ? Math.round((ventasPeriodo.length / totalPeriodo._count) * 100) : 0,
        participacionTop10: total80 ? Math.round((top10Total / total80) * 100) : 0,
        conCelular: filas.filter((f) => celularMeta(f.telefono)).length,
      },
      top10: top.slice(0, 10),
      frecuentes,
      enRiesgo,
      tendencia,
      todos: top.slice(0, 300),
    };
  });

  // ---------- Exportación para conversiones offline de Meta ----------
  app.get("/reportes/conversiones-offline", async (request, reply) => {
    if (!puedeVer(request, reply)) return;
    const { empresaId } = request.user;
    const q = request.query as Filtros & { todas?: string };
    const { inicio, fin } = rango(q.desde, q.hasta);
    const soloConCliente = q.todas !== "1";

    const ventas = await prisma.venta.findMany({
      where: { ...filtroVentas(empresaId, q), fecha: { gte: inicio, lte: fin }, ...(soloConCliente ? { clienteId: { not: null } } : {}) },
      orderBy: { fecha: "asc" },
      take: 50_000,
      select: {
        consecutivo: true,
        fecha: true,
        total: true,
        canal: true,
        metodoPago: true,
        cliente: { select: { nombre: true, telefono: true, email: true, ciudad: true } },
        devoluciones: { select: { montoDevuelto: true } },
        items: { select: { cantidad: true } },
      },
    });

    const columnas = [
      "order_id",
      "event_name",
      "event_time",
      "fecha_colombia",
      "value",
      "currency",
      "phone",
      "email",
      "fn",
      "ln",
      "ct",
      "country",
      "cliente",
      "unidades",
      "canal",
      "metodo_pago",
    ];
    const lineas = [columnas.join(",")];
    for (const v of ventas) {
      const neto = Number(v.total) - v.devoluciones.reduce((a, d) => a + Number(d.montoDevuelto), 0);
      if (neto <= 0) continue; // venta devuelta por completo: no es una compra
      const nombre = (v.cliente?.nombre ?? "").trim().replace(/\s+/g, " ");
      const [fn = "", ...resto] = nombre.split(" ");
      const ciudad = (v.cliente?.ciudad ?? "").trim();
      lineas.push(
        [
          `V-${v.consecutivo}`,
          "Purchase",
          Math.floor(v.fecha.getTime() / 1000),
          new Date(v.fecha.getTime() - 5 * 3600 * 1000).toISOString().slice(0, 19).replace("T", " "),
          Math.round(neto),
          "COP",
          celularMeta(v.cliente?.telefono),
          (v.cliente?.email ?? "").trim().toLowerCase(),
          fn,
          resto.join(" "),
          ciudad,
          "co",
          nombre,
          v.items.reduce((a, i) => a + i.cantidad, 0),
          v.canal,
          v.metodoPago,
        ]
          .map(csv)
          .join(",")
      );
    }

    const nombreArchivo = `conversiones-offline-${diaCO(inicio)}_a_${diaCO(fin)}.csv`;
    reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", `attachment; filename="${nombreArchivo}"`)
      .header("Cache-Control", "no-store");
    return "﻿" + lineas.join("\r\n") + "\r\n";
  });
}
