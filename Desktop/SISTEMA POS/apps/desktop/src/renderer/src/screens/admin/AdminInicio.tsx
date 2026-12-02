import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Megaphone, Tag, FileSpreadsheet, UserPlus, ChevronRight } from "lucide-react";
import { api } from "../../lib/api";
import { useSesionStore } from "../../lib/store";
import { useEventoSocket } from "../../lib/socket";
import { fechaCorta, fechaHora, pesos } from "./AdminNav";

// Inicio del panel de CENTRALA: el resumen del día en una sola pantalla.

interface Resumen {
  totalClientes: number;
  pagando: number;
  prueba: number;
  por_vencer: number;
  vencida: number;
  nuevosMes: number;
  ingresosMes: number;
  ingresosMesAnterior: number;
  pagosMes: number;
  ventasPlataformaMes: { cantidad: number; total: number };
  emisorFacturas: { nombre: string; conectado: boolean } | null;
}
interface Alerta {
  id: string;
  nivel: "alta" | "media" | "baja";
  titulo: string;
  detalle: string;
  empresa: string | null;
  enlace?: string;
}
interface Conversacion {
  id: string;
  empresa: string;
  noLeidos: number;
  ultimoMensajeEn: string;
  estado: string;
  ultimo: { texto: string; deAdmin: boolean } | null;
}
interface Cliente {
  id: string;
  nombre: string;
  estado: string;
  plan_nombre: string;
  dias_restantes: number | null;
  fecha_vencimiento: string | null;
}

function saludo() {
  const h = new Date().getHours();
  return h < 12 ? "Buenos días" : h < 19 ? "Buenas tardes" : "Buenas noches";
}

