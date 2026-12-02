import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../lib/api";
import { mensajeError } from "../../lib/errores";
import { AdminPagina, fechaHora } from "./AdminNav";

// Centro de alertas: lo que está fallando o necesita atención en toda la plataforma.

interface Alerta {
  id: string;
  nivel: "alta" | "media" | "baja";
  tipo: string;
  titulo: string;
  detalle: string;
  empresaId: string | null;
  empresa: string | null;
  fecha: string | null;
  enlace?: string;
}

const NIVEL = { alta: "Urgente", media: "Revisar", baja: "Informativo" };
const TIPO: Record<string, string> = {
  SOPORTE: "Soporte",
  PAGO: "Pago",
  FACTURA: "Facturación",
  CANAL: "Mensajería",
  SEGUIMIENTO: "Seguimiento",
  VENCIMIENTO: "Vencimiento",
  ERROR: "Servidor",
};

export default function AdminAlertas() {
  const navigate = useNavigate();
  const [alertas, setAlertas] = useState<Alerta[] | null>(null);
  const [filtro, setFiltro] = useState<string>("TODAS");
  const [error, setError] = useState<string | null>(null);
  const [ajustes, setAjustes] = useState<{ recordatoriosAuto: boolean } | null>(null);

  const cargar = useCallback(async () => {
    setError(null);
    try {
      const [{ data }, a] = await Promise.all([api.get("/admin/alertas"), api.get("/admin/ajustes")]);
      setAlertas(data.alertas);
      setAjustes(a.data);
    } catch (err) {
      setError(mensajeError(err, "No se pudieron cargar las alertas"));
    }
  }, []);

  useEffect(() => {
    cargar();
    const t = setInterval(cargar, 60_000);
    return () => clearInterval(t);
  }, [cargar]);

  const tipos = [...new Set((alertas ?? []).map((a) => a.tipo))];
  const visibles = (alertas ?? []).filter((a) => filtro === "TODAS" || a.tipo === filtro);

  return (
    <AdminPagina
      titulo="Centro de alertas"
      descripcion="Lo que está fallando o necesita tu atención en toda la plataforma. Se actualiza cada minuto."
      acciones={
        <>
          <button className="secondary" onClick={cargar}>
            Actualizar
          </button>
          {(alertas ?? []).some((a) => a.tipo === "ERROR") && (
            <button
              className="secondary"
              onClick={async () => {
                if (!window.confirm("¿Marcar como revisados todos los errores del servidor?")) return;
                await api.delete("/admin/alertas/errores");
                cargar();
              }}
            >
              Limpiar errores del servidor
            </button>
          )}
        </>
      }
    >
      {error && <p className="error-text">{error}</p>}

      {ajustes && (
        <div className="card ap-ajuste">
          <label className="msj-interruptor">
            <input
              type="checkbox"
              checked={ajustes.recordatoriosAuto}
              onChange={async (e) => {
                const { data } = await api.put("/admin/ajustes", { recordatoriosAuto: e.target.checked });
                setAjustes(data);
              }}
            />
            <span>
              <strong>Recordatorios de renovación automáticos</strong>
              <small>Correo y notificación al cliente 7 y 3 días antes de vencer, el día del vencimiento y 2 días después.</small>
            </span>
          </label>
        </div>
      )}

      <div className="adm-filtros">
        {["TODAS", ...tipos].map((t) => (
          <button key={t} type="button" className={`adm-filtro ${filtro === t ? "on" : ""}`} onClick={() => setFiltro(t)}>
            {t === "TODAS" ? "Todas" : TIPO[t] ?? t}{" "}
            <span>{t === "TODAS" ? alertas?.length ?? 0 : alertas?.filter((a) => a.tipo === t).length}</span>
          </button>
        ))}
      </div>

      {alertas === null ? (
        <p className="ap-vacio">Cargando…</p>
      ) : visibles.length === 0 ? (
        <div className="card ap-vacio">✅ Todo en orden: no hay alertas.</div>
      ) : (
        <div className="ap-lista">
          {visibles.map((a) => (
            <div key={a.id} className={`card ap-alerta nivel-${a.nivel}`}>
              <div className="ap-alerta-cab">
                <span className={`ap-nivel nivel-${a.nivel}`}>{NIVEL[a.nivel]}</span>
                <span className="ap-tipo">{TIPO[a.tipo] ?? a.tipo}</span>
                <span className="ap-fecha">{fechaHora(a.fecha)}</span>
              </div>
              <strong>{a.titulo}</strong>
              {a.empresa && <div className="ap-empresa">{a.empresa}</div>}
              <p>{a.detalle}</p>
              {a.enlace && (
                <button type="button" className="secondary" onClick={() => navigate(a.enlace!.replace(/^#/, ""))}>
                  Abrir
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </AdminPagina>
  );
}
