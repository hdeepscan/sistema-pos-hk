import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";
import { mensajeError } from "../../lib/errores";
import { AdminPagina, fechaCorta } from "./AdminNav";
import FichaCliente from "../../components/admin/FichaCliente";
import { avisar } from "../../lib/dialogo";
import { Esqueleto } from "../../components/Estados";

// Clientes en riesgo de irse: dejaron de vender o de entrar, o están por vencer.

interface Cliente {
  id: string;
  nombre: string;
  admin: string;
  email: string | null;
  plan: string;
  estado: string;
  diasRestantes: number | null;
  ultimaVenta: string | null;
  ultimoAcceso: string | null;
  etiquetas: string[];
  motivos: string[];
  nivel: "alto" | "medio" | "bajo";
}

export default function AdminRiesgo() {
  const [dias, setDias] = useState(15);
  const [lista, setLista] = useState<Cliente[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ficha, setFicha] = useState<string | null>(null);
  const [enviando, setEnviando] = useState<string | null>(null);

  const cargar = useCallback(() => {
    setLista(null);
    api
      .get("/admin/riesgo", { params: { dias } })
      .then(({ data }) => setLista(data.clientes))
      .catch((err) => setError(mensajeError(err, "No se pudo cargar la lista")));
  }, [dias]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  return (
    <AdminPagina
      titulo="Clientes en riesgo"
      descripcion="Negocios que dejaron de vender o de entrar, o que están por vencer. Llámalos antes de que se vayan."
      acciones={
        <label className="ap-inline">
          Sin actividad hace
          <select value={dias} onChange={(e) => setDias(Number(e.target.value))}>
            {[7, 15, 30, 60].map((d) => (
              <option key={d} value={d}>
                {d} días
              </option>
            ))}
          </select>
        </label>
      }
    >
      {error && <p className="error-text">{error}</p>}
      {lista === null ? (
        <Esqueleto />
      ) : lista.length === 0 ? (
        <div className="card ap-vacio">✅ Ningún cliente en riesgo con este criterio.</div>
      ) : (
        <div className="ap-lista">
          {lista.map((c) => (
            <div key={c.id} className={`card ap-riesgo riesgo-${c.nivel}`}>
              <div className="ap-riesgo-cab">
                <div>
                  <strong>{c.nombre}</strong>
                  <small>
                    {c.admin}
                    {c.email ? ` · ${c.email}` : ""} · Plan {c.plan}
                  </small>
                </div>
                <span className={`ap-nivel nivel-${c.nivel === "alto" ? "alta" : c.nivel === "medio" ? "media" : "baja"}`}>
                  Riesgo {c.nivel}
                </span>
              </div>
              <ul className="ap-motivos">
                {c.motivos.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
              <div className="ap-riesgo-datos">
                <span>Última venta: {fechaCorta(c.ultimaVenta)}</span>
                <span>Último ingreso: {fechaCorta(c.ultimoAcceso)}</span>
                {c.etiquetas.map((t) => (
                  <span key={t} className="ap-etiqueta">
                    {t}
                  </span>
                ))}
              </div>
              <div className="ap-acciones">
                <button className="secondary" onClick={() => setFicha(c.id)}>
                  Ver ficha y notas
                </button>
                <button
                  className="secondary"
                  disabled={enviando === c.id}
                  onClick={async () => {
                    setEnviando(c.id);
                    try {
                      await api.post("/admin/recordatorios", { empresaIds: [c.id] });
                      avisar(`Recordatorio enviado a ${c.nombre}`);
                    } catch (err) {
                      avisar(mensajeError(err, "No se pudo enviar"));
                    } finally {
                      setEnviando(null);
                    }
                  }}
                >
                  {enviando === c.id ? "Enviando…" : "Enviar recordatorio"}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {ficha && (
        <FichaCliente
          empresaId={ficha}
          onCerrar={() => setFicha(null)}
          onCambio={cargar}
          onBloquear={() => avisar("Para bloquear, hazlo desde la lista de Clientes.")}
          onResetPassword={() => avisar("Para resetear la contraseña, hazlo desde la lista de Clientes.")}
          onCorreo={() => avisar("Para enviar un correo, hazlo desde la lista de Clientes.")}
        />
      )}
    </AdminPagina>
  );
}
