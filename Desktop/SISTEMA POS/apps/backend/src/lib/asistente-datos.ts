// Herramientas de SOLO LECTURA que el asistente "Mi negocio" puede usar.
// Todas filtran por la empresa del usuario: nunca ven datos de otro negocio.
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma.js";
import { calcularCreditos } from "../routes/creditos.js";
import { inicioDiaCO, finDiaCO, ymdCO } from "./contabilidad-auto.js";

const TZ = "America/Bogota";
const MS_DIA = 86_400_000;
const num = (v: unknown) => Math.round(Number(v ?? 0) * 100) / 100;

function rango(desde?: unknown, hasta?: unknown) {
  const hoy = ymdCO(new Date());
  const ok = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const h = ok(hasta) ? (hasta as string) : hoy;
  const d = ok(desde) ? (desde as string) : ymdCO(new Date(inicioDiaCO(h).getTime() - 29 * MS_DIA));
  let inicio = inicioDiaCO(d);
  const fin = finDiaCO(h);
  // Máximo ~3 años por consulta.
  if (fin.getTime() - inicio.getTime() > 1100 * MS_DIA) inicio = new Date(fin.getTime() - 1100 * MS_DIA);
  return { inicio, fin, desde: ymdCO(inicio), hasta: h };
}

function limite(v: unknown, def: number, max = 50) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : def;
}

const fechaProp = (desc: string) => ({ type: "string", description: `${desc} (formato AAAA-MM-DD).` });

