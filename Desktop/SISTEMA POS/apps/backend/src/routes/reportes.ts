import type { FastifyInstance } from "fastify";
import { prisma } from "../lib/prisma.js";

// Las fechas de los filtros son días de Colombia (UTC-5). Antes se tomaban en la hora del servidor
// (UTC): el día empezaba a las 7 p. m. del día anterior y terminaba a las 7 p. m., así que las
// ventas de la noche caían en el día equivocado o no salían.
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
function rangoFechas(desde?: string, hasta?: string) {
  let d = desde && FECHA.test(desde) ? desde : undefined;
  let h = hasta && FECHA.test(hasta) ? hasta : undefined;
  if (d && h && d > h) [d, h] = [h, d]; // si vienen al revés, se intercambian
  const fin = h ? new Date(`${h}T23:59:59.999-05:00`) : new Date();
  const inicio = d ? new Date(`${d}T00:00:00.000-05:00`) : new Date(fin.getTime() - 30 * 24 * 60 * 60 * 1000);
  return { inicio, fin };
}

/** Día de Colombia (AAAA-MM-DD) de una fecha. */
function diaColombia(f: Date) {
  return new Date(f.getTime() - 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

async function totalesEnRango(empresaId: string, sucursalId: string | undefined, inicio: Date, fin: Date, canal?: string) {
  const [ventas, gastos] = await Promise.all([
    prisma.venta.aggregate({
      where: { empresaId, ...(sucursalId ? { sucursalId } : {}), ...(canal ? { canal: canal as any } : {}), fecha: { gte: inicio, lte: fin } },
      _sum: { total: true },
      _count: true,
    }),
    prisma.gasto.aggregate({
      where: { empresaId, ...(sucursalId ? { sucursalId } : {}), fecha: { gte: inicio, lte: fin } },
      _sum: { monto: true },
    }),
  ]);
  return {
    totalVentas: Number(ventas._sum.total ?? 0),
    numeroVentas: ventas._count,
    totalGastos: Number(gastos._sum.monto ?? 0),
  };
}

function variacionPorcentual(actual: number, anterior: number): number | null {
  if (anterior === 0) return actual === 0 ? 0 : null;
  return ((actual - anterior) / anterior) * 100;
}

export async function reportesRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  app.get("/reportes/resumen", async (request, reply) => {
    if (!request.user.permisos.includes("reportes.ver")) {
      return reply.code(403).send({ error: "No tienes permiso para ver reportes" });
    }
    const { empresaId } = request.user;
    const { desde, hasta, sucursalId, canal } = request.query as {
      desde?: string;
      hasta?: string;
      sucursalId?: string;
      canal?: string;
    };
    const { inicio, fin } = rangoFechas(desde, hasta);
    const duracionMs = fin.getTime() - inicio.getTime();
    const inicioAnterior = new Date(inicio.getTime() - duracionMs);
    const finAnterior = new Date(inicio.getTime() - 1);

    const [ventas, gastos, sucursales, periodoAnterior, gastoPautaAgg] = await Promise.all([
      prisma.venta.findMany({
        where: {
          empresaId,
          ...(sucursalId ? { sucursalId } : {}),
          ...(canal ? { canal: canal as any } : {}),
          fecha: { gte: inicio, lte: fin },
        },
        include: { items: { include: { producto: true } } },
      }),
      prisma.gasto.findMany({
        where: {
          empresaId,
          ...(sucursalId ? { sucursalId } : {}),
          fecha: { gte: inicio, lte: fin },
        },
      }),
      prisma.sucursal.findMany({ where: { empresaId, activo: true } }),
      totalesEnRango(empresaId, sucursalId, inicioAnterior, finAnterior, canal),
      prisma.gastoPauta.aggregate({
        where: { empresaId, fecha: { gte: inicio, lte: fin } },
        _sum: { gasto: true },
      }),
    ]);

    const totalVentas = ventas.reduce((acc, v) => acc + Number(v.total), 0);

    // Separar gastos por clasificación
    const totalCostos = gastos
      .filter((g) => g.clasificacion === "COSTO")
      .reduce((acc, g) => acc + Number(g.monto), 0);

    const totalGastos = gastos
      .filter((g) => g.clasificacion === "GASTO")
      .reduce((acc, g) => acc + Number(g.monto), 0);

    // Los items de "venta libre" no tienen producto (ni costo asociado).
    const costoVentas = ventas.reduce(
      (acc, v) => acc + v.items.reduce((a, i) => a + i.cantidad * Number(i.producto?.costo ?? 0), 0),
      0
    );

    // Utilidad bruta = Ventas - (Costo de Productos + Costos materiales)
    const utilidadBruta = totalVentas - costoVentas - totalCostos;
    const unidadesVendidas = ventas.reduce(
      (acc, v) => acc + v.items.reduce((a, i) => a + i.cantidad, 0),
      0
    );
    const ticketPromedio = ventas.length > 0 ? totalVentas / ventas.length : 0;

    const porProducto = new Map<string, { nombre: string; cantidad: number; total: number }>();
    for (const venta of ventas) {
      for (const item of venta.items) {
        // Las ventas libres se agrupan bajo su descripcion (no tienen producto).
        const clave = item.productoId ?? `libre:${item.descripcionLibre ?? "Venta libre"}`;
        const actual = porProducto.get(clave) ?? {
          nombre: item.producto?.nombre ?? item.descripcionLibre ?? "Venta libre",
          cantidad: 0,
          total: 0,
        };
        actual.cantidad += item.cantidad;
        actual.total += item.cantidad * Number(item.precioUnitario);
        porProducto.set(clave, actual);
      }
    }
    const productosMasVendidos = [...porProducto.entries()]
      .map(([productoId, v]) => ({ productoId, ...v }))
      .sort((a, b) => b.cantidad - a.cantidad)
      .slice(0, 10);

    const porDia = new Map<string, number>();
    for (const venta of ventas) {
      const dia = diaColombia(venta.fecha);
      porDia.set(dia, (porDia.get(dia) ?? 0) + Number(venta.total));
    }
    const ventasPorDia = [...porDia.entries()]
      .map(([fecha, total]) => ({ fecha, total }))
      .sort((a, b) => a.fecha.localeCompare(b.fecha));

    const porMetodoPago = new Map<string, number>();
    for (const venta of ventas) {
      porMetodoPago.set(venta.metodoPago, (porMetodoPago.get(venta.metodoPago) ?? 0) + Number(venta.total));
    }
    const ventasPorMetodoPago = [...porMetodoPago.entries()].map(([metodoPago, total]) => ({ metodoPago, total }));

    const porSucursal = new Map<string, number>();
    for (const venta of ventas) {
      porSucursal.set(venta.sucursalId, (porSucursal.get(venta.sucursalId) ?? 0) + Number(venta.total));
    }
    const ventasPorSucursal = sucursales
      .map((s) => ({ sucursalId: s.id, sucursalNombre: s.nombre, total: porSucursal.get(s.id) ?? 0 }))
      .filter((s) => s.total > 0)
      .sort((a, b) => b.total - a.total);

    // ANÁLISIS POR CANAL DE VENTA
    const porCanal = new Map<string, { total: number; cantidad: number; unidades: number }>();
    const canalesDisponibles = ["POS", "SHOPIFY", "WHATSAPP", "OTRO"];
    for (const canalNombre of canalesDisponibles) {
      porCanal.set(canalNombre, { total: 0, cantidad: 0, unidades: 0 });
    }
    for (const venta of ventas) {
      const canalNombre = venta.canal || "OTRO";
      const actual = porCanal.get(canalNombre) || { total: 0, cantidad: 0, unidades: 0 };
      actual.total += Number(venta.total);
      actual.cantidad += 1;
      actual.unidades += venta.items.reduce((acc, i) => acc + i.cantidad, 0);
      porCanal.set(canalNombre, actual);
    }
    const ventasPorCanal = canalesDisponibles.map((canal) => {
      const data = porCanal.get(canal) || { total: 0, cantidad: 0, unidades: 0 };
      return {
        canal,
        total: data.total,
        cantidad: data.cantidad,
        unidades: data.unidades,
        ticketPromedio: data.cantidad > 0 ? data.total / data.cantidad : 0,
        porcentajeVentas: totalVentas > 0 ? (data.total / totalVentas) * 100 : 0,
      };
    });

    const gastoPauta = Number(gastoPautaAgg._sum.gasto ?? 0);
    const roas = gastoPauta > 0 ? totalVentas / gastoPauta : null;

    // ANÁLISIS DE PROVEEDORES EN EL PERÍODO
    const proveedoresMap = new Map<
      string,
      { id: string; nombre: string; productos: number; valorVendido: number; costo: number; utilidad: number; margenPorcentaje: number }
    >();

    // Obtener todos los proveedores de la empresa
    const proveedoresData = await prisma.proveedor.findMany({
      where: { empresaId },
      include: { productos: { where: { empresaId } } },
    });

    // Inicializar cada proveedor
    for (const prov of proveedoresData) {
      proveedoresMap.set(prov.id, {
        id: prov.id,
        nombre: prov.nombre,
        productos: prov.productos.length,
        valorVendido: 0,
        costo: 0,
        utilidad: 0,
        margenPorcentaje: 0,
      });
    }

    // Calcular ventas y costos reales por proveedor basados en los items vendidos en el período
    for (const venta of ventas) {
      for (const item of venta.items) {
        if (item.producto?.proveedorId) {
          const provData = proveedoresMap.get(item.producto.proveedorId);
          if (provData) {
            const valorItem = item.cantidad * Number(item.precioUnitario);
            const costoItem = item.cantidad * Number(item.producto.costo ?? 0);
            provData.valorVendido += valorItem;
            provData.costo += costoItem;
          }
        }
      }
    }

    // Calcular utilidad y margen por proveedor
    const proveedores = Array.from(proveedoresMap.values())
      .map((prov) => ({
        ...prov,
        utilidad: prov.valorVendido - prov.costo,
        margenPorcentaje: prov.valorVendido > 0 ? ((prov.valorVendido - prov.costo) / prov.valorVendido) * 100 : 0,
      }))
      .filter((prov) => prov.valorVendido > 0)
      .sort((a, b) => b.utilidad - a.utilidad);

    return {
      rango: { inicio: inicio.toISOString(), fin: fin.toISOString() },
      totalVentas,
      totalCostos,
      totalGastos,
      costoVentas,
      utilidadBruta,
      numeroVentas: ventas.length,
      unidadesVendidas,
      ticketPromedio,
      gastoPauta,
      roas,
      productosMasVendidos,
      ventasPorDia,
      ventasPorMetodoPago,
      ventasPorSucursal,
      ventasPorCanal,
      proveedores,
      comparacion: {
        totalVentasAnterior: periodoAnterior.totalVentas,
        variacionVentas: variacionPorcentual(totalVentas, periodoAnterior.totalVentas),
        variacionNumeroVentas: variacionPorcentual(ventas.length, periodoAnterior.numeroVentas),
      },
    };
  });

  // 📦 GET /reportes/analisis-proveedores - Análisis de Proveedores para Cliente
  app.get("/reportes/analisis-proveedores", async (request, reply) => {
    try {
      if (!request.user.permisos.includes("reportes.ver")) {
        return reply.code(403).send({ error: "No tienes permiso para ver reportes" });
      }

      const { empresaId } = request.user;
      console.log(`📦 ANALYTICS: Fetching data for empresa ${empresaId}`);

      // Obtener proveedores de esta empresa con sus productos e inventario
      const proveedores = await prisma.proveedor.findMany({
        where: { empresaId }, // CRÍTICO: Filtro por empresaId
        include: {
          productos: {
            where: { empresaId }, // CRÍTICO: Filtro por empresaId
            include: {
              inventario: true, // InventarioSucursal
            },
          },
        },
      });

      console.log(`📦 ANALYTICS: Found ${proveedores.length} proveedores for empresa ${empresaId}`);

      // Calcular ranking dinámicamente
      interface ProveedorCalculo {
        id: string;
        nombre: string;
        productos: number;
        unidades: number;
        costo: number;
        venta: number;
        utilidad: number;
        margenPorcentaje: number;
        unidadesVendidas?: number;
        valorVendido?: number;
        rotacion?: number;
      }

      // Precargar datos de ventas históricas REALES por proveedor
      // Consultar todas las ventas históricas de la empresa
      const ventasReales = await prisma.venta.findMany({
        where: { empresaId },
        include: {
          items: {
            include: {
              producto: {
                include: {
                  proveedor: true,
                },
              },
            },
          },
        },
      });

      console.log(`📊 ANALYTICS: Found ${ventasReales.length} total sales for empresa ${empresaId}`);

      // Agrupar ventas por proveedor
      const ventasPorProveedor = new Map<string, { unidades: number; valor: number }>();

      for (const venta of ventasReales) {
        for (const item of venta.items) {
          if (item.producto?.proveedorId) {
            const provId = item.producto.proveedorId;
            const actual = ventasPorProveedor.get(provId) || { unidades: 0, valor: 0 };
            actual.unidades += item.cantidad;
            actual.valor += item.cantidad * Number(item.precioUnitario);
            ventasPorProveedor.set(provId, actual);
          }
        }
      }

      console.log(`💰 ANALYTICS: Processed sales data for ${ventasPorProveedor.size} providers`);

      const ranking: ProveedorCalculo[] = proveedores
        .map((prov) => {
          let totalProductos = 0;
          let totalUnidades = 0;
          let totalCosto = 0;
          let totalVenta = 0;

          for (const producto of prov.productos) {
            totalProductos++;
            let cantidadProducto = 0;
            for (const inv of producto.inventario) {
              cantidadProducto += inv.cantidad;
            }
            totalUnidades += cantidadProducto;
            totalCosto += Number(producto.costo) * cantidadProducto;
            totalVenta += Number(producto.precio) * cantidadProducto;
          }

          const utilidad = totalVenta - totalCosto;
          const margenPorcentaje = totalVenta > 0 ? (utilidad / totalVenta) * 100 : 0;

          // Datos de histórico
          const ventasHistProv = ventasPorProveedor.get(prov.id) || { unidades: 0, valor: 0 };
          const rotacion = totalUnidades > 0 ? Number((ventasHistProv.unidades / totalUnidades).toFixed(2)) : 0;

          return {
            id: prov.id,
            nombre: prov.nombre,
            productos: totalProductos,
            unidades: totalUnidades,
            costo: Math.round(totalCosto),
            venta: Math.round(totalVenta),
            utilidad: Math.round(utilidad),
            margenPorcentaje: Number(margenPorcentaje.toFixed(1)),
            unidadesVendidas: Math.round(ventasHistProv.unidades),
            valorVendido: Math.round(ventasHistProv.valor),
            rotacion,
          };
        })
        .filter((prov) => prov.productos > 0)
        .sort((a, b) => b.costo - a.costo);

      // Calcular KPIs
      const totalProveedores = ranking.length;
      const valorInventario = ranking.reduce((sum, p) => sum + p.costo, 0);
      const valorVenta = ranking.reduce((sum, p) => sum + p.venta, 0);
      const utilidadPotencial = ranking.reduce((sum, p) => sum + p.utilidad, 0);

      const kpis = {
        totalProveedores,
        valorInventario,
        valorVenta,
        utilidadPotencial,
      };

      // Gráfico de distribución
      interface DistribucionItem {
        nombre: string;
        valor: number;
        porcentaje: number;
      }

      const top5Ranking = ranking.slice(0, 5);
      const sumaTop5 = top5Ranking.reduce((sum, p) => sum + p.costo, 0);
      const graficoDistribucion: DistribucionItem[] = top5Ranking.map((prov) => ({
        nombre: prov.nombre,
        valor: prov.costo,
        porcentaje: sumaTop5 > 0 ? Number(((prov.costo / sumaTop5) * 100).toFixed(1)) : 0,
      }));

      // Insights dinámicos
      interface Insight {
        id: string;
        icon: string;
        titulo: string;
        descripcion: string;
        tipo: string;
      }

      const insights: Insight[] = [];

      if (ranking.length > 0) {
        const mayor = ranking[0];
        const porcentajeMayor = valorInventario > 0
          ? Number(((mayor.costo / valorInventario) * 100).toFixed(0))
          : 0;
        insights.push({
          id: "insight-1",
          icon: "dollar-sign",
          titulo: "Mayor Inversión",
          descripcion: `${mayor.nombre} concentra el ${porcentajeMayor}% del inventario ($${(mayor.costo / 1000000).toFixed(1)}M)`,
          tipo: "info",
        });
      }

      if (ranking.length > 0) {
        const masRentable = ranking.reduce((prev, curr) =>
          curr.margenPorcentaje > prev.margenPorcentaje ? curr : prev
        );
        insights.push({
          id: "insight-2",
          icon: "trending-up",
          titulo: "Mayor Rentabilidad",
          descripcion: `${masRentable.nombre} lidera con ${masRentable.margenPorcentaje}% de margen bruto`,
          tipo: "success",
        });
      }

      if (ranking.length > 0) {
        const conPocosStock = ranking.filter((p) => p.unidades < 100);
        if (conPocosStock.length > 0) {
          insights.push({
            id: "insight-3",
            icon: "alert-triangle",
            titulo: "Stock Bajo",
            descripcion: `${conPocosStock.length} proveedor(es) con menos de 100 unidades en inventario`,
            tipo: "warning",
          });
        } else {
          insights.push({
            id: "insight-3",
            icon: "check-circle",
            titulo: "Inventario Saludable",
            descripcion: `Todos los proveedores tienen stock adecuado (${ranking.reduce((sum, p) => sum + p.unidades, 0)} unidades totales)`,
            tipo: "success",
          });
        }
      }

      // Gráficos Power BI
      interface GraficoComparativoItem {
        nombre: string;
        "Inversión Actual": number;
        "Ventas Históricas": number;
      }

      interface GraficoTendenciaItem {
        mes: string;
        ventas: number;
      }

      // Gráfico Comparativo: Top 10 proveedores
      const top10 = ranking.slice(0, 10);
      const graficoComparativo: GraficoComparativoItem[] = top10.map((prov) => ({
        nombre: prov.nombre,
        "Inversión Actual": prov.costo,
        "Ventas Históricas": prov.valorVendido || 0,
      }));

      // Gráfico Tendencia: Últimos 6 meses (DATOS REALES)
      const graficoTendencia: GraficoTendenciaItem[] = [];
      const mesActual = new Date().getMonth();
      const anioActual = new Date().getFullYear();

      // Agrupar ventas reales por mes
      const ventasPorMes = new Map<string, number>();

      for (let i = 5; i >= 0; i--) {
        const fecha = new Date(anioActual, mesActual - i, 1);
        const siguienteMes = new Date(anioActual, mesActual - i + 1, 1);
        const mesNombre = fecha.toLocaleDateString("es-CO", { month: "short" });

        // Sumar todas las ventas de este mes
        const ventasMesReal = ventasReales
          .filter(v => v.fecha >= fecha && v.fecha < siguienteMes)
          .reduce((sum, v) => sum + Number(v.total), 0);

        graficoTendencia.push({
          mes: mesNombre,
          ventas: Math.round(ventasMesReal),
        });
      }

      console.log(`📈 ANALYTICS: Tendencia calculada con datos reales: ${graficoTendencia.length} meses`);

      // Gráfico Márgenes: Top 10 proveedores con su margen bruto
      interface GraficoMargenesItem {
        nombre: string;
        margen: number;
      }
      const graficoMargenes: GraficoMargenesItem[] = top10.map((prov) => ({
        nombre: prov.nombre,
        margen: Number(prov.margenPorcentaje.toFixed(1)),
      }));

      // Gráfico Rotación: Top 10 proveedores con su rotación
      interface GraficoRotacionItem {
        nombre: string;
        rotacion: number;
      }
      const graficoRotacion: GraficoRotacionItem[] = top10.map((prov) => ({
        nombre: prov.nombre,
        rotacion: prov.rotacion || 0,
      }));

      console.log(`✅ ANALYTICS: Real data ready for empresa ${empresaId}`);
      reply.send({
        insights,
        kpis,
        graficoDistribucion,
        graficoComparativo,
        graficoTendencia,
        graficoMargenes,
        graficoRotacion,
        ranking,
      });
    } catch (error: any) {
      console.error("❌ ANALYTICS ERROR:", {
        error: error.message,
        stack: error.stack,
      });

      // Fallback con estructura válida
      reply.send({
        insights: [],
        kpis: {
          totalProveedores: 0,
          valorInventario: 0,
          valorVenta: 0,
          utilidadPotencial: 0,
        },
        graficoDistribucion: [],
        ranking: [],
      });
    }
  });

  // 📦 GET /reportes/analisis-proveedores/:proveedorId/productos - Detalle de Productos del Proveedor
  app.get("/reportes/analisis-proveedores/:proveedorId/productos", async (request, reply) => {
    try {
      if (!request.user.permisos.includes("reportes.ver")) {
        return reply.code(403).send({ error: "No tienes permiso para ver reportes" });
      }

      const { empresaId } = request.user;
      const { proveedorId } = request.params as any;

      console.log(`📦 DRILL-DOWN: Fetching products for proveedor ${proveedorId} en empresa ${empresaId}`);

      // CRÍTICO: Filtrar por proveedorId AND empresaId para seguridad
      const productos = await prisma.producto.findMany({
        where: {
          proveedorId: proveedorId,
          empresaId: empresaId, // ← SEGURIDAD: Solo ver productos de esta empresa
        },
        include: {
          inventario: true, // InventarioSucursal
        },
      });

      console.log(`📦 DRILL-DOWN: Found ${productos.length} products for proveedor ${proveedorId}`);

      // Mapear y calcular valores
      interface ProductoDetalle {
        id: string;
        nombre: string;
        sku: string;
        stockTotal: number;
        costoUnitario: number;
        precioVenta: number;
        valorInventarioCosto: number;
        utilidadPotencial: number;
      }

      const productosDetallados: ProductoDetalle[] = productos.map((prod) => {
        // Sumar inventario de todas las sucursales
        const stockTotal = prod.inventario.reduce((sum, inv) => sum + inv.cantidad, 0);
        const costoUnitario = Number(prod.costo);
        const precioVenta = Number(prod.precio);
        const valorInventarioCosto = stockTotal * costoUnitario;
        const utilidadUnitaria = precioVenta - costoUnitario;
        const utilidadPotencial = stockTotal * utilidadUnitaria;

        return {
          id: prod.id,
          nombre: prod.nombre,
          sku: prod.sku,
          stockTotal,
          costoUnitario: Math.round(costoUnitario),
          precioVenta: Math.round(precioVenta),
          valorInventarioCosto: Math.round(valorInventarioCosto),
          utilidadPotencial: Math.round(utilidadPotencial),
        };
      });

      console.log(`✅ DRILL-DOWN: Products ready for proveedor ${proveedorId}`);
      reply.send(productosDetallados);
    } catch (error: any) {
      console.error("❌ DRILL-DOWN ERROR:", {
        error: error.message,
        stack: error.stack,
        proveedorId: (request.params as any).proveedorId,
      });

      // Fallback: array vacío (seguridad)
      reply.send([]);
    }
  });
}
