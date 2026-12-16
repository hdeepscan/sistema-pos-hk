import { useEffect, useMemo, useRef, useState } from "react";
import { Area, Bar, CartesianGrid, ComposedChart, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertTriangle, Crown, Download, Repeat, Search, UserPlus, Users } from "lucide-react";
import { api } from "../lib/api";
import { mensajeError } from "../lib/errores";

// Panel de clientes: quién compra más, quién vuelve, quién se está perdiendo, y exportación de las
// ventas con los datos del cliente para subirlas a Meta como conversiones offline.

interface FilaCliente {
  id: string;
  nombre: string;
  telefono: string | null;
  email: string | null;
  ciudad: string | null;
  total: number;
  compras: number;
  ticket: number;
  ultimaCompra: string;
  primeraCompra: string;
  comprasHistoricas: number;
  totalHistorico: number;
  tipo: "NUEVO" | "NUEVO_REPITIO" | "RECURRENTE";
}

interface DatosClientes {
  resumen: {
    clientesActivos: number;
    nuevos: number;
    recurrentes: number;
    tasaRecurrencia: number;
    ticketPromedio: number;
    valorPorCliente: number;
    ventasConCliente: number;
    ventasTotales: number;
    porcentajeIdentificado: number;
    participacionTop10: number;
    conCelular: number;
  };
  top10: FilaCliente[];
  frecuentes: FilaCliente[];
  enRiesgo: { id: string; nombre: string; telefono: string | null; totalHistorico: number; comprasHistoricas: number; ultimaCompra: string; diasSinComprar: number }[];
  tendencia: { mes: string; clientes: number; nuevos: number; recurrentes: number }[];
  todos: FilaCliente[];
}

const pesos = (v: number) => new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }).format(v);
const fecha = (f: string) => new Date(f).toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Bogota" });
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const nombreMes = (m: string) => `${MESES[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;

function enlaceWhatsApp(tel: string | null, texto?: string) {
  let d = String(tel ?? "").replace(/\D/g, "");
  if (d.length === 10 && d.startsWith("3")) d = `57${d}`;
  if (d.length < 10) return null;
  return `https://wa.me/${d}${texto ? `?text=${encodeURIComponent(texto)}` : ""}`;
}

const ETIQUETA_TIPO: Record<FilaCliente["tipo"], [string, string, string]> = {
  NUEVO: ["Nuevo", "#dbeafe", "#1d4ed8"],
  NUEVO_REPITIO: ["Nuevo · repitió", "#e0e7ff", "#4338ca"],
  RECURRENTE: ["Recurrente", "#dcfce7", "#15803d"],
};

const tarjeta: React.CSSProperties = { background: "#fff", borderRadius: 14, border: "1px solid #E2E8F0", padding: 20, boxShadow: "0 4px 12px rgba(15,23,42,0.05)" };
const titulo: React.CSSProperties = { margin: "0 0 4px", fontSize: 16, fontWeight: 700, color: "#0f172a", display: "flex", alignItems: "center", gap: 8 };
const nota: React.CSSProperties = { margin: "0 0 14px", fontSize: 12.5, color: "#64748b" };

function Kpi({ etiqueta, valor, detalle, color }: { etiqueta: string; valor: string; detalle?: string; color: string }) {
  return (
    <div style={{ ...tarjeta, padding: 16, borderTop: `4px solid ${color}` }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: "#64748b", textTransform: "uppercase" }}>{etiqueta}</div>
      <div style={{ fontSize: 26, fontWeight: 800, color: "#0f172a", margin: "6px 0 2px" }}>{valor}</div>
      {detalle && <div style={{ fontSize: 12, color: "#94a3b8" }}>{detalle}</div>}
    </div>
  );
}

function Chip({ tipo }: { tipo: FilaCliente["tipo"] }) {
  const [txt, bg, color] = ETIQUETA_TIPO[tipo];
  return <span style={{ background: bg, color, padding: "2px 10px", borderRadius: 999, fontWeight: 600, fontSize: 11.5, whiteSpace: "nowrap" }}>{txt}</span>;
}