export const HERRAMIENTAS = [
  {
    name: "resumen_ventas",
    description:
      "Totales de ventas en un rango de fechas: valor vendido, número de ventas, ticket promedio, descuentos, desglose por medio de pago, por canal y por sucursal, y una serie por día, semana o mes. Si no se dan fechas, usa los últimos 30 días.",
    input_schema: {
      type: "object",
      properties: {
        desde: fechaProp("Fecha inicial"),
        hasta: fechaProp("Fecha final, incluida"),
        agrupar: { type: "string", enum: ["dia", "semana", "mes", "ninguno"], description: "Cómo armar la serie." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "productos_vendidos",
    description:
      "Ranking de productos por unidades vendidas en un rango de fechas, con ingresos, costo y utilidad estimada (con el costo actual del producto). Sirve para los más vendidos y los menos vendidos.",
    input_schema: {
      type: "object",
      properties: {
        desde: fechaProp("Fecha inicial"),
        hasta: fechaProp("Fecha final, incluida"),
        orden: { type: "string", enum: ["mas_vendidos", "menos_vendidos", "mas_utilidad"] },
        limite: { type: "integer", description: "Cuántos productos devolver (máximo 50)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "inventario",
    description:
      "Existencias actuales de productos activos (suma de todas las sucursales) con precio, costo y stock mínimo. Filtros: 'bajo' (en o por debajo del stock mínimo), 'agotado' (0 o menos) o 'todos'. Incluye el valor total del inventario a costo.",
    input_schema: {
      type: "object",
      properties: {
        filtro: { type: "string", enum: ["bajo", "agotado", "todos"] },
        buscar: { type: "string", description: "Texto para filtrar por nombre, SKU, categoría o marca." },
        limite: { type: "integer", description: "Máximo 50." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "productos_sin_ventas",
    description: "Productos activos con existencias que no se han vendido en los últimos N días (mercancía quieta), con el dinero inmovilizado a costo.",
    input_schema: {
      type: "object",
      properties: {
        dias: { type: "integer", description: "Días sin ventas (por defecto 60)." },
        limite: { type: "integer", description: "Máximo 50." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "cuentas_por_cobrar",
    description:
      "Lo que le deben al negocio: ventas a crédito (fiado) y créditos manuales por cuotas, con saldo pendiente, estado (vigente, próximo a vencer, vencido) y días de retraso, agrupado por cliente.",
    input_schema: {
      type: "object",
      properties: { limite: { type: "integer", description: "Cuántos clientes (máximo 50)." } },
      additionalProperties: false,
    },
  },
  {
    name: "gastos",
    description: "Gastos y costos registrados en un rango de fechas, agrupados por categoría y por clasificación (COSTO o GASTO), con los más grandes.",
    input_schema: {
      type: "object",
      properties: { desde: fechaProp("Fecha inicial"), hasta: fechaProp("Fecha final, incluida") },
      additionalProperties: false,
    },
  },
  {
    name: "ventas_por_dia_y_hora",
    description: "Ventas agrupadas por día de la semana y por hora (hora de Colombia) en un rango de fechas, para saber cuándo se vende más.",
    input_schema: {
      type: "object",
      properties: { desde: fechaProp("Fecha inicial"), hasta: fechaProp("Fecha final, incluida") },
      additionalProperties: false,
    },
  },
  {
    name: "mejores_clientes",
    description: "Clientes que más compraron en un rango de fechas (valor y número de compras). Las ventas sin cliente no cuentan.",
    input_schema: {
      type: "object",
      properties: {
        desde: fechaProp("Fecha inicial"),
        hasta: fechaProp("Fecha final, incluida"),
        limite: { type: "integer", description: "Máximo 50." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "buscar_producto",
    description: "Busca productos por nombre, SKU, código de barras, categoría o marca y devuelve precio, costo, margen, stock por sucursal y unidades vendidas en los últimos 30 días.",
    input_schema: {
      type: "object",
      properties: { texto: { type: "string" } },
      required: ["texto"],
      additionalProperties: false,
    },
  },
] as const;

type Entrada = Record<string, unknown>;

async function resumenVentas(empresaId: string, e: Entrada) {
  const r = rango(e.desde, e.hasta);
  const where = { empresaId, fecha: { gte: r.inicio, lte: r.fin } };
  const [tot, porMetodo, porCanal, porSucursal, sucursales, devol] = await Promise.all([
    prisma.venta.aggregate({ where, _sum: { total: true, descuento: true }, _count: true }),
    prisma.venta.groupBy({ by: ["metodoPago"], where, _sum: { total: true }, _count: true }),
    prisma.venta.groupBy({ by: ["canal"], where, _sum: { total: true }, _count: true }),
    prisma.venta.groupBy({ by: ["sucursalId"], where, _sum: { total: true }, _count: true }),
    prisma.sucursal.findMany({ where: { empresaId }, select: { id: true, nombre: true } }),
    prisma.$queryRaw<{ valor: unknown }[]>`
      SELECT COALESCE(SUM(vi."cantidadDevuelta" * vi."precioUnitario"), 0) AS valor
      FROM venta_items vi JOIN ventas v ON v.id = vi."ventaId"
      WHERE v."empresaId" = ${empresaId} AND v.fecha BETWEEN ${r.inicio} AND ${r.fin}`,
  ]);
  const total = num(tot._sum.total);
  const n = tot._count;
  const agrupar = ["dia", "semana", "mes"].includes(String(e.agrupar)) ? String(e.agrupar) : "dia";
  let serie: { periodo: string; total: number; ventas: number }[] = [];
  if (e.agrupar !== "ninguno") {
    const unidad = agrupar === "dia" ? "day" : agrupar === "semana" ? "week" : "month";
    const filas = await prisma.$queryRaw<{ periodo: Date; total: unknown; ventas: bigint }[]>`
      SELECT date_trunc(${unidad}, (fecha AT TIME ZONE 'UTC') AT TIME ZONE ${TZ}) AS periodo,
             SUM(total) AS total, COUNT(*) AS ventas
      FROM ventas WHERE "empresaId" = ${empresaId} AND fecha BETWEEN ${r.inicio} AND ${r.fin}
      GROUP BY 1 ORDER BY 1`;
    serie = filas.slice(-120).map((f) => ({
      periodo: new Date(f.periodo).toISOString().slice(0, 10),
      total: num(f.total),
      ventas: Number(f.ventas),
    }));
  }
  const nombreSuc = new Map(sucursales.map((s) => [s.id, s.nombre]));
  return {
    rango: { desde: r.desde, hasta: r.hasta },
    totalVendido: total,
    numeroVentas: n,
    ticketPromedio: n ? num(total / n) : 0,
    descuentos: num(tot._sum.descuento),
    devoluciones: num(devol[0]?.valor),
    porMedioDePago: porMetodo.map((m) => ({ medio: m.metodoPago, total: num(m._sum.total), ventas: m._count })),
    porCanal: porCanal.map((c) => ({ canal: c.canal, total: num(c._sum.total), ventas: c._count })),
    porSucursal: porSucursal.map((s) => ({ sucursal: nombreSuc.get(s.sucursalId) ?? "Sucursal", total: num(s._sum.total), ventas: s._count })),
    serie,
  };
}

async function productosVendidos(empresaId: string, e: Entrada) {
  const r = rango(e.desde, e.hasta);
  const lim = limite(e.limite, 10);
  const orden =
    e.orden === "menos_vendidos"
      ? Prisma.sql`unidades ASC`
      : e.orden === "mas_utilidad"
        ? Prisma.sql`utilidad DESC`
        : Prisma.sql`unidades DESC`;
  const filas = await prisma.$queryRaw<
    { nombre: string; sku: string | null; unidades: unknown; ingresos: unknown; costo: unknown; utilidad: unknown }[]
  >`
    SELECT COALESCE(p.nombre, MAX(vi."descripcionLibre"), 'Venta libre') AS nombre, p.sku,
           SUM(vi.cantidad - vi."cantidadDevuelta") AS unidades,
           SUM((vi.cantidad - vi."cantidadDevuelta") * vi."precioUnitario") AS ingresos,
           SUM((vi.cantidad - vi."cantidadDevuelta") * COALESCE(p.costo, 0)) AS costo,
           SUM((vi.cantidad - vi."cantidadDevuelta") * (vi."precioUnitario" - COALESCE(p.costo, 0))) AS utilidad
    FROM venta_items vi
    JOIN ventas v ON v.id = vi."ventaId"
    LEFT JOIN productos p ON p.id = vi."productoId"
    WHERE v."empresaId" = ${empresaId} AND v.fecha BETWEEN ${r.inicio} AND ${r.fin}
    GROUP BY p.id, p.nombre, p.sku
    ORDER BY ${orden}
    LIMIT ${lim}`;
  return {
    rango: { desde: r.desde, hasta: r.hasta },
    nota: "La utilidad usa el costo actual del producto. 'menos_vendidos' solo incluye productos con al menos una venta; para los que no se venden usa productos_sin_ventas.",
    productos: filas.map((f) => ({
      nombre: f.nombre,
      sku: f.sku,
      unidades: Number(f.unidades),
      ingresos: num(f.ingresos),
      costo: num(f.costo),
      utilidad: num(f.utilidad),
    })),
  };
}

async function inventario(empresaId: string, e: Entrada) {
  const lim = limite(e.limite, 20);
  const texto = typeof e.buscar === "string" ? e.buscar.trim().slice(0, 80) : "";
  const filtro = texto ? Prisma.sql`AND (p.nombre ILIKE ${"%" + texto + "%"} OR p.sku ILIKE ${"%" + texto + "%"} OR p.categoria ILIKE ${"%" + texto + "%"} OR p.marca ILIKE ${"%" + texto + "%"})` : Prisma.empty;
  const condicion =
    e.filtro === "agotado"
      ? Prisma.sql`HAVING COALESCE(SUM(i.cantidad), 0) <= 0`
      : e.filtro === "bajo"
        ? Prisma.sql`HAVING COALESCE(SUM(i.cantidad), 0) <= p."stockMinimo" AND p."stockMinimo" > 0`
        : Prisma.empty;
  const [filas, valor] = await Promise.all([
    prisma.$queryRaw<{ nombre: string; sku: string; categoria: string | null; stock: unknown; minimo: number; precio: unknown; costo: unknown }[]>`
      SELECT p.nombre, p.sku, p.categoria, COALESCE(SUM(i.cantidad), 0) AS stock, p."stockMinimo" AS minimo, p.precio, p.costo
      FROM productos p LEFT JOIN inventario_sucursal i ON i."productoId" = p.id
      WHERE p."empresaId" = ${empresaId} AND p.activo = true ${filtro}
      GROUP BY p.id ${condicion}
      ORDER BY stock ASC, p.nombre
      LIMIT ${lim}`,
    prisma.$queryRaw<{ valor: unknown; unidades: unknown; productos: bigint }[]>`
      SELECT COALESCE(SUM(GREATEST(i.cantidad, 0) * p.costo), 0) AS valor, COALESCE(SUM(GREATEST(i.cantidad, 0)), 0) AS unidades,
             COUNT(DISTINCT p.id) AS productos
      FROM productos p LEFT JOIN inventario_sucursal i ON i."productoId" = p.id
      WHERE p."empresaId" = ${empresaId} AND p.activo = true`,
  ]);
  return {
    filtro: e.filtro ?? "todos",
    valorInventarioACosto: num(valor[0]?.valor),
    unidadesTotales: Number(valor[0]?.unidades ?? 0),
    productosActivos: Number(valor[0]?.productos ?? 0),
    productos: filas.map((f) => ({
      nombre: f.nombre,
      sku: f.sku,
      categoria: f.categoria,
      stock: Number(f.stock),
      stockMinimo: f.minimo,
      precio: num(f.precio),
      costo: num(f.costo),
    })),
  };
}

async function productosSinVentas(empresaId: string, e: Entrada) {
  const dias = limite(e.dias, 60, 730);
  const lim = limite(e.limite, 20);
  const desde = new Date(Date.now() - dias * MS_DIA);
  const filas = await prisma.$queryRaw<{ nombre: string; sku: string; stock: unknown; costo: unknown; ultima: Date | null }[]>`
    SELECT p.nombre, p.sku, SUM(i.cantidad) AS stock, p.costo,
           (SELECT MAX(v.fecha) FROM venta_items vi JOIN ventas v ON v.id = vi."ventaId" WHERE vi."productoId" = p.id) AS ultima
    FROM productos p JOIN inventario_sucursal i ON i."productoId" = p.id
    WHERE p."empresaId" = ${empresaId} AND p.activo = true AND p."creadoEn" < ${desde}
      AND NOT EXISTS (SELECT 1 FROM venta_items vi JOIN ventas v ON v.id = vi."ventaId"
                      WHERE vi."productoId" = p.id AND v.fecha >= ${desde})
    GROUP BY p.id HAVING SUM(i.cantidad) > 0
    ORDER BY SUM(i.cantidad) * p.costo DESC
    LIMIT ${lim}`;
  const productos = filas.map((f) => ({
    nombre: f.nombre,
    sku: f.sku,
    stock: Number(f.stock),
    dineroQuietoACosto: num(Number(f.stock) * Number(f.costo)),
    ultimaVenta: f.ultima ? ymdCO(new Date(f.ultima)) : "nunca",
  }));
  return { dias, productos, totalDineroQuieto: num(productos.reduce((a, p) => a + p.dineroQuietoACosto, 0)) };
}

async function cuentasPorCobrar(empresaId: string, e: Entrada) {
  const lim = limite(e.limite, 15);
  const [creditos, cuotas] = await Promise.all([
    calcularCreditos(empresaId),
    prisma.cuotaCredito.findMany({
      where: { credito: { empresaId, activo: true, abandonadoEn: null } },
      select: { valor: true, pagado: true, fechaVencimiento: true, credito: { select: { cliente: { select: { nombre: true } } } } },
    }),
  ]);
  const porCliente = new Map<string, { cliente: string; pendiente: number; vencido: number; maxDiasRetraso: number; creditos: number }>();
  const sumar = (cliente: string, pendiente: number, vencido: boolean, diasRetraso: number) => {
    const c = porCliente.get(cliente) ?? { cliente, pendiente: 0, vencido: 0, maxDiasRetraso: 0, creditos: 0 };
    c.pendiente += pendiente;
    if (vencido) c.vencido += pendiente;
    c.maxDiasRetraso = Math.max(c.maxDiasRetraso, diasRetraso);
    c.creditos += 1;
    porCliente.set(cliente, c);
  };
  const activos = creditos.filter((c) => c.estado !== "PAGADO" && c.estado !== "ABANDONADO");
  for (const c of activos) sumar(c.clienteNombre, c.pendiente, c.estado === "VENCIDO", c.diasRetraso);
  const ahora = Date.now();
  for (const q of cuotas) {
    const pend = Number(q.valor) - Number(q.pagado);
    if (pend <= 0.009) continue;
    const venc = q.fechaVencimiento.getTime() < ahora;
    sumar(q.credito.cliente?.nombre ?? "Cliente", pend, venc, venc ? Math.floor((ahora - q.fechaVencimiento.getTime()) / MS_DIA) : 0);
  }
  const lista = [...porCliente.values()].sort((a, b) => b.pendiente - a.pendiente);
  return {
    totalPorCobrar: num(lista.reduce((a, c) => a + c.pendiente, 0)),
    totalVencido: num(lista.reduce((a, c) => a + c.vencido, 0)),
    clientesConDeuda: lista.length,
    abandonados: creditos.filter((c) => c.estado === "ABANDONADO").length,
    clientes: lista.slice(0, lim).map((c) => ({ ...c, pendiente: num(c.pendiente), vencido: num(c.vencido) })),
  };
}

async function gastos(empresaId: string, e: Entrada) {
  const r = rango(e.desde, e.hasta);
  const where = { empresaId, fecha: { gte: r.inicio, lte: r.fin } };
  const [porCat, porClase, grandes] = await Promise.all([
    prisma.gasto.groupBy({ by: ["categoria"], where, _sum: { monto: true }, _count: true, orderBy: { _sum: { monto: "desc" } } }),
    prisma.gasto.groupBy({ by: ["clasificacion"], where, _sum: { monto: true } }),
    prisma.gasto.findMany({ where, orderBy: { monto: "desc" }, take: 8, select: { categoria: true, descripcion: true, monto: true, fecha: true } }),
  ]);
  return {
    rango: { desde: r.desde, hasta: r.hasta },
    total: num(porCat.reduce((a, c) => a + Number(c._sum.monto ?? 0), 0)),
    porClasificacion: porClase.map((c) => ({ clasificacion: c.clasificacion, total: num(c._sum.monto) })),
    porCategoria: porCat.map((c) => ({ categoria: c.categoria, total: num(c._sum.monto), registros: c._count })),
    masGrandes: grandes.map((g) => ({ categoria: g.categoria, descripcion: g.descripcion, monto: num(g.monto), fecha: ymdCO(g.fecha) })),
  };
}

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

async function ventasPorDiaYHora(empresaId: string, e: Entrada) {
  const r = rango(e.desde, e.hasta);
  const filas = await prisma.$queryRaw<{ dow: number; hora: number; total: unknown; ventas: bigint }[]>`
    SELECT EXTRACT(DOW FROM (fecha AT TIME ZONE 'UTC') AT TIME ZONE ${TZ})::int AS dow,
           EXTRACT(HOUR FROM (fecha AT TIME ZONE 'UTC') AT TIME ZONE ${TZ})::int AS hora,
           SUM(total) AS total, COUNT(*) AS ventas
    FROM ventas WHERE "empresaId" = ${empresaId} AND fecha BETWEEN ${r.inicio} AND ${r.fin}
    GROUP BY 1, 2`;
  const porDia = DIAS.map((d) => ({ dia: d, total: 0, ventas: 0 }));
  const porHora = Array.from({ length: 24 }, (_, h) => ({ hora: `${String(h).padStart(2, "0")}:00`, total: 0, ventas: 0 }));
  for (const f of filas) {
    porDia[f.dow].total += Number(f.total);
    porDia[f.dow].ventas += Number(f.ventas);
    porHora[f.hora].total += Number(f.total);
    porHora[f.hora].ventas += Number(f.ventas);
  }
  return {
    rango: { desde: r.desde, hasta: r.hasta },
    porDiaDeLaSemana: porDia.map((d) => ({ ...d, total: num(d.total) })),
    porHora: porHora.filter((h) => h.ventas > 0).map((h) => ({ ...h, total: num(h.total) })),
  };
}

async function mejoresClientes(empresaId: string, e: Entrada) {
  const r = rango(e.desde, e.hasta);
  const lim = limite(e.limite, 10);
  const grupos = await prisma.venta.groupBy({
    by: ["clienteId"],
    where: { empresaId, fecha: { gte: r.inicio, lte: r.fin }, clienteId: { not: null } },
    _sum: { total: true },
    _count: true,
    orderBy: { _sum: { total: "desc" } },
    take: lim,
  });
  const clientes = await prisma.cliente.findMany({
    where: { empresaId, id: { in: grupos.map((g) => g.clienteId!) } },
    select: { id: true, nombre: true, puntos: true },
  });
  const porId = new Map(clientes.map((c) => [c.id, c]));
  return {
    rango: { desde: r.desde, hasta: r.hasta },
    clientes: grupos.map((g) => ({
      cliente: porId.get(g.clienteId!)?.nombre ?? "Cliente",
      totalComprado: num(g._sum.total),
      compras: g._count,
      puntos: porId.get(g.clienteId!)?.puntos ?? 0,
    })),
  };
}

async function buscarProducto(empresaId: string, e: Entrada) {
  const texto = String(e.texto ?? "").trim().slice(0, 80);
  if (!texto) return { productos: [] };
  const productos = await prisma.producto.findMany({
    where: {
      empresaId,
      OR: [
        { nombre: { contains: texto, mode: "insensitive" } },
        { sku: { contains: texto, mode: "insensitive" } },
        { codigoBarras: { contains: texto } },
        { categoria: { contains: texto, mode: "insensitive" } },
        { marca: { contains: texto, mode: "insensitive" } },
      ],
    },
    take: 10,
    select: {
      id: true, nombre: true, sku: true, categoria: true, marca: true, precio: true, costo: true,
      precioMayorista: true, stockMinimo: true, activo: true,
      inventario: { select: { cantidad: true, sucursal: { select: { nombre: true } } } },
    },
  });
  const desde = new Date(Date.now() - 30 * MS_DIA);
  const vendidos = productos.length
    ? await prisma.ventaItem.groupBy({
        by: ["productoId"],
        where: { productoId: { in: productos.map((p) => p.id) }, venta: { empresaId, fecha: { gte: desde } } },
        _sum: { cantidad: true },
      })
    : [];
  const porId = new Map(vendidos.map((v) => [v.productoId, v._sum.cantidad ?? 0]));
  return {
    productos: productos.map((p) => {
      const precio = Number(p.precio);
      const costo = Number(p.costo);
      return {
        nombre: p.nombre,
        sku: p.sku,
        categoria: p.categoria,
        marca: p.marca,
        activo: p.activo,
        precio: num(precio),
        costo: num(costo),
        margenPorcentaje: precio > 0 ? num(((precio - costo) / precio) * 100) : null,
        precioMayorista: p.precioMayorista == null ? null : num(p.precioMayorista),
        stockTotal: p.inventario.reduce((a, i) => a + i.cantidad, 0),
        stockPorSucursal: p.inventario.map((i) => ({ sucursal: i.sucursal.nombre, cantidad: i.cantidad })),
        stockMinimo: p.stockMinimo,
        unidadesVendidas30Dias: porId.get(p.id) ?? 0,
      };
    }),
  };
}

const EJECUTORES: Record<string, (empresaId: string, e: Entrada) => Promise<unknown>> = {
  resumen_ventas: resumenVentas,
  productos_vendidos: productosVendidos,
  inventario,
  productos_sin_ventas: productosSinVentas,
  cuentas_por_cobrar: cuentasPorCobrar,
  gastos,
  ventas_por_dia_y_hora: ventasPorDiaYHora,
  mejores_clientes: mejoresClientes,
  buscar_producto: buscarProducto,
};

export async function ejecutarHerramienta(nombre: string, empresaId: string, entrada: unknown) {
  const fn = EJECUTORES[nombre];
  if (!fn) throw new Error(`Herramienta desconocida: ${nombre}`);
  const e = entrada && typeof entrada === "object" ? (entrada as Entrada) : {};
  return fn(empresaId, e);
}
