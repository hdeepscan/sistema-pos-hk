import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Send } from "lucide-react";
import { api } from "../../lib/api";
import { mensajeError } from "../../lib/errores";
import { useEventoSocket } from "../../lib/socket";
import { AdminPagina, fechaHora } from "./AdminNav";
import { Esqueleto } from "../../components/Estados";

// Bandeja de soporte del dueño: conversaciones con cada negocio.

interface Conversacion {
  id: string;
  empresaId: string;
  empresa: string;
  estado: "ABIERTA" | "CERRADA";
  noLeidos: number;
  ultimoMensajeEn: string;
  ultimo: { texto: string; deAdmin: boolean } | null;
}
interface Mensaje {
  id: string;
  deAdmin: boolean;
  autorNombre: string;
  texto: string;
  creadoEn: string;
}

export default function AdminSoporte() {
  const [params, setParams] = useSearchParams();
  const abierta = params.get("c");
  const [lista, setLista] = useState<Conversacion[] | null>(null);
  const [detalle, setDetalle] = useState<{ id: string; empresa: string; estado: string; mensajes: Mensaje[] } | null>(null);
  const [texto, setTexto] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [verCerradas, setVerCerradas] = useState(false);
  const fin = useRef<HTMLDivElement>(null);

  const cargarLista = useCallback(() => {
    api
      .get<Conversacion[]>("/admin/soporte")
      .then(({ data }) => setLista(data))
      .catch((err) => setError(mensajeError(err, "No se pudo cargar soporte")));
  }, []);

  const cargarDetalle = useCallback((id: string) => {
    api
      .get(`/admin/soporte/${id}`)
      .then(({ data }) => {
        setDetalle(data);
        setLista((l) => l?.map((c) => (c.id === id ? { ...c, noLeidos: 0 } : c)) ?? l);
      })
      .catch((err) => setError(mensajeError(err, "No se pudo abrir la conversación")));
  }, []);

  useEffect(() => {
    cargarLista();
  }, [cargarLista]);
  useEffect(() => {
    if (abierta) cargarDetalle(abierta);
    else setDetalle(null);
  }, [abierta, cargarDetalle]);
  useEffect(() => {
    fin.current?.scrollIntoView({ block: "end" });
  }, [detalle?.mensajes.length]);

  useEventoSocket(
    "soporte:mensaje",
    useCallback(
      (d: { conversacionId: string; mensaje: Mensaje }) => {
        if (d.conversacionId === abierta) {
          setDetalle((x) => (x && !x.mensajes.some((m) => m.id === d.mensaje.id) ? { ...x, mensajes: [...x.mensajes, d.mensaje] } : x));
          // Se marca como leído y luego se refresca la lista (así no queda el contador en 1).
          api.get(`/admin/soporte/${d.conversacionId}`).catch(() => {}).finally(cargarLista);
          return;
        }
        cargarLista();
      },
      [abierta, cargarLista]
    )
  );

  async function responder() {
    const t = texto.trim();
    if (!t || !detalle) return;
    setError(null);
    try {
      const { data } = await api.post(`/admin/soporte/${detalle.id}/mensajes`, { texto: t });
      setDetalle({ ...detalle, mensajes: [...detalle.mensajes, data] });
      setTexto("");
      cargarLista();
    } catch (err) {
      setError(mensajeError(err, "No se pudo enviar"));
    }
  }

  async function cambiarEstado(estado: "ABIERTA" | "CERRADA") {
    if (!detalle) return;
    await api.patch(`/admin/soporte/${detalle.id}`, { estado });
    setDetalle({ ...detalle, estado });
    cargarLista();
  }

  const visibles = (lista ?? []).filter((c) => verCerradas || c.estado === "ABIERTA");

  return (
    <AdminPagina titulo="Soporte" descripcion="Mensajes que te escriben tus clientes desde el botón «Soporte CENTRALA». Te llegan también por correo y notificación.">
      {error && <p className="error-text">{error}</p>}
      <div className="ap-soporte">
        <div className="card ap-soporte-lista">
          <label className="ap-check">
            <input type="checkbox" checked={verCerradas} onChange={(e) => setVerCerradas(e.target.checked)} /> Ver también las cerradas
          </label>
          {lista === null ? (
            <Esqueleto />
          ) : visibles.length === 0 ? (
            <p className="ap-vacio">No hay conversaciones.</p>
          ) : (
            visibles.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`ap-conv ${c.id === abierta ? "on" : ""}`}
                onClick={() => setParams({ c: c.id })}
              >
                <div className="ap-conv-fila">
                  <strong>{c.empresa}</strong>
                  {c.noLeidos > 0 && <span className="ap-insignia">{c.noLeidos}</span>}
                </div>
                <span className="ap-conv-ultimo">
                  {c.ultimo ? `${c.ultimo.deAdmin ? "Tú: " : ""}${c.ultimo.texto}` : "—"}
                </span>
                <small>
                  {fechaHora(c.ultimoMensajeEn)}
                  {c.estado === "CERRADA" ? " · cerrada" : ""}
                </small>
              </button>
            ))
          )}
        </div>

        <div className="card ap-soporte-chat">
          {!detalle ? (
            <p className="ap-vacio">Elige una conversación.</p>
          ) : (
            <>
              <div className="ap-chat-cab">
                <strong>{detalle.empresa}</strong>
                {detalle.estado === "ABIERTA" ? (
                  <button className="secondary" onClick={() => cambiarEstado("CERRADA")}>
                    Marcar resuelta
                  </button>
                ) : (
                  <button className="secondary" onClick={() => cambiarEstado("ABIERTA")}>
                    Reabrir
                  </button>
                )}
              </div>
              <div className="soporte-mensajes">
                {detalle.mensajes.map((m) => (
                  <div key={m.id} className={`soporte-burbuja ${m.deAdmin ? "mio" : "de-soporte"}`}>
                    <div className="soporte-autor">{m.deAdmin ? "Tú (Soporte CENTRALA)" : m.autorNombre}</div>
                    <div className="soporte-texto">{m.texto}</div>
                    <div className="soporte-hora">{fechaHora(m.creadoEn)}</div>
                  </div>
                ))}
                <div ref={fin} />
              </div>
              <div className="soporte-escribir">
                <textarea
                  value={texto}
                  onChange={(e) => setTexto(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      responder();
                    }
                  }}
                  placeholder="Escribe tu respuesta… (Enter envía, Mayús+Enter salta de línea)"
                  rows={2}
                />
                <button type="button" onClick={responder} disabled={!texto.trim()} aria-label="Enviar">
                  <Send size={18} />
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </AdminPagina>
  );
}
