import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { mensajeError } from "../lib/errores";
import { electronAPI } from "../lib/electron-api";
import { avisar } from "../lib/dialogo";
import { Esqueleto } from "../components/Estados";

interface Pedido {
  id: string;
  ordenId: string;
  numeroOrden: string;
  clienteNombre: string | null;
  total: number;
  productos: { nombre: string; cantidad: number }[];
  fechaPedido: string;
  atendido: boolean;
  fechaAtendido: string | null;
}

interface AlertaCuota {
  creditoId: string;
  numeroCredito: number;
  clienteNombre: string;
  numeroCuota: number;
  valorPendiente: number;
  fechaVencimiento: string;
  diasRetraso: number;
  tipo: "VENCIDA" | "HOY" | "PROXIMA";
}

interface AlertaCreditoPOS {
  ventaId: string;
  consecutivo: number;
  clienteNombre: string;
  numeroCuota: number;
  valorPendiente: number;
  fechaVencimiento: string;
  diasRetraso: number;
  tipo: "VENCIDA" | "HOY" | "PROXIMA";
}

const badgeAlerta: Record<AlertaCuota["tipo"], string> = {
  VENCIDA: "danger",
  HOY: "warning",
  PROXIMA: "neutral",
};
const etiquetaAlerta: Record<AlertaCuota["tipo"], string> = {
  VENCIDA: "En mora",
  HOY: "Vence hoy",
  PROXIMA: "Proxima a vencer",
};

