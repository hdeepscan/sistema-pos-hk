import { useCallback, useEffect, useRef, useState } from "react";
import { LifeBuoy, Send, X, Bell } from "lucide-react";
import { api } from "../../lib/api";
import { useEventoSocket } from "../../lib/socket";
import { activarPush, pushActivo, pushDisponible } from "../../lib/push";
import { mensajeError } from "../../lib/errores";
import { sonarMensaje } from "../../lib/mensajes-avisos";
import { Esqueleto } from "../Estados";

// Chat de soporte con CENTRALA para los clientes: botón con contador en la barra lateral y un
// panel para escribir. Las respuestas llegan en vivo y, si se activan, como notificación push.

interface Mensaje {
  id: string;
  deAdmin: boolean;
  autorNombre: string;
  texto: string;
  creadoEn: string;
}

const hora = (f: string) =>
  new Date(f).toLocaleString("es-CO", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function BotonSoporte() {
  const [abierto, setAbierto] = useState(false);
  const [noLeidos, setNoLeidos] = useState(0);

  useEffect(() => {
    api.get("/soporte/no-leidos").then(({ data }) => setNoLeidos(data.noLeidos ?? 0)).catch(() => {});
    // Abrir desde la notificación push (#/...?soporte=1).
    if (/[?&]soporte=1/.test(window.location.hash)) setAbierto(true);
  }, []);

  useEventoSocket(
    "soporte:respuesta",
    useCallback(() => {
      if (!abierto) {
        setNoLeidos((n) => n + 1);
        sonarMensaje();
      }
    }, [abierto])
  );

  return (
    <>
      <button
        type="button"
        className="secondary soporte-boton"
        onClick={() => {
          setAbierto(true);
          setNoLeidos(0);
        }}
      >
        <LifeBuoy size={20} />
        <span>Soporte CENTRALA</span>
        {noLeidos > 0 && <span className="soporte-contador">{noLeidos}</span>}
      </button>
      {abierto && <PanelSoporte onCerrar={() => setAbierto(false)} />}
    </>
  );
}

function PanelSoporte({ onCerrar }: { onCerrar: () => void }) {
  const [mensajes, setMensajes] = useState<Mensaje[] | null>(null);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [push, setPush] = useState<"activo" | "inactivo" | "no-disponible">("no-disponible");
  const fin = useRef<HTMLDivElement>(null);

  const cargar = useCallback(async () => {
    try {
      const { data } = await api.get("/soporte/conversacion");
      setMensajes(data.mensajes ?? []);
    } catch (err) {
      setError(mensajeError(err, "No se pudo cargar el chat"));
      setMensajes([]);
    }
  }, []);

  useEffect(() => {
    cargar();
    if (pushDisponible()) pushActivo().then((a) => setPush(a ? "activo" : "inactivo"));
  }, [cargar]);

  useEffect(() => {
    fin.current?.scrollIntoView({ block: "end" });
  }, [mensajes]);

  useEventoSocket(
    "soporte:respuesta",
    useCallback((d: { mensaje: Mensaje }) => {
      setMensajes((m) => (m && !m.some((x) => x.id === d.mensaje.id) ? [...m, d.mensaje] : m));
      api.get("/soporte/conversacion").catch(() => {}); // marca como leído
    }, [])
  );

  async function enviar() {
    const t = texto.trim();
    if (!t) return;
    setEnviando(true);
    setError(null);
    try {
      const { data } = await api.post("/soporte/mensajes", { texto: t });
      setMensajes((m) => [...(m ?? []), data]);
      setTexto("");
    } catch (err) {
      setError(mensajeError(err, "No se pudo enviar"));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onCerrar}>
      <div className="card soporte-panel" onClick={(e) => e.stopPropagation()}>
        <div className="soporte-cabecera">
          <div>
            <strong>Soporte CENTRALA</strong>
            <small>Escríbenos tu duda: te respondemos aquí mismo.</small>
          </div>
          <button type="button" className="secondary" onClick={onCerrar} aria-label="Cerrar">
            <X size={18} />
          </button>
        </div>

        <div className="soporte-mensajes">
          {mensajes === null ? (
            <Esqueleto filas={3} />
          ) : mensajes.length === 0 ? (
            <p className="soporte-vacio">
              ¡Hola! 👋 ¿En qué te ayudamos? Cuéntanos qué necesitas y te respondemos lo antes posible.
            </p>
          ) : (
            mensajes.map((m) => (
              <div key={m.id} className={`soporte-burbuja ${m.deAdmin ? "de-soporte" : "mio"}`}>
                <div className="soporte-autor">{m.deAdmin ? "Soporte CENTRALA" : m.autorNombre}</div>
                <div className="soporte-texto">{m.texto}</div>
                <div className="soporte-hora">{hora(m.creadoEn)}</div>
              </div>
            ))
          )}
          <div ref={fin} />
        </div>

        {push === "inactivo" && (
          <button
            type="button"
            className="secondary soporte-push"
            onClick={async () => {
              const e = await activarPush();
              if (e) setError(e);
              else setPush("activo");
            }}
          >
            <Bell size={16} /> Avisarme cuando me respondan
          </button>
        )}
        {error && <p className="error-text">{error}</p>}

        <div className="soporte-escribir">
          <textarea
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                enviar();
              }
            }}
            placeholder="Escribe tu mensaje…"
            rows={2}
            maxLength={4000}
          />
          <button type="button" onClick={enviar} disabled={enviando || !texto.trim()} aria-label="Enviar">
            <Send size={18} />
          </button>
        </div>
      </div>
    </div>
  );
}