export default function AdminInicio() {
  const navigate = useNavigate();
  const usuario = useSesionStore((s) => s.usuario);
  const [resumen, setResumen] = useState<Resumen | null>(null);
  const [mrr, setMrr] = useState<number | null>(null);
  const [alertas, setAlertas] = useState<Alerta[]>([]);
  const [soporte, setSoporte] = useState<Conversacion[]>([]);
  const [vencen, setVencen] = useState<Cliente[]>([]);
  const [enviando, setEnviando] = useState<string | null>(null);

  const cargar = useCallback(() => {
    api.get<Resumen>("/admin/resumen").then(({ data }) => setResumen(data)).catch(() => {});
    api.get("/admin/metricas").then(({ data }) => setMrr(data.mrr)).catch(() => {});
    api.get("/admin/alertas").then(({ data }) => setAlertas(data.alertas.filter((a: Alerta) => a.nivel !== "baja"))).catch(() => {});
    api.get<Conversacion[]>("/admin/soporte").then(({ data }) => setSoporte(data.filter((c) => c.estado === "ABIERTA").slice(0, 5))).catch(() => {});
    api
      .get<Cliente[]>("/admin/clientes")
      .then(({ data }) =>
        setVencen(
          data
            .filter((c) => c.dias_restantes !== null && c.dias_restantes >= -2 && c.dias_restantes <= 7 && c.estado !== "bloqueada")
            .sort((a, b) => (a.dias_restantes ?? 0) - (b.dias_restantes ?? 0))
        )
      )
      .catch(() => {});
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);
  useEventoSocket("plataforma:aviso", useCallback(() => cargar(), [cargar]));

  const variacion = resumen && resumen.ingresosMesAnterior > 0 ? Math.round(((resumen.ingresosMes - resumen.ingresosMesAnterior) / resumen.ingresosMesAnterior) * 100) : null;
  const hoy = new Date().toLocaleDateString("es-CO", { weekday: "long", day: "numeric", month: "long" });
  const sinLeer = soporte.reduce((a, c) => a + c.noLeidos, 0);

  return (
    <div className="ap">
      <div className="ini-saludo">
        <div>
          <h2>
            {saludo()}, {usuario?.nombre?.split(" ")[0] ?? "Hank"} 👋
          </h2>
          <p>
            Hoy es {hoy}.{" "}
            {alertas.length + sinLeer === 0 ? "Todo está en orden." : `Tienes ${alertas.length} alerta(s) y ${sinLeer} mensaje(s) de soporte por revisar.`}
          </p>
        </div>
      </div>

      {/* Indicadores */}
      <div className="ini-kpis">
        <button type="button" className="card ini-kpi" onClick={() => navigate("/centrala-admin/clientes")}>
          <span>Clientes pagando</span>
          <strong>{resumen?.pagando ?? "—"}</strong>
          <small>de {resumen?.totalClientes ?? "—"} clientes</small>
        </button>
        <button type="button" className="card ini-kpi" onClick={() => navigate("/centrala-admin/metricas")}>
          <span>Ingreso mensual recurrente</span>
          <strong>{mrr === null ? "—" : pesos(mrr)}</strong>
          <small>Lo que entra al mes por suscripciones</small>
        </button>
        <button type="button" className="card ini-kpi" onClick={() => navigate("/centrala-admin/contador")}>
          <span>Ingresos de este mes</span>
          <strong>{resumen ? pesos(resumen.ingresosMes) : "—"}</strong>
          <small className={variacion === null ? "" : variacion >= 0 ? "ap-sube" : "ap-baja"}>
            {variacion === null ? `${resumen?.pagosMes ?? 0} pago(s)` : `${variacion >= 0 ? "↑" : "↓"} ${Math.abs(variacion)}% vs mes pasado`}
          </small>
        </button>
        <button type="button" className="card ini-kpi" onClick={() => navigate("/centrala-admin/clientes")}>
          <span>En prueba</span>
          <strong>{resumen?.prueba ?? "—"}</strong>
          <small>{resumen ? `${resumen.nuevosMes} cliente(s) nuevo(s) este mes` : ""}</small>
        </button>
        <button type="button" className="card ini-kpi ini-kpi-alerta" onClick={() => navigate("/centrala-admin/clientes")}>
          <span>Por vencer (7 días)</span>
          <strong>{resumen?.por_vencer ?? "—"}</strong>
          <small>Recuérdales renovar</small>
        </button>
        <button type="button" className="card ini-kpi ini-kpi-peligro" onClick={() => navigate("/centrala-admin/clientes")}>
          <span>Vencidos</span>
          <strong>{resumen?.vencida ?? "—"}</strong>
          <small>En modo solo consulta</small>
        </button>
      </div>

      {resumen?.emisorFacturas && !resumen.emisorFacturas.conectado && (
        <button type="button" className="ini-aviso" onClick={() => navigate("/centrala-admin/facturacion")}>
          ⚠️ Tus cobros todavía no se facturan electrónicamente: conecta la cuenta de TFactura de <strong>{resumen.emisorFacturas.nombre}</strong>.
          <ChevronRight size={16} />
        </button>
      )}

      <div className="ini-columnas">
        {/* Lo que necesita atención */}
        <div className="card ini-bloque">
          <div className="ini-bloque-cab">
            <h3>Necesita tu atención</h3>
            <button type="button" className="ini-ver" onClick={() => navigate("/centrala-admin/alertas")}>
              Ver alertas <ChevronRight size={14} />
            </button>
          </div>
          {alertas.length === 0 ? (
            <p className="ini-vacio">✅ Nada urgente por ahora.</p>
          ) : (
            alertas.slice(0, 5).map((a) => (
              <button key={a.id} type="button" className="ini-fila" onClick={() => navigate((a.enlace ?? "#/centrala-admin/alertas").replace(/^#/, ""))}>
                <span className={`ini-punto nivel-${a.nivel}`} />
                <span className="ini-fila-texto">
                  <strong>{a.titulo}</strong>
                  <small>{a.empresa ? `${a.empresa} · ` : ""}{a.detalle}</small>
                </span>
              </button>
            ))
          )}
        </div>

        {/* Soporte */}
        <div className="card ini-bloque">
          <div className="ini-bloque-cab">
            <h3>Soporte {sinLeer > 0 && <span className="ap-insignia">{sinLeer}</span>}</h3>
            <button type="button" className="ini-ver" onClick={() => navigate("/centrala-admin/soporte")}>
              Abrir soporte <ChevronRight size={14} />
            </button>
          </div>
          {soporte.length === 0 ? (
            <p className="ini-vacio">Sin conversaciones abiertas.</p>
          ) : (
            soporte.map((c) => (
              <button key={c.id} type="button" className="ini-fila" onClick={() => navigate(`/centrala-admin/soporte?c=${c.id}`)}>
                <span className={`ini-punto ${c.noLeidos > 0 ? "nivel-alta" : "nivel-baja"}`} />
                <span className="ini-fila-texto">
                  <strong>{c.empresa}</strong>
                  <small>
                    {c.ultimo ? `${c.ultimo.deAdmin ? "Tú: " : ""}${c.ultimo.texto}` : ""} · {fechaHora(c.ultimoMensajeEn)}
                  </small>
                </span>
                {c.noLeidos > 0 && <span className="ap-insignia">{c.noLeidos}</span>}
              </button>
            ))
          )}
        </div>

        {/* Vencen esta semana */}
        <div className="card ini-bloque">
          <div className="ini-bloque-cab">
            <h3>Vencen esta semana</h3>
            <button type="button" className="ini-ver" onClick={() => navigate("/centrala-admin/riesgo")}>
              Clientes en riesgo <ChevronRight size={14} />
            </button>
          </div>
          {vencen.length === 0 ? (
            <p className="ini-vacio">Nadie vence en los próximos 7 días.</p>
          ) : (
            vencen.slice(0, 6).map((c) => (
              <div key={c.id} className="ini-fila ini-fila-fija">
                <span className={`ini-punto ${c.dias_restantes! <= 0 ? "nivel-alta" : c.dias_restantes! <= 3 ? "nivel-media" : "nivel-baja"}`} />
                <span className="ini-fila-texto">
                  <strong>{c.nombre}</strong>
                  <small>
                    Plan {c.plan_nombre} ·{" "}
                    {c.dias_restantes! < 0 ? `venció hace ${Math.abs(c.dias_restantes!)} día(s)` : c.dias_restantes === 0 ? "vence hoy" : `vence el ${fechaCorta(c.fecha_vencimiento)}`}
                  </small>
                </span>
                <button
                  type="button"
                  className="ini-mini"
                  disabled={enviando === c.id}
                  onClick={async () => {
                    setEnviando(c.id);
                    try {
                      await api.post("/admin/recordatorios", { empresaIds: [c.id] });
                    } finally {
                      setEnviando(null);
                    }
                  }}
                >
                  {enviando === c.id ? "…" : "Recordar"}
                </button>
              </div>
            ))
          )}
        </div>

        {/* Accesos rápidos */}
        <div className="card ini-bloque">
          <div className="ini-bloque-cab">
            <h3>Accesos rápidos</h3>
          </div>
          <div className="ini-accesos">
            <button type="button" onClick={() => navigate("/centrala-admin/clientes", { state: { crear: true } })}>
              <UserPlus size={20} /> Crear cliente
            </button>
            <button type="button" onClick={() => navigate("/centrala-admin/anuncios")}>
              <Megaphone size={20} /> Publicar anuncio
            </button>
            <button type="button" onClick={() => navigate("/centrala-admin/planes")}>
              <Tag size={20} /> Crear cupón
            </button>
            <button type="button" onClick={() => navigate("/centrala-admin/contador")}>
              <FileSpreadsheet size={20} /> Reporte del contador
            </button>
          </div>
          {resumen && (
            <p className="ini-dato">
              Tus clientes vendieron <strong>{pesos(resumen.ventasPlataformaMes.total)}</strong> este mes en {resumen.ventasPlataformaMes.cantidad.toLocaleString("es-CO")} venta(s).
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