export default function Notificaciones() {
  const [pedidos, setPedidos] = useState<Pedido[]>([]);
  const [alertas, setAlertas] = useState<AlertaCuota[]>([]);
  const [alertasPOS, setAlertasPOS] = useState<AlertaCreditoPOS[]>([]);
  const [filtro, setFiltro] = useState<"todos" | "pendientes" | "atendidos">("pendientes");
  const [shopDomain, setShopDomain] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    setCargando(true);
    setError(null);
    try {
      const { data } = await api.get<Pedido[]>("/pedidos-shopify", {
        params: filtro === "todos" ? undefined : { atendido: filtro === "atendidos" },
      });
      setPedidos(data);
    } catch (err: any) {
      setError(
        err?.response?.status === 404
          ? "Esta funcion no existe todavia en el servidor. Actualiza el servidor a la ultima version."
          : mensajeError(err, "No se pudo cargar el centro de notificaciones")
      );
    } finally {
      setCargando(false);
    }
  }, [filtro]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  useEffect(() => {
    api
      .get("/shopify/config")
      .then(({ data }) => setShopDomain(data.conectado ? data.shopDomain : null))
      .catch(() => setShopDomain(null));
  }, []);

  useEffect(() => {
    api.get<AlertaCuota[]>("/creditos-manuales/alertas")
      .then(({ data }) => setAlertas(data))
      .catch(() => setAlertas([]));
    api.get<AlertaCreditoPOS[]>("/creditos/alertas")
      .then(({ data }) => setAlertasPOS(data))
      .catch(() => setAlertasPOS([]));
  }, []);

  async function atender(id: string) {
    await api.patch(`/pedidos-shopify/${id}/atender`);
    cargar();
  }

  function verPedido(ordenId: string) {
    if (!shopDomain) {
      avisar("Shopify no está conectado. Configura tu conexión a Shopify en el módulo de Shopify.");
      return;
    }
    electronAPI.abrirEnlaceExterno(`https://${shopDomain}/admin/orders/${ordenId}`);
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Centro de notificaciones</h2>
          <p>Alertas de cobro de creditos y pedidos recibidos desde Shopify</p>
        </div>
      </div>

      {alertasPOS.length > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h4 style={{ marginTop: 0 }}>
            Cobros de ventas a crédito{" "}
            <span className="badge danger" style={{ marginLeft: 6 }}>{alertasPOS.length}</span>
          </h4>
          {alertasPOS.some((a) => a.tipo === "HOY") && (
            <p style={{ fontSize: 13, color: "var(--warning)", fontWeight: 600, margin: "0 0 8px" }}>
              ¡Hay cobros programados para hoy!
            </p>
          )}
          {alertasPOS.some((a) => a.tipo === "PROXIMA") && (
            <p style={{ fontSize: 13, color: "var(--text-muted)", margin: "0 0 8px" }}>
              Recuerda: mañana hay cobros pendientes.
            </p>
          )}
          <table>
            <thead>
              <tr>
                <th>Cliente</th>
                <th>Factura</th>
                <th>Cuota</th>
                <th>Valor</th>
                <th>Fecha cobro</th>
                <th>Atraso</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              {alertasPOS.map((a) => (
                <tr key={`${a.ventaId}-${a.numeroCuota}`}>
                  <td>{a.clienteNombre}</td>
                  <td>#{a.consecutivo}</td>
                  <td>Cuota {a.numeroCuota}</td>
                  <td>${Math.round(a.valorPendiente).toLocaleString("es-CO")}</td>
                  <td>{new Date(a.fechaVencimiento).toLocaleDateString("es-CO")}</td>
                  <td>{a.diasRetraso > 0 ? `${a.diasRetraso} dias` : "-"}</td>
                  <td>
                    <span className={`badge ${badgeAlerta[a.tipo]}`}>{etiquetaAlerta[a.tipo]}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {alertas.length > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h4 style={{ marginTop: 0 }}>
            Alertas créditos manuales <span className="badge danger" style={{ marginLeft: 6 }}>{alertas.length}</span>
          </h4>
          <table>
            <thead>
              <tr>
                <th>Cliente</th>
                <th>Credito</th>
                <th>Cuota</th>
                <th>Valor pendiente</th>
                <th>Vence</th>
                <th>Atraso</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              {alertas.map((a) => (
                <tr key={`${a.creditoId}-${a.numeroCuota}`}>
                  <td>{a.clienteNombre}</td>
                  <td>#{a.numeroCredito}</td>
                  <td>Cuota {a.numeroCuota}</td>
                  <td>${Math.round(a.valorPendiente).toLocaleString("es-CO")}</td>
                  <td>{new Date(a.fechaVencimiento).toLocaleDateString("es-CO")}</td>
                  <td>{a.diasRetraso > 0 ? `${a.diasRetraso} dias` : "-"}</td>
                  <td>
                    <span className={`badge ${badgeAlerta[a.tipo]}`}>{etiquetaAlerta[a.tipo]}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ display: "flex", gap: 8 }}>
          {(["pendientes", "atendidos", "todos"] as const).map((f) => (
            <button key={f} type="button" className={filtro === f ? "" : "secondary"} onClick={() => setFiltro(f)}>
              {f === "pendientes" ? "Pendientes" : f === "atendidos" ? "Atendidos" : "Todos"}
            </button>
          ))}
        </div>
      </div>

      <div className="card">
        {cargando ? (
          <Esqueleto />
        ) : error ? (
          <p className="error-text">{error}</p>
        ) : pedidos.length === 0 ? (
          <p className="empty-state">No hay pedidos en este filtro</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Pedido</th>
                <th>Cliente</th>
                <th>Productos</th>
                <th>Total</th>
                <th>Hora</th>
                <th>Estado</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {pedidos.map((p) => (
                <tr key={p.id}>
                  <td>{p.numeroOrden}</td>
                  <td>{p.clienteNombre ?? "-"}</td>
                  <td style={{ maxWidth: 260, fontSize: 12.5 }}>
                    {p.productos.map((i) => `${i.cantidad}x ${i.nombre}`).join(", ")}
                  </td>
                  <td>${p.total.toLocaleString("es-CO")}</td>
                  <td>{new Date(p.fechaPedido).toLocaleString("es-CO")}</td>
                  <td>
                    <span className={`badge ${p.atendido ? "success" : "warning"}`}>
                      {p.atendido ? "Atendido" : "Pendiente"}
                    </span>
                  </td>
                  <td>
                    <div className="toolbar">
                      <button
                        className="secondary"
                        type="button"
                        onClick={() => verPedido(p.ordenId)}
                        style={{ opacity: shopDomain ? 1 : 0.6 }}
                        title={shopDomain ? "Ver en Shopify" : "Shopify no conectado"}
                      >
                        Ver pedido
                      </button>
                      {!p.atendido && (
                        <button type="button" onClick={() => atender(p.id)}>
                          Preparar pedido
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