export default function ReporteClientes({ desde, hasta, sucursalId, canal }: { desde: string; hasta: string; sucursalId: string; canal: string }) {
  const [datos, setDatos] = useState<DatosClientes | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [buscar, setBuscar] = useState("");
  const [exportando, setExportando] = useState(false);
  const [avisoExport, setAvisoExport] = useState<string | null>(null);
  const ultima = useRef(0);
  const filtros = { desde, hasta, ...(sucursalId ? { sucursalId } : {}), ...(canal ? { canal } : {}) };

  useEffect(() => {
    if (!desde || !hasta || desde > hasta) return;
    const id = ++ultima.current;
    setCargando(true);
    api
      .get<DatosClientes>("/reportes/clientes", { params: filtros })
      .then(({ data }) => id === ultima.current && (setDatos(data), setError(null)))
      .catch((e) => id === ultima.current && setError(mensajeError(e, "No se pudo cargar el reporte de clientes")))
      .finally(() => id === ultima.current && setCargando(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desde, hasta, sucursalId, canal]);

  const lista = useMemo(() => {
    const t = buscar.trim().toLowerCase();
    const todos = datos?.todos ?? [];
    return t ? todos.filter((c) => c.nombre.toLowerCase().includes(t) || (c.telefono ?? "").includes(t)) : todos;
  }, [datos, buscar]);

  async function exportarMeta() {
    setExportando(true);
    setAvisoExport(null);
    try {
      const { data } = await api.get("/reportes/conversiones-offline", { params: filtros, responseType: "blob" });
      const texto = await (data as Blob).text();
      const filas = texto.trim().split(/\r?\n/).slice(1);
      const conCelular = filas.filter((l) => /,Purchase,\d+,[^,]*,\d+,COP,\d{8,}/.test(l)).length;
      const url = URL.createObjectURL(data as Blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `conversiones-offline-${desde}_a_${hasta}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      setAvisoExport(
        filas.length === 0
          ? "No hay ventas con cliente en estas fechas. Asigna el cliente al vender para que se puedan exportar."
          : `Listo: ${filas.length} ventas exportadas, ${conCelular} con celular. Meta solo puede cruzar las que tienen celular o correo.`
      );
    } catch (e) {
      setAvisoExport(mensajeError(e, "No se pudo exportar"));
    } finally {
      setExportando(false);
    }
  }

  if (!datos) {
    return <div style={{ ...tarjeta, color: error ? "#b91c1c" : "#64748b" }}>{error ?? "Cargando clientes…"}</div>;
  }
  const r = datos.resumen;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20, opacity: cargando ? 0.6 : 1, transition: "opacity .2s" }}>
      {/* Exportar para Meta */}
      <div style={{ ...tarjeta, background: "linear-gradient(135deg, #eff6ff 0%, #f5f3ff 100%)", border: "1px solid #c7d2fe" }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ flex: "1 1 320px" }}>
            <h3 style={titulo}>📈 Conversiones offline para Meta</h3>
            <p style={{ ...nota, margin: 0 }}>
              Descarga las ventas de estas fechas con el nombre, celular y correo del cliente, en el formato que pide Meta (Purchase, valor en COP, celular con +57). Súbelo al conjunto de datos de tu píxel o pásaselo a Claude para que lo envíe.
            </p>
          </div>
          <button onClick={exportarMeta} disabled={exportando} style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Download size={16} /> {exportando ? "Preparando…" : "Exportar para Meta (CSV)"}
          </button>
        </div>
        {avisoExport && <div style={{ marginTop: 12, fontSize: 13, fontWeight: 600, color: "#1e40af" }}>{avisoExport}</div>}
        {r.porcentajeIdentificado < 60 && r.ventasTotales > 0 && (
          <div style={{ marginTop: 10, fontSize: 12.5, color: "#92400e", background: "#fef3c7", borderRadius: 8, padding: "8px 12px" }}>
            Solo el {r.porcentajeIdentificado}% de las ventas tiene cliente asignado. Para medir mejor tus anuncios, pide el celular al vender y elige el cliente en el punto de venta.
          </div>
        )}
      </div>

      {/* KPIs */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 14 }}>
        <Kpi etiqueta="Clientes que compraron" valor={String(r.clientesActivos)} detalle={`${r.ventasConCliente} de ${r.ventasTotales} ventas con cliente (${r.porcentajeIdentificado}%)`} color="#3B82F6" />
        <Kpi etiqueta="Nuevos" valor={String(r.nuevos)} detalle="Primera compra en estas fechas" color="#8B5CF6" />
        <Kpi etiqueta="Recurrentes" valor={`${r.recurrentes}`} detalle={`${r.tasaRecurrencia}% volvió a comprar`} color="#22C55E" />
        <Kpi etiqueta="Valor por cliente" valor={pesos(r.valorPorCliente)} detalle={`Ticket promedio ${pesos(r.ticketPromedio)}`} color="#F59E0B" />
        <Kpi etiqueta="Peso del top 10" valor={`${r.participacionTop10}%`} detalle="de lo vendido a clientes identificados" color="#EC4899" />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 460px), 1fr))", gap: 20 }}>
        {/* Top 10 */}
        <div style={tarjeta}>
          <h3 style={titulo}><Crown size={18} color="#F59E0B" /> Top 10 clientes que más compran</h3>
          <p style={nota}>Ordenados por lo que compraron en las fechas elegidas (ya descontadas las devoluciones).</p>
          {datos.top10.length === 0 ? (
            <p style={nota}>Aún no hay ventas con cliente asignado en estas fechas.</p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {datos.top10.map((c, i) => {
                const max = datos.top10[0].total || 1;
                return (
                  <div key={c.id} style={{ display: "grid", gridTemplateColumns: "28px 1fr auto", gap: 10, alignItems: "center" }}>
                    <div style={{ width: 28, height: 28, borderRadius: 8, display: "grid", placeItems: "center", fontWeight: 800, fontSize: 13, background: i < 3 ? ["#fde68a", "#e2e8f0", "#fed7aa"][i] : "#f1f5f9", color: "#0f172a" }}>{i + 1}</div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                        <strong style={{ fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.nombre}</strong>
                        <Chip tipo={c.tipo} />
                      </div>
                      <div style={{ height: 6, background: "#f1f5f9", borderRadius: 999, margin: "5px 0 3px" }}>
                        <div style={{ height: 6, width: `${Math.max(4, (c.total / max) * 100)}%`, borderRadius: 999, background: "linear-gradient(90deg,#3B82F6,#06B6D4)" }} />
                      </div>
                      <div style={{ fontSize: 12, color: "#64748b" }}>
                        {c.compras} {c.compras === 1 ? "compra" : "compras"} · ticket {pesos(c.ticket)} · última {fecha(c.ultimaCompra)}
                      </div>
                    </div>
                    <div style={{ fontWeight: 800, fontSize: 14, textAlign: "right" }}>{pesos(c.total)}</div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Tendencia */}
        <div style={tarjeta}>
          <h3 style={titulo}><Users size={18} color="#3B82F6" /> Clientes por mes</h3>
          <p style={nota}>Cuántos clientes distintos te compraron cada mes, y cuántos eran nuevos o ya te habían comprado.</p>
          {datos.tendencia.length === 0 ? (
            <p style={nota}>Sin datos todavía.</p>
          ) : (
            <ResponsiveContainer width="100%" height={280}>
              <ComposedChart data={datos.tendencia.map((t) => ({ ...t, mes: nombreMes(t.mes) }))}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="mes" tick={{ fontSize: 12 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="recurrentes" name="Volvieron" stackId="a" fill="#22C55E" radius={[0, 0, 0, 0]} />
                <Bar dataKey="nuevos" name="Nuevos" stackId="a" fill="#8B5CF6" radius={[6, 6, 0, 0]} />
                <Area type="monotone" dataKey="clientes" name="Total" stroke="#3B82F6" fill="#3B82F622" />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Más frecuentes */}
        <div style={tarjeta}>
          <h3 style={titulo}><Repeat size={18} color="#22C55E" /> Los que más vuelven</h3>
          <p style={nota}>Clientes con más compras en estas fechas.</p>
          <table className="ap-tabla" style={{ width: "100%" }}>
            <thead><tr><th>Cliente</th><th style={{ textAlign: "right" }}>Compras</th><th style={{ textAlign: "right" }}>Total</th></tr></thead>
            <tbody>
              {datos.frecuentes.map((c) => (
                <tr key={c.id}><td><strong>{c.nombre}</strong></td><td style={{ textAlign: "right" }}>{c.compras}</td><td style={{ textAlign: "right" }}>{pesos(c.total)}</td></tr>
              ))}
              {datos.frecuentes.length === 0 && <tr><td colSpan={3} style={{ color: "#64748b" }}>Sin datos todavía.</td></tr>}
            </tbody>
          </table>
        </div>

        {/* En riesgo */}
        <div style={tarjeta}>
          <h3 style={titulo}><AlertTriangle size={18} color="#EF4444" /> Clientes que se están perdiendo</h3>
          <p style={nota}>Te compraron 2 o más veces pero llevan más de 45 días sin volver. Escríbeles con una promoción.</p>
          <table className="ap-tabla" style={{ width: "100%" }}>
            <thead><tr><th>Cliente</th><th style={{ textAlign: "right" }}>Sin comprar</th><th style={{ textAlign: "right" }}>Compró en total</th><th /></tr></thead>
            <tbody>
              {datos.enRiesgo.map((c) => {
                const wa = enlaceWhatsApp(c.telefono, `¡Hola ${c.nombre.split(" ")[0]}! Te extrañamos. Tenemos novedades para ti 😊`);
                return (
                  <tr key={c.id}>
                    <td><strong>{c.nombre}</strong><div style={{ fontSize: 12, color: "#64748b" }}>{c.comprasHistoricas} compras · última {fecha(c.ultimaCompra)}</div></td>
                    <td style={{ textAlign: "right" }}>{c.diasSinComprar} días</td>
                    <td style={{ textAlign: "right" }}>{pesos(c.totalHistorico)}</td>
                    <td style={{ textAlign: "right" }}>{wa && <a href={wa} target="_blank" rel="noreferrer" style={{ fontWeight: 700, color: "#15803d" }}>WhatsApp</a>}</td>
                  </tr>
                );
              })}
              {datos.enRiesgo.length === 0 && <tr><td colSpan={4} style={{ color: "#64748b" }}>¡Bien! Ningún cliente frecuente se está perdiendo.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {/* Todos */}
      <div style={tarjeta}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
          <div>
            <h3 style={titulo}><UserPlus size={18} color="#8B5CF6" /> Todos los clientes de estas fechas</h3>
            <p style={{ ...nota, margin: 0 }}>{datos.todos.length} clientes · {r.conCelular} con celular</p>
          </div>
          <div style={{ position: "relative", flex: "0 1 280px", minWidth: 200 }}>
            <Search size={15} color="#94a3b8" style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }} />
            <input
              value={buscar}
              onChange={(e) => setBuscar(e.target.value)}
              placeholder="Buscar por nombre o celular"
              aria-label="Buscar cliente"
              style={{ width: "100%", boxSizing: "border-box", padding: "9px 12px 9px 34px", border: "1px solid #E2E8F0", borderRadius: 10, fontSize: 13, background: "#fff" }}
            />
          </div>
        </div>
        <div className="ap-tabla-scroll">
          <table className="ap-tabla" style={{ width: "100%" }}>
            <thead>
              <tr><th>Cliente</th><th>Tipo</th><th style={{ textAlign: "right" }}>Compras</th><th style={{ textAlign: "right" }}>Total</th><th style={{ textAlign: "right" }}>Ticket</th><th>Última compra</th><th>Cliente desde</th><th>Celular</th></tr>
            </thead>
            <tbody>
              {lista.map((c) => {
                const wa = enlaceWhatsApp(c.telefono);
                return (
                  <tr key={c.id}>
                    <td><strong>{c.nombre}</strong>{c.ciudad && <div style={{ fontSize: 12, color: "#64748b" }}>{c.ciudad}</div>}</td>
                    <td><Chip tipo={c.tipo} /></td>
                    <td style={{ textAlign: "right" }}>{c.compras}</td>
                    <td style={{ textAlign: "right", fontWeight: 700 }}>{pesos(c.total)}</td>
                    <td style={{ textAlign: "right" }}>{pesos(c.ticket)}</td>
                    <td>{fecha(c.ultimaCompra)}</td>
                    <td>{fecha(c.primeraCompra)}</td>
                    <td>{wa ? <a href={wa} target="_blank" rel="noreferrer">{c.telefono}</a> : <span style={{ color: "#94a3b8" }}>—</span>}</td>
                  </tr>
                );
              })}
              {lista.length === 0 && <tr><td colSpan={8} style={{ color: "#64748b" }}>{buscar ? `Nadie coincide con "${buscar}".` : "Aún no hay ventas con cliente en estas fechas."}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
