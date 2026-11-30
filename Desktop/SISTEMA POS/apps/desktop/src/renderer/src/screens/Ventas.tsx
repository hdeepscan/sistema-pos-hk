import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { useSesionStore, usePermiso } from "../lib/store";
import { useVentaCreada } from "../lib/socket";
import { BotonesExportar } from "../lib/BotonesExportar";
import type { ColumnaExport } from "../lib/export";
import { mensajeError } from "../lib/errores";
import { electronAPI } from "../lib/electron-api";
import { generarSvgCodigoBarras } from "../lib/barcode";
import { Pagination } from "../components/Pagination";
import type { ReciboData } from "../../../shared/api-types";

interface VentaItem {
  id: string;
  // null en items de "venta libre" (concepto suelto sin producto).
  productoId: string | null;
  descripcionLibre?: string | null;
  cantidad: number;
  cantidadDevuelta: number;
  precioUnitario: string | number;
  producto: {
    nombre: string;
    sku: string;
    imagenUrl: string | null;
    costo: string | number;
    precio?: string | number;
    codigoBarras?: string | null;
  } | null;
}

// Nombre a mostrar de un item: el producto, o la descripcion si es venta libre.
function nombreItem(i: VentaItem): string {
  return i.producto?.nombre ?? i.descripcionLibre ?? "Venta libre";
}

interface Venta {
  id: string;
  consecutivo: number;
  total: string | number;
  metodoPago: string;
  canal: string;
  fecha: string;
  sucursalId: string;
  descuento: string | number | null;
  ventaLibre?: boolean;
  observaciones?: string | null;
  items: VentaItem[];
  cliente: { nombre: string } | null;
  usuario: { id: string; nombre: string } | null;
}

interface Cliente {
  id: string;
  nombre: string;
}

// Iconos SVG inline
const Iconos = {
  print: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <polyline points="6 9 6 2 18 2 18 9"></polyline>
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path>
      <rect x="6" y="14" width="12" height="8"></rect>
    </svg>
  ),
  tag: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path>
      <line x1="7" y1="7" x2="7.01" y2="7"></line>
    </svg>
  ),
};

const ESTADOS_CREDITO: Record<string, string> = {
  VIGENTE: "Vigente",
  PROXIMO_A_VENCER: "Proximo a vencer",
  VENCIDO: "Vencido",
  PAGADO: "Pagada",
  ABANDONADO: "Abandonado",
};

const ETIQUETAS_CANAL: Record<string, string> = {
  POS: "Punto de venta",
  SHOPIFY: "Shopify",
  WHATSAPP: "WhatsApp",
  OTRO: "Otro",
};

const badgeCanal: Record<string, string> = {
  POS: "neutral",
  SHOPIFY: "success",
  WHATSAPP: "warning",
  OTRO: "neutral",
};

const badgePago: Record<string, string> = {
  EFECTIVO: "success",
  TARJETA: "neutral",
  TRANSFERENCIA: "neutral",
  CREDITO: "warning",
  OTRO: "neutral",
};

function resumenItems(items: VentaItem[]): string {
  const nombres = items.map((i) => `${i.cantidad}x ${nombreItem(i)}`);
  if (nombres.length <= 2) return nombres.join(", ");
  return `${nombres.slice(0, 2).join(", ")} y ${nombres.length - 2} mas`;
}

function columnasExportVentas(
  sucursales: { id: string; nombre: string }[],
  estadoDe: (venta: Venta) => string
): ColumnaExport<Venta>[] {
  return [
    { encabezado: "Numero de factura", clave: "consecutivo", formato: (v) => `#${v}` },
    { encabezado: "Fecha", clave: "fecha", formato: (v) => new Date(v).toLocaleString("es-CO") },
    { encabezado: "Sucursal", clave: "sucursalId", formato: (v) => sucursales.find((s) => s.id === v)?.nombre ?? "" },
    { encabezado: "Cliente", clave: "cliente", formato: (v) => v?.nombre ?? "" },
    { encabezado: "Cajero", clave: "usuario", formato: (v) => v?.nombre ?? "" },
    { encabezado: "Productos", clave: "items", formato: (_v, fila) => resumenItems(fila.items) },
    {
      encabezado: "Cantidad",
      clave: "items",
      formato: (_v, fila) => String(fila.items.reduce((acc, i) => acc + i.cantidad, 0)),
    },
    { encabezado: "Total", clave: "total", formato: (v) => String(v) },
    { encabezado: "Metodo de pago", clave: "metodoPago" },
    { encabezado: "Canal de venta", clave: "canal", formato: (v) => ETIQUETAS_CANAL[v] ?? v },
    { encabezado: "Estado", clave: "id", formato: (_v, fila) => estadoDe(fila) },
    {
      encabezado: "Ganancia",
      clave: "total",
      formato: (v, fila) => {
        const costoTotal = fila.items.reduce((acc, i) => acc + i.cantidad * Number(i.producto?.costo ?? 0), 0);
        return String(Number(v) - costoTotal);
      },
    },
  ];
}

