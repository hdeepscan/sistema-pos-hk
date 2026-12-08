import { useEffect, useRef, useState } from "react";
import { CheckCircle2, XCircle, AlertTriangle, Info, X } from "lucide-react";
import { useNotificacionStore, type Notificacion } from "../lib/notificationService";

// Avisos flotantes de CENTRALA: tarjeta blanca con ícono de color, título y detalle,
// barra que muestra el tiempo que queda (se pausa con el mouse encima) y salida suave.

const ICONO = { success: CheckCircle2, error: XCircle, warning: AlertTriangle, info: Info } as const;

function Toast({ n, onCerrar }: { n: Notificacion; onCerrar: () => void }) {
  const [saliendo, setSaliendo] = useState(false);
  const [pausado, setPausado] = useState(false);
  const restante = useRef(n.duracion ?? 5000);
  const inicio = useRef(Date.now());
  const Icono = ICONO[n.tipo] ?? Info;
  const duracion = n.duracion ?? 5000;

  const cerrar = () => {
    if (saliendo) return;
    setSaliendo(true);
    setTimeout(onCerrar, 220);
  };

  // Si vuelve a llegar el mismo aviso, el tiempo arranca de nuevo.
  useEffect(() => {
    restante.current = duracion;
  }, [n.veces, duracion]);

  useEffect(() => {
    if (!duracion || pausado || saliendo) return;
    inicio.current = Date.now();
    const t = setTimeout(cerrar, restante.current);
    return () => {
      clearTimeout(t);
      restante.current -= Date.now() - inicio.current;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pausado, saliendo, n.veces]);

  return (
    <div
      className={`toast toast-${n.tipo} ${saliendo ? "toast-sale" : ""}`}
      role={n.tipo === "error" ? "alert" : "status"}
      onMouseEnter={() => setPausado(true)}
      onMouseLeave={() => setPausado(false)}
    >
      <div className="toast-icono">
        <Icono size={20} strokeWidth={2.3} />
      </div>
      <div className="toast-texto">
        <p className="toast-titulo">
          {n.mensaje}
          {n.veces > 1 && <span className="toast-veces">×{n.veces}</span>}
        </p>
        {n.detalle && <p className="toast-detalle">{n.detalle}</p>}
      </div>
      <button type="button" className="toast-cerrar" onClick={cerrar} aria-label="Cerrar aviso">
        <X size={16} />
      </button>
      {duracion > 0 && (
        <span
          key={n.veces}
          className="toast-tiempo"
          style={{ animationDuration: `${duracion}ms`, animationPlayState: pausado ? "paused" : "running" }}
        />
      )}
    </div>
  );
}

export function ToastContainer() {
  const { notificaciones, remover } = useNotificacionStore();
  return (
    <div className="toasts" aria-live="polite">
      {notificaciones.map((n) => (
        <Toast key={n.id} n={n} onCerrar={() => remover(n.id)} />
      ))}
    </div>
  );
}
