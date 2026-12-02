import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { X } from "lucide-react";
import { useEventoSocket } from "../lib/socket";
import { sonarAvisoDueno } from "../lib/mensajes-avisos";
import { pushActivo } from "../lib/push";
import logo from "../assets/CENTRALA.pdf.png";

// Avisos al dueño de la plataforma (mensajes de soporte, errores), en CUALQUIER pantalla de
// CENTRALA: recuadro emergente con sonido. Si la pestaña está en segundo plano y no tiene las
// notificaciones push activas, sale además la notificación del sistema.

interface Aviso {
  clave: string;
  titulo: string;
  cuerpo: string;
  url: string | null;
}

export function AvisosDueno() {
  const navigate = useNavigate();
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const conPush = useRef(false);

  useEffect(() => {
    pushActivo().then((a) => (conPush.current = a));
  }, []);

  const abrir = useCallback(
    (url: string | null) => {
      window.focus();
      if (url) navigate(url.replace(/^#/, ""));
    },
    [navigate]
  );

  useEventoSocket(
    "plataforma:aviso",
    useCallback(
      (d: { titulo: string; cuerpo: string; url: string | null }) => {
        const clave = `${Date.now()}-${Math.random()}`;
        setAvisos((a) => [...a.slice(-3), { clave, titulo: d.titulo, cuerpo: d.cuerpo, url: d.url }]);
        setTimeout(() => setAvisos((a) => a.filter((x) => x.clave !== clave)), 15000);
        sonarAvisoDueno();
        // En segundo plano: notificación del sistema (si no llega ya la push, para no repetir).
        if (document.visibilityState !== "visible" && !conPush.current && "Notification" in window && Notification.permission === "granted") {
          try {
            const n = new Notification(d.titulo, { body: d.cuerpo, icon: logo, tag: d.url ?? "centrala" });
            n.onclick = () => {
              abrir(d.url);
              n.close();
            };
          } catch {
            /* algunos navegadores solo lo permiten desde una app instalada */
          }
        }
      },
      [abrir]
    )
  );

  if (avisos.length === 0) return null;
  return (
    <div className="ap-avisos">
      {avisos.map((a) => (
        <div
          key={a.clave}
          className="ap-aviso"
          onClick={() => {
            abrir(a.url);
            setAvisos((x) => x.filter((y) => y.clave !== a.clave));
          }}
        >
          <strong>{a.titulo}</strong>
          <span>{a.cuerpo}</span>
          <button
            type="button"
            aria-label="Cerrar"
            onClick={(e) => {
              e.stopPropagation();
              setAvisos((x) => x.filter((y) => y.clave !== a.clave));
            }}
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