export default function Ventas() {
  const { sucursales, sucursalActivaId, empresa } = useSesionStore();
  const [ventas, setVentas] = useState<Venta[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [estadoPorVenta, setEstadoPorVenta] = useState<Map<string, string>>(new Map());
  const [filtroSucursal, setFiltroSucursal] = useState<string>(sucursalActivaId ?? "");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [rangoFecha, setRangoFecha] = useState("personalizado");
  const [montoMin, setMontoMin] = useState("");
  const [montoMax, setMontoMax] = useState("");
  const [filtroClienteId, setFiltroClienteId] = useState("");
  const [filtroUsuarioId, setFiltroUsuarioId] = useState("");
  const [filtroMetodoPago, setFiltroMetodoPago] = useState("");
  const [filtroCanal, setFiltroCanal] = useState("");
  const [filtroEstado, setFiltroEstado] = useState("");
  const [cargando, setCargando] = useState(true);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [seleccionada, setSeleccionada] = useState<Venta | null>(null);
  const [totalReal, setTotalReal] = useState(0);
  const [totalCartera, setTotalCartera] = useState(0);

  const handleRangoFecha = (rango: string) => {
    setRangoFecha(rango);

    if (rango === "personalizado") {
      // No hacer nada, dejar que el usuario edite manualmente
      return;
    }

    const ahora = new Date();
    // Fecha local (no UTC): con toISOString, después de las 7 p. m. en Colombia "hoy" salía como mañana.
    const desdeStr = (fecha: Date) =>
      `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, "0")}-${String(fecha.getDate()).padStart(2, "0")}`;

    switch (rango) {
      case "hoy":
        setDesde(desdeStr(ahora));
        setHasta(desdeStr(ahora));
        break;
      case "ayer":
        const ayer = new Date(ahora);
        ayer.setDate(ayer.getDate() - 1);
        setDesde(desdeStr(ayer));
        setHasta(desdeStr(ayer));
        break;
      case "ultimos_7":
        const hace7 = new Date(ahora);
        hace7.setDate(hace7.getDate() - 6); // hoy + 6 días anteriores = 7 días
        setDesde(desdeStr(hace7));
        setHasta(desdeStr(ahora));
        break;
      case "ultimos_15":
        const hace15 = new Date(ahora);
        hace15.setDate(hace15.getDate() - 14);
        setDesde(desdeStr(hace15));
        setHasta(desdeStr(ahora));
        break;
      case "este_mes":
        const primeroDelMes = new Date(ahora.getFullYear(), ahora.getMonth(), 1);
        setDesde(desdeStr(primeroDelMes));
        setHasta(desdeStr(ahora));
        break;
    }
  };

  // Solo la respuesta de la última consulta se muestra: si cambian los filtros mientras otra
  // consulta (o el refresco automático) está en curso, la respuesta vieja se descarta.
  const consultaActual = useRef(0);

  const cargar = useCallback(async (silencioso = false) => {
    const consulta = ++consultaActual.current;
    if (!silencioso) setCargando(true);
    try {
      // "" = Todas las sucursales (antes se reemplazaba por la sucursal activa y "Todas" no funcionaba).
      const params = {
        sucursalId: filtroSucursal || undefined,
        desde: desde || undefined,
        hasta: hasta || undefined,
        montoMin: montoMin || undefined,
        montoMax: montoMax || undefined,
        clienteId: filtroClienteId || undefined,
        usuarioId: filtroUsuarioId || undefined,
        metodoPago: filtroMetodoPago || undefined,
        canal: filtroCanal || undefined,
        limit: 2000,
      };

      // Cargar ventas y totales en paralelo
      const [ventasRes, totalesRes] = await Promise.all([
        api.get<Venta[]>("/ventas", { params }),
        api.get<{ totalReal: number; totalCartera: number }>("/ventas/totales-resumen", { params }).catch(() => ({
          data: { totalReal: 0, totalCartera: 0 },
        })),
      ]);

      if (consulta !== consultaActual.current) return;
      setVentas(ventasRes.data);
      setTotalReal(totalesRes.data.totalReal);
      setTotalCartera(totalesRes.data.totalCartera);
      setErrorCarga(null);
    } catch (err) {
      if (consulta !== consultaActual.current) return;
      console.error("Error al cargar ventas:", err);
      setErrorCarga(mensajeError(err, "No se pudieron cargar las ventas con estos filtros"));
    } finally {
      if (consulta === consultaActual.current) setCargando(false);
    }
  }, [filtroSucursal, desde, hasta, montoMin, montoMax, filtroClienteId, filtroUsuarioId, filtroMetodoPago, filtroCanal]);

  const reimprimir = useCallback(async (venta: Venta, sucursalNombre: string) => {
    try {
      // Construir datos del recibo como en Pos.tsx
      const reciboData: ReciboData = {
        empresaNombre: empresa?.nombre ?? "",
        sucursalNombre: sucursalNombre,
        consecutivo: venta.consecutivo,
        fecha: new Date(venta.fecha).toLocaleString("es-CO"),
        cajero: venta.usuario?.nombre ?? "Desconocido",
        cliente: venta.cliente?.nombre ? { nombre: venta.cliente.nombre } : null,
        items: venta.items.map((item) => ({
          nombre: item.producto?.nombre || item.descripcionLibre || "Venta libre",
          cantidad: item.cantidad,
          precioUnitario: Number(item.precioUnitario),
        })),
        total: Number(venta.total),
        metodoPago: venta.metodoPago,
        descuento: Number(venta.descuento) || undefined,
      };

      const config = await electronAPI.getConfig();
      console.log(`[REPRINT] Reimprimir recibo #${venta.consecutivo} con impresora: ${config.printerName || "default"}`);
      await electronAPI.generarReciboPDF(reciboData, config.printerName);
    } catch (err) {
      console.error("Error al reimprimir recibo:", err);
      mensajeError("No se pudo reimprimir el recibo");
    }
  }, [empresa]);

  const imprimirEtiquetas = useCallback(async (venta: Venta) => {
    try {
      // Construir items de etiquetas a partir de los productos de la venta
      const items = venta.items
        .filter((item) => item.producto) // Solo productos, no ventas libres
        .map((item) => ({
          nombre: item.producto!.nombre,
          sku: item.producto!.sku,
          precio: Number(item.producto!.precio || item.precioUnitario),
          copias: item.cantidad,
          svgCodigoBarras: generarSvgCodigoBarras(item.producto!.codigoBarras || item.producto!.sku),
        }));

      if (items.length === 0) {
        mensajeError("No hay productos para imprimir etiquetas");
        return;
      }

      const config = await electronAPI.getConfig();
      console.log(`[LABELS] Imprimiendo ${items.length} etiqueta(s) para venta #${venta.consecutivo}`);

      const resultado = await electronAPI.printODescargarEtiquetas(items, config.printerName || null, "rollo2");

      if (resultado.imprimio) {
        console.log(`[LABELS] ${items.length} etiqueta(s) impresa(s) correctamente`);
      }
    } catch (err) {
      console.error("Error al imprimir etiquetas:", err);
      mensajeError("No se pudieron imprimir las etiquetas");
    }
  }, []);

  const cambiarCanal = useCallback(async (ventaId: string, nuevoCanal: string) => {
    try {
      await api.put(`/ventas/${ventaId}/canal`, { canal: nuevoCanal });
      cargar(); // Recargar lista de ventas
    } catch (err) {
      console.error("Error al cambiar canal:", err);
      mensajeError("No se pudo cambiar el canal");
    }
  }, [cargar]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  // Auto-refresh cada 10 segundos como fallback si el WebSocket no funciona
  useEffect(() => {
    const intervalo = setInterval(() => {
      void cargar(true);
    }, 10000);
    return () => clearInterval(intervalo);
  }, [cargar]);

  useEffect(() => {
    api.get<Cliente[]>("/clientes").then(({ data }) => setClientes(data));
  }, []);

  useEffect(() => {
    Promise.all([
      api.get("/creditos", { params: { estado: undefined } }).catch(() => ({ data: [] })),
      api.get("/creditos", { params: { estado: "PAGADO" } }).catch(() => ({ data: [] })),
      api.get("/creditos", { params: { estado: "ABANDONADO" } }).catch(() => ({ data: [] })),
    ]).then(([activos, pagados, abandonados]) => {
      const mapa = new Map<string, string>();
      for (const c of [...activos.data, ...pagados.data, ...abandonados.data]) mapa.set(c.ventaId, c.estado);
      setEstadoPorVenta(mapa);
    });
  }, [ventas]);

  // Escucha cuando se crea una venta y recarga inmediatamente
  useVentaCreada(useCallback(() => {
    console.log("Venta creada detectada, recargando...");
    void cargar(true);
  }, [cargar]));

  // Se acumulan los cajeros vistos: si la lista dependiera solo de las ventas cargadas, al
  // filtrar por un cajero desaparecerían los demás de las opciones.
  const [cajerosVistos, setCajerosVistos] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    setCajerosVistos((prev) => {
      let cambio = false;
      const mapa = new Map(prev);
      for (const v of ventas) {
        if (v.usuario && mapa.get(v.usuario.id) !== v.usuario.nombre) {
          mapa.set(v.usuario.id, v.usuario.nombre);
          cambio = true;
        }
      }
      return cambio ? mapa : prev;
    });
  }, [ventas]);
  const cajeros = useMemo(
    () => [...cajerosVistos.entries()].map(([id, nombre]) => ({ id, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre)),
    [cajerosVistos]
  );

  function estadoDe(venta: Venta): string {
    if (venta.metodoPago !== "CREDITO") return "Pagada";
    const estado = estadoPorVenta.get(venta.id);
    return estado ? ESTADOS_CREDITO[estado] ?? estado : "Vigente";
  }

  const ventasFiltradas = useMemo(() => {
    let resultado = ventas;
    if (filtroEstado) {
      resultado = resultado.filter((v) => estadoDe(v) === filtroEstado);
    }
    return resultado;
  }, [ventas, filtroEstado]);

  const totalListado = ventasFiltradas.reduce((acc, v) => acc + Number(v.total), 0);

  const limpiarFiltros = useCallback(() => {
    setFiltroSucursal(sucursalActivaId ?? "");
    setDesde("");
    setHasta("");
    setRangoFecha("personalizado");
    setMontoMin("");
    setMontoMax("");
    setFiltroClienteId("");
    setFiltroUsuarioId("");
    setFiltroMetodoPago("");
    setFiltroCanal("");
    setFiltroEstado("");
  }, [sucursalActivaId]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Ventas</h2>
          <p>Historial de ventas registradas, en vivo</p>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 16, alignItems: "flex-start" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
              Sucursal
            </label>
            <select value={filtroSucursal} onChange={(e) => setFiltroSucursal(e.target.value)} style={{ width: "100%", height: 42, padding: "8px 12px", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 14 }}>
              <option value="">Todas</option>
              {sucursales.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nombre}
                </option>
              ))}
            </select>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
              Periodo
            </label>
            <select value={rangoFecha} onChange={(e) => handleRangoFecha(e.target.value)} style={{ width: "100%", height: 42, padding: "8px 12px", border: "2px solid #3B82F6", borderRadius: 8, fontSize: 14, backgroundColor: "#F0F9FF", color: "#0F172A", fontWeight: 500 }}>
              <option value="personalizado">Personalizado</option>
              <option value="hoy">Hoy</option>
              <option value="ayer">Ayer</option>
              <option value="ultimos_7">Últimos 7 días</option>
              <option value="ultimos_15">Últimos 15 días</option>
              <option value="este_mes">Este Mes</option>
            </select>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
              Desde
            </label>
            <input type="date" value={desde} onChange={(e) => {
              setDesde(e.target.value);
              if (rangoFecha !== "personalizado") setRangoFecha("personalizado");
            }} style={{ width: "100%", height: 42, padding: "8px 12px", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 14 }} />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
              Hasta
            </label>
            <input type="date" value={hasta} onChange={(e) => {
              setHasta(e.target.value);
              if (rangoFecha !== "personalizado") setRangoFecha("personalizado");
            }} style={{ width: "100%", height: 42, padding: "8px 12px", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 14 }} />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
              Monto minimo
            </label>
            <input type="number" placeholder="0" value={montoMin} onChange={(e) => setMontoMin(e.target.value)} style={{ width: "100%", height: 42, padding: "8px 12px", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 14 }} />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
              Monto maximo
            </label>
            <input type="number" placeholder="Sin limite" value={montoMax} onChange={(e) => setMontoMax(e.target.value)} style={{ width: "100%", height: 42, padding: "8px 12px", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 14 }} />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
              Cliente
            </label>
            <select value={filtroClienteId} onChange={(e) => setFiltroClienteId(e.target.value)} style={{ width: "100%", height: 42, padding: "8px 12px", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 14 }}>
              <option value="">Todos</option>
              {clientes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                </option>
              ))}
            </select>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
              Cajero
            </label>
            <select value={filtroUsuarioId} onChange={(e) => setFiltroUsuarioId(e.target.value)} style={{ width: "100%", height: 42, padding: "8px 12px", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 14 }}>
              <option value="">Todos</option>
              {cajeros.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                </option>
              ))}
            </select>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
              Metodo de pago
            </label>
            <select value={filtroMetodoPago} onChange={(e) => setFiltroMetodoPago(e.target.value)} style={{ width: "100%", height: 42, padding: "8px 12px", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 14 }}>
              <option value="">Todos</option>
              <option value="EFECTIVO">Efectivo</option>
              <option value="TARJETA">Tarjeta</option>
              <option value="TRANSFERENCIA">Transferencia</option>
              <option value="CREDITO">Credito</option>
              <option value="OTRO">Otro</option>
            </select>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
              Canal de venta
            </label>
            <select value={filtroCanal} onChange={(e) => setFiltroCanal(e.target.value)} style={{ width: "100%", height: 42, padding: "8px 12px", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 14 }}>
              <option value="">Todos</option>
              <option value="POS">Punto de venta</option>
              <option value="SHOPIFY">Shopify</option>
              <option value="WHATSAPP">WhatsApp</option>
              <option value="OTRO">Otro</option>
            </select>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
              Estado
            </label>
            <select value={filtroEstado} onChange={(e) => setFiltroEstado(e.target.value)} style={{ width: "100%", height: 42, padding: "8px 12px", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 14 }}>
              <option value="">Todos</option>
              <option value="Pagada">Pagada</option>
              <option value="Vigente">Vigente</option>
              <option value="Proximo a vencer">Proximo a vencer</option>
              <option value="Vencido">Vencido</option>
              <option value="Abandonado">Abandonado</option>
            </select>
          </div>
          <div style={{ display: "flex", alignItems: "flex-end" }}>
            <button className="secondary" type="button" onClick={limpiarFiltros} style={{ width: "100%", height: 42 }}>
              Limpiar filtros
            </button>
          </div>
        </div>
      </div>

      <div className="toolbar" style={{ marginBottom: 16 }}>
        <BotonesExportar
          nombreArchivo="ventas"
          titulo="Historial de ventas"
          columnas={columnasExportVentas(sucursales, estadoDe)}
          filas={ventasFiltradas}
        />
      </div>

      {errorCarga && <p className="error-text">{errorCarga}</p>}

      <div className="stat-grid">
        <div className="stat-card">
          <div className="label">Ventas en el listado</div>
          <div className="value">{ventasFiltradas.length}</div>
        </div>
        <div className="stat-card">
          <div className="label">Total del listado</div>
          <div className="value">${totalListado.toLocaleString("es-CO")}</div>
        </div>
        <div className="stat-card">
          <div className="label">Total Real</div>
          <div className="value positive">${totalReal.toLocaleString("es-CO")}</div>
        </div>
        <div className="stat-card">
          <div className="label">Total Cartera</div>
          <div className="value warning">${totalCartera.toLocaleString("es-CO")}</div>
        </div>
      </div>

      <Pagination
        items={ventasFiltradas}
        itemsPerPageOptions={[10, 25, 50]}
        renderTable={(pageItems) =>
          cargando ? (
            <div className="card">
              <p className="empty-state">Cargando...</p>
            </div>
          ) : pageItems.length === 0 && ventasFiltradas.length === 0 ? (
            <div className="card">
              <p className="empty-state">No hay ventas que coincidan con estos filtros</p>
            </div>
          ) : (
            <div className="card">
              <table>
                <thead>
                  <tr>
                    <th>No.</th>
                    <th>Fecha</th>
                    <th>Canal</th>
                    <th>Sucursal</th>
                    <th>Productos</th>
                    <th>Pago</th>
                    <th>Total</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {pageItems.map((v) => (
                    <tr key={v.id} className="list-item" style={{ cursor: "pointer" }} onClick={() => setSeleccionada(v)}>
                      <td>#{v.consecutivo}</td>
                      <td>{new Date(v.fecha).toLocaleString("es-CO")}</td>
                      <td>
                        <span className={`badge ${badgeCanal[v.canal] ?? "neutral"}`}>{ETIQUETAS_CANAL[v.canal] ?? v.canal}</span>
                        {v.ventaLibre && (
                          <span className="badge warning" style={{ marginLeft: 4 }}>
                            Libre
                          </span>
                        )}
                      </td>
                      <td>{sucursales.find((s) => s.id === v.sucursalId)?.nombre ?? "-"}</td>
                      <td style={{ maxWidth: 280 }}>{resumenItems(v.items)}</td>
                      <td>
                        <span className={`badge ${badgePago[v.metodoPago] ?? "neutral"}`}>{v.metodoPago}</span>
                      </td>
                      <td>${Number(v.total).toLocaleString("es-CO")}</td>
                      <td>
                        <button className="secondary" type="button" onClick={(e) => { e.stopPropagation(); setSeleccionada(v); }}>
                          Ver detalle
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
      />

      {seleccionada && (
        <DetalleVenta
          venta={seleccionada}
          sucursalNombre={sucursales.find((s) => s.id === seleccionada.sucursalId)?.nombre ?? "-"}
          onClose={() => setSeleccionada(null)}
          onEliminada={() => {
            setSeleccionada(null);
            cargar();
          }}
          onDevuelta={() => {
            setSeleccionada(null);
            cargar();
          }}
          onReimprimir={(v, nombre) => reimprimir(v, nombre)}
          onImprimirEtiquetas={imprimirEtiquetas}
          onCambiarCanal={cambiarCanal}
        />
      )}
    </div>
  );
}

function DetalleVenta({
  venta,
  sucursalNombre,
  onClose,
  onEliminada,
  onDevuelta,
  onReimprimir,
  onImprimirEtiquetas,
  onCambiarCanal,
}: {
  venta: Venta;
  sucursalNombre: string;
  onClose: () => void;
  onEliminada: () => void;
  onDevuelta: () => void;
  onReimprimir: (v: Venta, nombre: string) => Promise<void>;
  onImprimirEtiquetas: (v: Venta) => Promise<void>;
  onCambiarCanal: (ventaId: string, canal: string) => Promise<void>;
}) {
  const puedeDevolver = usePermiso("devoluciones.realizar");
  const [confirmando, setConfirmando] = useState(false);
  const [eliminando, setEliminando] = useState(false);
  const [modoDevolucion, setModoDevolucion] = useState(false);
  const [devolver, setDevolver] = useState<Record<string, number>>({});
  const [motivo, setMotivo] = useState("");
  const [procesandoDev, setProcesandoDev] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canalEditando, setCanalEditando] = useState(venta.canal);

  async function eliminar() {
    setEliminando(true);
    setError(null);
    try {
      await api.delete(`/ventas/${venta.id}`);
      onEliminada();
    } catch (err: any) {
      setError(mensajeError(err, "No se pudo eliminar la venta"));
      setEliminando(false);
    }
  }

  // Se indexa por productoId porque es lo que identifica al item en el backend.
  const itemsADevolver = Object.entries(devolver).filter(([, c]) => c > 0);
  const totalDevolucion = itemsADevolver.reduce((acc, [productoId, cant]) => {
    const item = venta.items.find((i) => i.productoId === productoId);
    return acc + (item ? cant * Number(item.precioUnitario) : 0);
  }, 0);

  async function registrarDevolucion() {
    if (itemsADevolver.length === 0) return;
    setProcesandoDev(true);
    setError(null);
    try {
      await api.post(`/ventas/${venta.id}/devoluciones`, {
        items: itemsADevolver.map(([productoId, cantidad]) => ({ productoId, cantidad })),
        motivo: motivo || undefined,
      });
      onDevuelta();
    } catch (err: any) {
      setError(mensajeError(err, "No se pudo registrar la devolucion"));
      setProcesandoDev(false);
    }
  }

  const hayDevoluciones = venta.items.some((i) => i.cantidadDevuelta > 0);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="card" style={{ width: 480 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", marginBottom: 4 }}>
          <h3 style={{ margin: 0 }}>Venta #{venta.consecutivo}</h3>
          <button className="secondary" type="button" onClick={onClose}>
            Cerrar
          </button>
        </div>
        <p style={{ fontSize: 13, color: "var(--text-muted)", margin: "0 0 12px" }}>
          {new Date(venta.fecha).toLocaleString("es-CO")} · {sucursalNombre}
          {venta.usuario && <> · Cajero: {venta.usuario.nombre}</>}
        </p>

        {/* Canal selector */}
        <div style={{ marginBottom: 12, display: "flex", gap: 8, alignItems: "center" }}>
          <label style={{ fontSize: 12, minWidth: 60 }}>Canal:</label>
          <select
            value={canalEditando}
            onChange={(e) => setCanalEditando(e.target.value)}
            style={{ flex: 1, padding: "4px 6px", fontSize: 13 }}
          >
            <option value="POS">Punto de venta</option>
            <option value="SHOPIFY">Shopify</option>
            <option value="WHATSAPP">WhatsApp</option>
            <option value="OTRO">Otro</option>
          </select>
          {canalEditando !== venta.canal && (
            <button
              type="button"
              onClick={() => onCambiarCanal(venta.id, canalEditando)}
              style={{ padding: "4px 12px", fontSize: 12 }}
            >
              Guardar
            </button>
          )}
        </div>

        <table>
          <thead>
            <tr>
              <th>Producto</th>
              <th>Cant.</th>
              <th>Subtotal</th>
              {modoDevolucion && <th>Devolver</th>}
            </tr>
          </thead>
          <tbody>
            {venta.items.map((i) => {
              const disponibles = i.cantidad - i.cantidadDevuelta;
              return (
                <tr key={i.id}>
                  <td>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      {i.producto?.imagenUrl ? (
                        <img src={i.producto.imagenUrl} alt="" style={{ width: 28, height: 28, borderRadius: 6, objectFit: "cover" }} />
                      ) : (
                        <div style={{ width: 28, height: 28, borderRadius: 6, background: "#f3f4f6" }} />
                      )}
                      <div>
                        <div>{nombreItem(i)}</div>
                        <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                          {i.producto ? i.producto.sku : "Venta libre"}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td>
                    {i.cantidad}
                    {i.cantidadDevuelta > 0 && (
                      <div style={{ fontSize: 11, color: "var(--danger)" }}>{i.cantidadDevuelta} devuelto(s)</div>
                    )}
                  </td>
                  <td>${(i.cantidad * Number(i.precioUnitario)).toLocaleString("es-CO")}</td>
                  {modoDevolucion && (
                    <td>
                      {disponibles > 0 ? (
                        <input
                          type="number"
                          min={0}
                          max={disponibles}
                          value={devolver[i.productoId] ?? 0}
                          onChange={(e) =>
                            setDevolver((prev) => ({
                              ...prev,
                              [i.productoId]: Math.max(0, Math.min(disponibles, Number(e.target.value) || 0)),
                            }))
                          }
                          style={{ width: 60 }}
                        />
                      ) : (
                        <span style={{ fontSize: 11, color: "var(--text-muted)" }}>Todo devuelto</span>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>

        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 14, paddingTop: 10, borderTop: "1px solid var(--border)" }}>
          <div>
            <span className={`badge ${badgePago[venta.metodoPago] ?? "neutral"}`}>{venta.metodoPago}</span>
            {venta.cliente && <span style={{ marginLeft: 8, fontSize: 13 }}>Cliente: {venta.cliente.nombre}</span>}
            {hayDevoluciones && <span className="badge danger" style={{ marginLeft: 8 }}>Con devoluciones</span>}
          </div>
          <div style={{ fontSize: 20, fontWeight: 700 }}>${Number(venta.total).toLocaleString("es-CO")}</div>
        </div>

        <FacturaElectronicaVenta ventaId={venta.id} refrescar={venta.total} />
        <EnviarVentaPorChat ventaId={venta.id} />

        {error && <p className="error-text" style={{ marginTop: 10 }}>{error}</p>}

        {modoDevolucion && (
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
            <input
              placeholder="Motivo de la devolucion (opcional)"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              style={{ width: "100%", marginBottom: 8 }}
            />
            {totalDevolucion > 0 && (
              <p style={{ fontSize: 13, marginBottom: 8 }}>
                Se devolveran <strong>${totalDevolucion.toLocaleString("es-CO")}</strong> y el inventario volvera al stock.
              </p>
            )}
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" disabled={itemsADevolver.length === 0 || procesandoDev} onClick={registrarDevolucion}>
                {procesandoDev ? "Registrando..." : "Confirmar devolucion"}
              </button>
              <button className="secondary" type="button" onClick={() => { setModoDevolucion(false); setDevolver({}); }}>
                Cancelar
              </button>
            </div>
          </div>
        )}

        {!modoDevolucion && (
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
            {!confirmando ? (
              <div className="toolbar">
                <button type="button" onClick={() => onReimprimir(venta, sucursalNombre)} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  {Iconos.print} Reimprimir recibo
                </button>
                <button type="button" onClick={() => onImprimirEtiquetas(venta)} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  {Iconos.tag} Imprimir etiquetas
                </button>
                {puedeDevolver && (
                  <button className="secondary" type="button" onClick={() => setModoDevolucion(true)}>
                    Devolucion parcial
                  </button>
                )}
                <button className="danger" type="button" onClick={() => setConfirmando(true)}>
                  Eliminar venta
                </button>
              </div>
            ) : (
              <div>
                <p style={{ fontSize: 13, marginBottom: 8 }}>
                  ¿Seguro? Esto anula la venta completa y restaura todo el inventario. Para devolver solo algunos productos, usa
                  "Devolucion parcial".
                </p>
                <div style={{ display: "flex", gap: 8 }}>
                  <button className="danger" type="button" disabled={eliminando} onClick={eliminar}>
                    {eliminando ? "Eliminando..." : "Si, eliminar"}
                  </button>
                  <button className="secondary" type="button" onClick={() => setConfirmando(false)}>
                    Cancelar
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

interface ComprobanteVenta {
  id: string;
  tipo: "FACTURA" | "NOTA_CREDITO";
  estado: "PENDIENTE" | "ENVIANDO" | "VALIDANDO" | "EMITIDA" | "ERROR";
  numero: string | null;
  urlPdf: string | null;
  ultimoError: string | null;
}

// Factura electrónica de la venta: estado, PDF y botón para emitirla si no se pidió al cobrar.
function FacturaElectronicaVenta({ ventaId, refrescar }: { ventaId: string; refrescar: unknown }) {
  const [comprobantes, setComprobantes] = useState<ComprobanteVenta[] | null>(null);
  const [estado, setEstado] = useState<{ conectada: boolean; disponibles: number; puedeEmitir: boolean } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(() => {
    api
      .get<ComprobanteVenta[]>(`/facturacion/ventas/${ventaId}`)
      .then(({ data }) => setComprobantes(data))
      .catch(() => setComprobantes([]));
  }, [ventaId]);

  useEffect(() => {
    cargar();
    api
      .get("/facturacion/estado")
      .then(({ data }) => setEstado(data))
      .catch(() => setEstado(null));
  }, [cargar, refrescar]);

  // Mientras se envía a la DIAN, se revisa cada 5 segundos.
  useEffect(() => {
    if (!comprobantes?.some((c) => c.estado === "PENDIENTE" || c.estado === "ENVIANDO" || c.estado === "VALIDANDO")) return;
    const t = setInterval(cargar, 5000);
    return () => clearInterval(t);
  }, [comprobantes, cargar]);

  async function emitir() {
    setEnviando(true);
    setError(null);
    try {
      await api.post(`/facturacion/ventas/${ventaId}/emitir`);
      cargar();
    } catch (err) {
      setError(mensajeError(err, "No se pudo emitir la factura electrónica"));
    } finally {
      setEnviando(false);
    }
  }

  if (!comprobantes || (!estado?.conectada && comprobantes.length === 0)) return null;
  const factura = [...comprobantes].reverse().find((c) => c.tipo === "FACTURA");
  const notas = comprobantes.filter((c) => c.tipo === "NOTA_CREDITO");
  const textoEstado = (c: ComprobanteVenta) =>
    c.estado === "EMITIDA"
      ? "emitida"
      : c.estado === "ERROR"
        ? "con error"
        : c.estado === "VALIDANDO"
          ? "la DIAN la está validando..."
          : "enviándose a la DIAN...";

  return (
    <div className="fe-venta">
      <strong>Factura electrónica:</strong>{" "}
      {factura ? (
        <>
          <span className={`badge ${factura.estado === "EMITIDA" ? "success" : factura.estado === "ERROR" ? "danger" : "warning"}`}>
            {factura.numero ? `${factura.numero} · ` : ""}
            {textoEstado(factura)}
          </span>
          {factura.urlPdf && (
            <a className="fe-enlace" href={factura.urlPdf} target="_blank" rel="noreferrer">
              Ver PDF
            </a>
          )}
          {factura.estado === "ERROR" && (
            <>
              <span className="fe-error-linea">{factura.ultimoError}</span>
              <button type="button" className="secondary" disabled={enviando || !estado?.puedeEmitir} onClick={emitir}>
                {enviando ? "Enviando..." : "Reintentar"}
              </button>
            </>
          )}
        </>
      ) : estado?.puedeEmitir ? (
        <button type="button" className="secondary" disabled={enviando} onClick={emitir}>
          {enviando ? "Enviando..." : `Emitir factura electrónica (quedan ${estado.disponibles})`}
        </button>
      ) : (
        <span className="fe-nota">sin emitir · no quedan facturas en el paquete</span>
      )}
      {notas.map((n) => (
        <div key={n.id} className="fe-venta-nota">
          Nota crédito {n.numero ?? ""}: {textoEstado(n)}
          {n.urlPdf && (
            <a className="fe-enlace" href={n.urlPdf} target="_blank" rel="noreferrer">
              Ver PDF
            </a>
          )}
        </div>
      ))}
      {error && <p className="error-text" style={{ margin: "6px 0 0" }}>{error}</p>}
    </div>
  );
}

// Enviar el resumen o la factura electrónica al cliente por su chat (Messenger, Instagram, WhatsApp).
function EnviarVentaPorChat({ ventaId }: { ventaId: string }) {
  const puedeAtender = usePermiso("mensajes.atender");
  const [conv, setConv] = useState<{ id: string; tipoCanal: string; contacto: string | null; ventanaAbierta: boolean } | null>(null);
  const [enviando, setEnviando] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!puedeAtender) return;
    api
      .get(`/mensajeria/ventas/${ventaId}/conversacion`)
      .then(({ data }) => setConv(data.conversacion))
      .catch(() => setConv(null));
  }, [ventaId, puedeAtender]);

  if (!conv) return null;
  const canal = conv.tipoCanal === "WHATSAPP" ? "WhatsApp" : conv.tipoCanal === "INSTAGRAM" ? "Instagram" : "Messenger";

  async function enviar(tipo: "resumen" | "factura") {
    if (!conv) return;
    setEnviando(tipo);
    setError(null);
    setAviso(null);
    try {
      const { data } = await api.post(`/mensajeria/conversaciones/${conv.id}/compras/${ventaId}/${tipo}`);
      setAviso(
        tipo === "resumen"
          ? `Resumen enviado por ${canal}.`
          : data.estado === "ENVIADA"
            ? `Factura enviada por ${canal}.`
            : `La factura se enviará sola por ${canal} apenas la DIAN la apruebe.`
      );
    } catch (err) {
      setError(mensajeError(err, "No se pudo enviar"));
    } finally {
      setEnviando(null);
    }
  }

  return (
    <div className="fe-venta">
      <strong>Enviar por {canal}{conv.contacto ? ` a ${conv.contacto}` : ""}:</strong>
      {conv.ventanaAbierta ? (
        <>
          <button type="button" className="secondary" disabled={!!enviando} onClick={() => void enviar("resumen")}>
            {enviando === "resumen" ? "Enviando..." : "Resumen de la compra"}
          </button>
          <button type="button" className="secondary" disabled={!!enviando} onClick={() => void enviar("factura")}>
            {enviando === "factura" ? "Enviando..." : "Factura electrónica"}
          </button>
        </>
      ) : (
        <span className="fe-nota">el cliente no ha escrito en las últimas 24 horas (Meta no deja escribirle hasta que vuelva a escribir)</span>
      )}
      {aviso && <span className="fe-venta-nota" style={{ color: "var(--success)" }}>{aviso}</span>}
      {error && <span className="fe-error-linea">{error}</span>}
    </div>
  );
}
