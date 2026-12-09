import { useEffect, useState } from "react";
import { AlertTriangle, CalendarClock, Lock, X } from "lucide-react";
import { abrirPago, pesosCobro, useCobroStore } from "../lib/cobro";
import { useSesionStore } from "../lib/store";

// Aviso de cobro arriba de cada pantalla:
// - Faltan 7 días o menos: "tu plan vence en X días" (se puede cerrar por hoy mientras falten más de 3).
// - Venció pero está en días de gracia: sigue vendiendo, con cuenta regresiva (no se cierra).
// - Pasó la gracia: solo lectura (no se cierra).

const CLAVE_CERRADO = "centrala.bannerCobroCerrado";
const hoy = () => new Date().toISOString().slice(0, 10);

function fechaCorta(f: string | null) {
  return f ? new Date(f).toLocaleDateString("es-CO", { day: "numeric", month: "long" }) : "";
}

export function BannerCobro() {
  const { estado, cargar } = useCobroStore();
  const fechaVencimiento = useSesionStore((s) => s.empresa?.fechaVencimiento);
  const [cerradoHoy, setCerradoHoy] = useState(() => {
    try {
      return localStorage.getItem(CLAVE_CERRADO) === hoy();
    } catch {
      return false;
    }
  });

  useEffect(() => {
    void cargar();
    const t = setInterval(() => void cargar(), 30 * 60_000);
    const alVolver = () => {
      if (document.visibilityState === "visible") void cargar();
    };
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [cargar, fechaVencimiento]);

  if (!estado || estado.fase === "sin_vencimiento") return null;
  // En la prueba gratis el aviso se muestra todo el tiempo, para que sepa cuántos días le quedan.
  const esPrueba = estado.plan === "TRIAL_5D" || estado.plan === "TRIAL";
  if (estado.fase === "al_dia" && !esPrueba) return null;
  const { fase } = estado;
  const dias = estado.diasRestantes ?? 0;
  const sePuedeCerrar = (fase === "por_vencer" || fase === "al_dia") && dias > 3;
  if (sePuedeCerrar && cerradoHoy) return null;

  let titulo: string;
  let texto: string;
  if (esPrueba && fase !== "solo_lectura") {
    if (fase === "gracia") {
      const q = Math.max(1, estado.diasParaSoloLectura ?? 1);
      titulo = `Tu prueba gratis terminó · ${q === 1 ? "te queda 1 día" : `te quedan ${q} días`} para elegir tu plan`;
      texto = `Sigues vendiendo normal por ahora. Si no eliges un plan, el ${fechaCorta(estado.finGracia)} tu cuenta pasa a solo lectura. No pierdes nada de lo que cargaste.`;
    } else {
      titulo = dias <= 0 ? "Tu prueba gratis termina hoy" : dias === 1 ? "Tu prueba gratis termina mañana" : `Estás en tu prueba gratis · te quedan ${dias} días`;
      texto = `Usa todo CENTRALA sin costo hasta el ${fechaCorta(estado.fechaVencimiento)}. Si eliges tu plan antes, los días que te quedan se suman.`;
    }
  } else if (fase === "solo_lectura") {
    titulo = "Tu cuenta está en solo lectura";
    texto = `El plan venció el ${fechaCorta(estado.fechaVencimiento)}. Puedes ver tu información, pero no puedes vender hasta renovar. Al pagar, todo vuelve al instante.`;
  } else if (fase === "gracia") {
    const q = Math.max(1, estado.diasParaSoloLectura ?? 1);
    titulo = `Tu plan venció · ${q === 1 ? "te queda 1 día" : `te quedan ${q} días`} para renovar`;
    texto = `Sigues vendiendo normal por ahora. Si no renuevas, el ${fechaCorta(estado.finGracia)} tu cuenta pasa a solo lectura.`;
  } else {
    titulo = dias <= 1 ? (dias <= 0 ? "Tu plan vence hoy" : "Tu plan vence mañana") : `Tu plan vence en ${dias} días`;
    texto = `Vence el ${fechaCorta(estado.fechaVencimiento)}. Renueva desde ya: los días que te quedan no se pierden, se suman.`;
  }

  return (
    <div className={`cobro-banner fase-${fase}`} role="status">
      <span className="cobro-banner-icono">{fase === "solo_lectura" ? <Lock size={20} /> : fase === "gracia" ? <AlertTriangle size={20} /> : <CalendarClock size={20} />}</span>
      <div className="cobro-banner-texto">
        <strong>{titulo}</strong>
        <span>{texto}</span>
      </div>
      <div className="cobro-banner-acciones">
        <button type="button" className="cobro-pagar" onClick={() => (esPrueba && fase !== "solo_lectura" ? (window.location.hash = "#/suscripcion") : abrirPago(estado.linkPago))}>
          {esPrueba && fase !== "solo_lectura" ? "Elegir mi plan" : estado.monto ? `Pagar ${pesosCobro(estado.monto)}` : "Renovar"}
        </button>
        {!esPrueba && (
          <a href="#/suscripcion" className="cobro-otro-plan">
            Cambiar de plan
          </a>
        )}
      </div>
      {sePuedeCerrar && (
        <button
          type="button"
          className="cobro-cerrar"
          aria-label="Ocultar por hoy"
          onClick={() => {
            setCerradoHoy(true);
            try {
              localStorage.setItem(CLAVE_CERRADO, hoy());
            } catch {
              /* navegador privado */
            }
          }}
        >
          <X size={16} />
        </button>
      )}
    </div>
  );
}

/** En el punto de venta y la caja cuando la cuenta está en solo lectura. */
export function BloqueoVentaSoloLectura() {
  const estado = useCobroStore((s) => s.estado);
  if (!estado) return null;
  return (
    <div className="cobro-bloqueo">
      <div className="cobro-bloqueo-tarjeta">
        <span className="cobro-bloqueo-icono">
          <Lock size={28} />
        </span>
        <h2>No puedes vender por ahora</h2>
        <p>
          Tu plan venció el {fechaCorta(estado.fechaVencimiento)} y tu cuenta quedó en solo lectura. Renueva y el punto de venta se activa al instante, con todos tus
          productos, clientes y ventas tal como los dejaste.
        </p>
        <button type="button" className="cobro-pagar grande" onClick={() => abrirPago(estado.linkPago)}>
          {estado.monto ? `Pagar ${pesosCobro(estado.monto)} y seguir vendiendo` : "Renovar mi plan"}
        </button>
        <small>
          Plan {estado.planRenovarNombre} · Tarjeta, PSE, Nequi o Bancolombia ·{" "}
          <a href="#/suscripcion">ver otros planes</a>
        </small>
        <small className="cobro-bloqueo-nota">Mientras tanto puedes consultar tus ventas, reportes, productos y clientes desde el menú.</small>
      </div>
    </div>
  );
}
