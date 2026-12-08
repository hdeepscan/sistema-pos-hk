import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../lib/api";
import { mensajeError } from "../../lib/errores";
import { AdminPagina, fechaHora } from "./AdminNav";
import { confirmar } from "../../lib/dialogo";
import { Esqueleto } from "../../components/Estados";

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
  const [ajustes, setAjustes] = useState<{ recordatoriosAuto: boolean; correoAvisos: string; diasGracia: number } | null>(null);
  const [correo, setCorreo] = useState("");
  const [aviso, setAviso] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    setError(null);
    try {
      const [{ data }, a] = await Promise.all([api.get("/admin/alertas"), api.get("/admin/ajustes")]);
      setAlertas(data.alertas);
      setAjustes(a.data);
      setCorreo((c) => c || a.data.correoAvisos);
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
                if (!(await confirmar("¿Marcar como revisados todos los errores del servidor?"))) return;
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
              <strong>Cobranza automática</strong>
              <small>Correo con el link directo de Wompi y notificación al cliente 3 días antes de vencer, el día del vencimiento, y 2 y 5 días después.</small>
            </span>
          </label>
          <label className="ap-gracia">
            <span>
              <strong>Días de gracia</strong>
              <small>Después de vencer, el cliente sigue vendiendo estos días. Luego su cuenta queda en solo lectura: ve su información pero no puede vender hasta pagar. Las pruebas gratis no tienen gracia.</small>
            </span>
            <select
              value={ajustes.diasGracia}
              onChange={async (e) => {
                try {
                  const { data } = await api.put("/admin/ajustes", { diasGracia: Number(e.target.value) });
                  setAjustes(data);
                } catch (err) {
                  setError(mensajeError(err, "No se pudo guardar"));
                }
              }}
            >
              {[0, 1, 2, 3, 4, 5, 7, 10, 15].map((d) => (
                <option key={d} value={d}>
                  {d === 0 ? "Sin gracia" : d === 1 ? "1 día" : `${d} días`}
                </option>
              ))}
            </select>
          </label>
          <div className="ap-correo-avisos">
            <label>
              <strong>Correo para los avisos de soporte y errores</strong>
              <input type="email" value={correo} onChange={(e) => setCorreo(e.target.value)} placeholder="tucorreo@ejemplo.com" />
            </label>
            <button
              type="button"
              disabled={!correo.trim() || correo.trim().toLowerCase() === ajustes.correoAvisos}
              onClick={async () => {
                try {
                  const { data } = await api.put("/admin/ajustes", { correoAvisos: correo });
                  setAjustes(data);
                  setAviso(`Listo: los avisos llegarán a ${data.correoAvisos}`);
                } catch (err) {
                  setError(mensajeError(err, "No se pudo guardar el correo"));
                }
              }}
            >
              Guardar correo
            </button>
            <button
              type="button"
              className="secondary"
              onClick={async () => {
                try {
                  const { data } = await api.post("/admin/avisos/prueba");
                  setAviso(`Aviso de prueba enviado. Revisa: el recuadro con sonido aquí, la notificación del celular (si la activaste) y el correo ${data.correo}.`);
                } catch (err) {
                  setError(mensajeError(err, "No se pudo enviar la prueba"));
                }
              }}
            >
              🔔 Enviar aviso de prueba
            </button>
          </div>
          {aviso && <p className="fc-aviso" style={{ margin: "10px 0 0" }}>{aviso}</p>}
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
        <Esqueleto />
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
