import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Check, ChevronLeft, ShieldCheck, Lock, Minus, Plus, Sparkles } from "lucide-react";
import { api } from "../lib/api";
import { useSesionStore } from "../lib/store";
import { electronAPI } from "../lib/electron-api";
import logo from "../assets/CENTRALA.pdf.png";

// Planes y pago de CENTRALA (registro nuevo y renovación). Los precios salen del servidor
// (el dueño los cambia en su panel → Planes y cupones) y el cobro se hace en Wompi.

type TipoPlan = "TRIAL_5D" | "MENSUAL" | "TRIMESTRAL" | "SEMESTRAL" | "ANUAL";

interface Plan {
  tipoPlan: TipoPlan;
  precio: number;
  descuento: number;
  precioFinal: number;
  diasDuracion: number;
  precioXUsuarioAdicional: number;
}

const INFO: Record<TipoPlan, { nombre: string; meses: number; etiqueta?: string }> = {
  TRIAL_5D: { nombre: "Prueba 5 días", meses: 0 },
  MENSUAL: { nombre: "Mensual", meses: 1 },
  TRIMESTRAL: { nombre: "Trimestral", meses: 3 },
  SEMESTRAL: { nombre: "Semestral", meses: 6, etiqueta: "Más elegido" },
  ANUAL: { nombre: "Anual", meses: 12, etiqueta: "Mejor precio" },
};
const PAGOS = ["MENSUAL", "TRIMESTRAL", "SEMESTRAL", "ANUAL"];

const INCLUYE = [
  "Punto de venta, caja y ventas a crédito",
  "Inventario en tiempo real y varias sucursales",
  "Reportes, clientes y proveedores",
  "Tienda Shopify, Meta y WhatsApp conectados",
  "2 usuarios incluidos",
  "Soporte por chat dentro de CENTRALA",
];

const pesos = (n: number) => `$${Math.round(n || 0).toLocaleString("es-CO")}`;
const CLAVE_PENDIENTE = "checkout_pending";

interface Props {
  onBack?: () => void;
  isRegistration?: boolean;
}

export default function CheckoutPage({ onBack, isRegistration = false }: Props) {
  const navigate = useNavigate();
  const location = useLocation();
  const { registroDatos, limpiarRegistroDatos, empresa, usuario, logout } = useSesionStore();
  const planPedido = ((location.state as { plan?: string } | null)?.plan ?? new URLSearchParams(location.search).get("plan") ?? "").toUpperCase();

  const [planes, setPlanes] = useState<Plan[] | null>(null);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [plan, setPlan] = useState<string>(PAGOS.includes(planPedido) ? planPedido : "ANUAL");
  const [usuariosAdicionales, setUsuariosAdicionales] = useState(0);
  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codigoCupon, setCodigoCupon] = useState("");
  const [cupon, setCupon] = useState<{ codigo: string; descuento: number; descripcion: string } | null>(null);
  const [errorCupon, setErrorCupon] = useState<string | null>(null);
  const [validandoCupon, setValidandoCupon] = useState(false);
  const [resultado, setResultado] = useState<null | "verificando" | "aprobado" | "pendiente" | "rechazado">(null);

  useEffect(() => {
    api
      .get("/pagos/planes")
      .then(({ data }) => {
        // Con la prueba gratis activa, la prueba pagada no se ofrece (la gratis se toma al registrarse).
        const conGratis = !!data.pruebaGratis?.activa;
        const lista: Plan[] = (data.planes as Plan[]).filter((p) => (isRegistration && !conGratis ? true : p.tipoPlan !== "TRIAL_5D") && INFO[p.tipoPlan]);
        setPlanes(lista);
        if (!lista.some((p) => p.tipoPlan === plan) && lista.length) setPlan(lista.find((p) => p.tipoPlan === "ANUAL")?.tipoPlan ?? lista[0].tipoPlan);
      })
      .catch(() => setErrorCarga("No pudimos cargar los planes. Revisa tu internet e intenta de nuevo."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRegistration]);

  // Al cambiar de plan el cupón se vuelve a validar.
  useEffect(() => {
    setCupon(null);
    setErrorCupon(null);
  }, [plan]);

  // ¿Volvemos de Wompi? Se revisa el estado del pago (unas cuantas veces si sigue pendiente).
  useEffect(() => {
    let pendiente: { referenciaPago: string } | null = null;
    try {
      pendiente = JSON.parse(localStorage.getItem(CLAVE_PENDIENTE) || "null");
    } catch {
      pendiente = null;
    }
    const volvioDeWompi = location.search.includes("pago=") || /pago=/.test(window.location.hash);
    if (!pendiente?.referenciaPago || !volvioDeWompi) return;
    let intentos = 0;
    let vivo = true;
    setResultado("verificando");
    const revisar = async () => {
      intentos += 1;
      try {
        const { data } = await api.get(`/pagos/estado/${pendiente!.referenciaPago}`);
        if (!vivo) return;
        if (data.estado === "COMPLETADO" || data.estado === "APROBADO") {
          localStorage.removeItem(CLAVE_PENDIENTE);
          limpiarRegistroDatos();
          setResultado("aprobado");
          return;
        }
        if (data.estado === "PENDIENTE" && intentos < 8) {
          setTimeout(revisar, 4000);
          return;
        }
        if (data.estado === "PENDIENTE") {
          setResultado("pendiente");
          return;
        }
        localStorage.removeItem(CLAVE_PENDIENTE);
        setResultado("rechazado");
      } catch {
        if (vivo) setResultado("pendiente");
      }
    };
    revisar();
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const actual = planes?.find((p) => p.tipoPlan === plan);
  const esPrueba = plan === "TRIAL_5D";
  const montoBase = actual?.precioFinal ?? 0;
  const montoUsuarios = esPrueba ? 0 : (actual?.precioXUsuarioAdicional ?? 0) * usuariosAdicionales;
  const descuentoCupon = cupon?.descuento ?? 0;
  const total = Math.max(0, montoBase - descuentoCupon + montoUsuarios);
  const mensualBase = useMemo(() => planes?.find((p) => p.tipoPlan === "MENSUAL")?.precioFinal ?? 0, [planes]);

  async function aplicarCupon() {
    if (!codigoCupon.trim()) return;
    setValidandoCupon(true);
    setErrorCupon(null);
    try {
      const { data } = await api.post("/pagos/cupon/validar", { codigo: codigoCupon, tipoPlan: plan });
      setCupon({ codigo: data.codigo, descuento: data.descuento, descripcion: data.descripcion });
    } catch (err: any) {
      setCupon(null);
      setErrorCupon(err?.response?.data?.error || "No se pudo validar el cupón");
    } finally {
      setValidandoCupon(false);
    }
  }

  async function pagar() {
    setError(null);
    if (isRegistration && !registroDatos) {
      // Llegó directo a los planes (ej. desde la página web): primero crea sus datos.
      navigate(`/registro?plan=${plan}`);
      return;
    }
    setProcesando(true);
    try {
      const { data } = await api.post("/checkout/crear", {
        tipoPlan: plan,
        usuariosAdicionales: esPrueba ? 0 : usuariosAdicionales,
        email: isRegistration ? registroDatos?.adminEmail : usuario?.email,
        nombre: isRegistration ? registroDatos?.adminNombre : usuario?.nombre,
        empresaNombre: isRegistration ? registroDatos?.empresaNombre : "",
        password: isRegistration ? registroDatos?.adminPassword : "",
        celular: isRegistration ? registroDatos?.celular : undefined,
        ref: isRegistration ? registroDatos?.ref : undefined,
        isRegistration,
        empresaId: isRegistration ? undefined : empresa?.id,
        ...(cupon ? { cupon: cupon.codigo } : {}),
      });
      if (!data?.checkout?.url) throw new Error("Wompi no devolvió el enlace de pago");
      localStorage.setItem(CLAVE_PENDIENTE, JSON.stringify({ referenciaPago: data.checkout.referenciaPago, tipoPlan: plan, registro: isRegistration }));
      window.location.href = data.checkout.url;
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || "No se pudo abrir el pago. Intenta de nuevo.");
      setProcesando(false);
    }
  }

  async function irAIniciarSesion() {
    if (!isRegistration) {
      // Renovación: se vuelve a cargar la sesión para ver la nueva fecha de vencimiento.
      try {
        const { data } = await api.get("/auth/sesion");
        useSesionStore.getState().setSesion({ token: useSesionStore.getState().token!, usuario: data.usuario, empresa: data.empresa, sucursales: data.sucursales ?? [] });
      } catch {
        /* si falla, igual seguimos */
      }
      navigate("/pos");
      return;
    }
    navigate("/login");
  }

  function volver() {
    if (onBack) onBack();
    else navigate(-1);
  }

  // ---------- Resultado al volver de Wompi ----------
  if (resultado) {
    const r = {
      verificando: { icono: "⏳", titulo: "Confirmando tu pago…", texto: "Estamos esperando la confirmación de Wompi. No cierres esta ventana." },
      aprobado: {
        icono: "🎉",
        titulo: "¡Pago aprobado!",
        texto: isRegistration
          ? "Tu cuenta de CENTRALA ya está lista. Inicia sesión con tu correo y la contraseña que elegiste."
          : "Tu plan quedó renovado. ¡Gracias por seguir con CENTRALA!",
      },
      pendiente: { icono: "🕐", titulo: "Tu pago está en proceso", texto: "Wompi todavía lo está confirmando (pasa con PSE o Nequi). Te avisaremos por correo apenas se apruebe." },
      rechazado: { icono: "⚠️", titulo: "El pago no fue aprobado", texto: "No se hizo ningún cobro. Puedes intentarlo de nuevo con otro medio de pago." },
    }[resultado];
    return (
      <div className="ck">
        <style>{estilos}</style>
        <div className="ck-resultado">
          <div className="ck-resultado-icono">{r.icono}</div>
          <h1>{r.titulo}</h1>
          <p>{r.texto}</p>
          {resultado === "aprobado" && (
            <button type="button" className="ck-pagar" onClick={irAIniciarSesion}>
              {isRegistration ? "Iniciar sesión" : "Volver a CENTRALA"}
            </button>
          )}
          {resultado === "rechazado" && (
            <button type="button" className="ck-pagar" onClick={() => setResultado(null)}>
              Intentar de nuevo
            </button>
          )}
          {resultado === "pendiente" && (
            <button type="button" className="ck-secundario" onClick={() => setResultado(null)}>
              Ver los planes
            </button>
          )}
        </div>
      </div>
    );
  }

  const vencida = !!empresa?.fechaVencimiento && new Date(empresa.fechaVencimiento) <= new Date();
  const diasRestantes = empresa?.fechaVencimiento ? Math.ceil((new Date(empresa.fechaVencimiento).getTime() - Date.now()) / 86400000) : null;

  return (
    <div className="ck">
      <style>{estilos}</style>

      <header className="ck-cabecera">
        <button type="button" className="ck-volver" onClick={volver}>
          <ChevronLeft size={18} /> Volver
        </button>
        <img src={logo} alt="CENTRALA" className="ck-logo" />
        {!isRegistration && vencida ? (
          <button
            type="button"
            className="ck-volver"
            onClick={async () => {
              await electronAPI.setConfig({ token: null, empresaId: null, sucursalId: null });
              logout();
            }}
          >
            Cerrar sesión
          </button>
        ) : (
          <span className="ck-espacio" />
        )}
      </header>

      {isRegistration && (
        <ol className="ck-pasos">
          <li className="hecho">
            <span>
              <Check size={14} />
            </span>
            Tus datos
          </li>
          <li className="activo">
            <span>2</span>Elige tu plan
          </li>
          <li>
            <span>3</span>Pago seguro
          </li>
        </ol>
      )}

      <section className="ck-titulo">
        <h1>
          {isRegistration ? (
            <>
              Elige tu plan y <span className="texto-degradado">empieza hoy</span>
            </>
          ) : (
            <>
              Renueva tu plan de <span className="texto-degradado">CENTRALA</span>
            </>
          )}
        </h1>
        <p>
          {isRegistration
            ? registroDatos
              ? `Hola ${registroDatos.adminNombre.split(" ")[0]}, estás creando la cuenta de ${registroDatos.empresaNombre}. Paga una sola vez por el periodo que elijas: sin renovaciones automáticas.`
              : "Paga una sola vez por el periodo que elijas: sin renovaciones automáticas. Al continuar te pedimos los datos de tu negocio."
            : vencida
            ? "Tu plan venció. Renueva para volver a vender, y no pierdes nada de tu información."
            : diasRestantes !== null
            ? `Te quedan ${diasRestantes} día(s). Si renuevas ahora, el tiempo nuevo se suma al que te queda.`
            : "Elige cuánto tiempo quieres pagar."}
        </p>
      </section>

      {errorCarga && <p className="ck-error">{errorCarga}</p>}
      {!planes && !errorCarga && <p className="ck-cargando">Cargando planes…</p>}

      {planes && (
        <div className="ck-cuerpo">
          <div className="ck-planes">
            {planes.map((p) => {
              const info = INFO[p.tipoPlan];
              const porMes = info.meses > 0 ? p.precioFinal / info.meses : 0;
              const ahorroPct = info.meses > 1 && mensualBase > 0 ? Math.round((1 - porMes / mensualBase) * 100) : 0;
              const on = plan === p.tipoPlan;
              return (
                <button key={p.tipoPlan} type="button" className={`ck-plan ${on ? "on" : ""} ${info.etiqueta ? "destacado" : ""}`} onClick={() => setPlan(p.tipoPlan)}>
                  {info.etiqueta && <span className="ck-etiqueta">{info.etiqueta}</span>}
                  <span className="ck-radio">{on && <Check size={14} />}</span>
                  <span className="ck-plan-nombre">{info.nombre}</span>
                  <span className="ck-plan-precio">{pesos(p.precioFinal)}</span>
                  <span className="ck-plan-detalle">
                    {p.tipoPlan === "TRIAL_5D" ? "Prueba todo durante 5 días" : info.meses === 1 ? "por mes" : `${pesos(porMes)} al mes · ${info.meses} meses`}
                  </span>
                  {ahorroPct > 0 ? (
                    <span className="ck-ahorro">
                      Ahorras {ahorroPct}% · {pesos(p.precio - p.precioFinal > 0 ? p.precio - p.precioFinal : mensualBase * info.meses - p.precioFinal)}
                    </span>
                  ) : (
                    p.tipoPlan === "MENSUAL" && <span className="ck-ahorro vacio">Sin permanencia</span>
                  )}
                </button>
              );
            })}
          </div>

          <aside className="ck-resumen">
            <h2>Tu compra</h2>

            {!esPrueba && (
              <div className="ck-bloque">
                <div className="ck-fila-titulo">
                  <strong>Usuarios adicionales</strong>
                  <small>{pesos(actual?.precioXUsuarioAdicional ?? 0)} c/u · ya incluye 2</small>
                </div>
                <div className="ck-contador">
                  <button type="button" aria-label="Menos" onClick={() => setUsuariosAdicionales((n) => Math.max(0, n - 1))}>
                    <Minus size={16} />
                  </button>
                  <span>{usuariosAdicionales}</span>
                  <button type="button" aria-label="Más" onClick={() => setUsuariosAdicionales((n) => Math.min(100, n + 1))}>
                    <Plus size={16} />
                  </button>
                </div>
              </div>
            )}

            {!esPrueba && (
              <div className="ck-bloque ck-cupon">
                {cupon ? (
                  <div className="ck-cupon-ok">
                    <span>
                      <Sparkles size={15} /> Cupón <b>{cupon.codigo}</b>: {cupon.descripcion}
                    </span>
                    <button
                      type="button"
                      className="ck-enlace"
                      onClick={() => {
                        setCupon(null);
                        setCodigoCupon("");
                      }}
                    >
                      Quitar
                    </button>
                  </div>
                ) : (
                  <div className="ck-cupon-form">
                    <input
                      value={codigoCupon}
                      onChange={(e) => {
                        setCodigoCupon(e.target.value.toUpperCase());
                        setErrorCupon(null);
                      }}
                      onKeyDown={(e) => e.key === "Enter" && aplicarCupon()}
                      placeholder="¿Tienes un cupón?"
                    />
                    <button type="button" className="ck-secundario" onClick={aplicarCupon} disabled={validandoCupon || !codigoCupon.trim()}>
                      {validandoCupon ? "…" : "Aplicar"}
                    </button>
                  </div>
                )}
                {errorCupon && <p className="ck-error-mini">{errorCupon}</p>}
              </div>
            )}

            <div className="ck-lineas">
              <div>
                <span>Plan {INFO[plan as TipoPlan]?.nombre}</span>
                <span>{pesos(montoBase)}</span>
              </div>
              {montoUsuarios > 0 && (
                <div>
                  <span>{usuariosAdicionales} usuario(s) adicional(es)</span>
                  <span>{pesos(montoUsuarios)}</span>
                </div>
              )}
              {descuentoCupon > 0 && (
                <div className="ck-verde">
                  <span>Cupón {cupon?.codigo}</span>
                  <span>−{pesos(descuentoCupon)}</span>
                </div>
              )}
              <div className="ck-total">
                <span>Total</span>
                <span>{pesos(total)}</span>
              </div>
              <small className="ck-nota">Precio final en pesos colombianos. Servicio excluido de IVA.</small>
            </div>

            {error && <p className="ck-error">{error}</p>}

            <button type="button" className="ck-pagar" onClick={pagar} disabled={procesando || total <= 0 || !actual}>
              <Lock size={17} />
              {procesando ? "Abriendo Wompi…" : isRegistration && !registroDatos ? `Continuar con ${INFO[plan as TipoPlan]?.nombre ?? "este plan"}` : `Pagar ${pesos(total)}`}
            </button>
            <div className="ck-medios">
              <ShieldCheck size={16} />
              <span>
                Pago seguro con <b>Wompi</b> · Tarjeta, PSE, Nequi o Bancolombia
              </span>
            </div>

            <ul className="ck-incluye">
              {INCLUYE.map((t) => (
                <li key={t}>
                  <Check size={15} /> {t}
                </li>
              ))}
            </ul>
          </aside>
        </div>
      )}
    </div>
  );
}

const estilos = `
.ck {
  min-height: 100vh;
  padding: 20px 16px 48px;
  font-family: var(--font-body, "Plus Jakarta Sans", system-ui, sans-serif);
  color: #0f172a;
  background:
    radial-gradient(900px 520px at 100% -10%, rgba(47,140,255,.18), transparent 60%),
    radial-gradient(700px 480px at -10% 110%, rgba(47,227,255,.12), transparent 60%),
    linear-gradient(rgba(8,20,51,.035) 1px, transparent 1px) 0 0 / 44px 44px,
    linear-gradient(90deg, rgba(8,20,51,.035) 1px, transparent 1px) 0 0 / 44px 44px,
    #f5f8fd;
}
.ck * { box-sizing: border-box; }
.ck-cabecera { max-width: 1120px; margin: 0 auto 18px; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.ck-logo { width: 44px; height: 44px; border-radius: 12px; background: #fff; padding: 4px; box-shadow: 0 12px 30px -14px rgba(8,20,51,.3); }
.ck-espacio { width: 92px; }
.ck .ck-volver {
  display: inline-flex !important; align-items: center; gap: 4px; background: #fff !important; color: #081433 !important;
  border: 1px solid #e3e8f2 !important; border-radius: 999px !important; padding: 8px 14px !important; font-weight: 600 !important;
  font-size: 14px !important; box-shadow: none !important; min-height: 0 !important; cursor: pointer; transform: none !important;
}
.ck-pasos { list-style: none; display: flex; justify-content: center; gap: 8px; padding: 0; margin: 0 auto 22px; flex-wrap: wrap; }
.ck-pasos li { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; color: #5b6b85; background: rgba(255,255,255,.7); border: 1px solid #e3e8f2; border-radius: 999px; padding: 6px 14px 6px 6px; }
.ck-pasos li span { width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; background: #e3e8f2; color: #5b6b85; font-size: 12px; }
.ck-pasos li.hecho span { background: #16a34a; color: #fff; }
.ck-pasos li.activo { color: #081433; border-color: #c9d6ef; background: #fff; }
.ck-pasos li.activo span { background: linear-gradient(120deg,#1f5bff,#2fe3ff); color: #fff; }
.ck-titulo { text-align: center; max-width: 720px; margin: 0 auto 28px; }
.ck-titulo h1 { font-size: clamp(26px, 4vw, 40px); line-height: 1.12; margin: 0 0 10px; color: #081433; font-weight: 800; letter-spacing: -.02em; }
.ck-titulo p { margin: 0; color: #5b6b85; font-size: 15.5px; line-height: 1.55; }
.ck-cargando { text-align: center; color: #5b6b85; }
.ck-cuerpo { max-width: 1120px; margin: 0 auto; display: grid; grid-template-columns: minmax(0, 1fr) 380px; gap: 22px; align-items: start; }
.ck-planes { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px 14px; padding-top: 10px; }
.ck .ck-plan {
  position: relative; display: flex !important; flex-direction: column; align-items: flex-start; gap: 4px; text-align: left;
  background: #fff !important; color: #0f172a !important; border: 2px solid #e3e8f2 !important; border-radius: 20px !important;
  padding: 22px 20px 18px !important; cursor: pointer; box-shadow: 0 12px 30px -18px rgba(8,20,51,.25) !important;
  transition: border-color .15s, box-shadow .15s, transform .15s; min-height: 0 !important; font-weight: 400 !important; width: 100%; overflow: visible !important;
}
.ck .ck-plan:hover { transform: translateY(-2px) !important; border-color: #c9d6ef !important; filter: none !important; }
.ck .ck-plan.on { border-color: #1f5bff !important; box-shadow: 0 0 0 4px rgba(31,91,255,.12), 0 18px 38px -18px rgba(31,91,255,.5) !important; }
.ck-etiqueta { position: absolute; top: 19px; right: 50px; background: linear-gradient(120deg,#1f5bff,#2f8cff 45%,#2fe3ff); color: #fff; font-size: 11.5px; font-weight: 700; padding: 4px 11px; border-radius: 999px; box-shadow: 0 8px 18px -8px rgba(31,91,255,.8); }
.ck-radio { position: absolute; top: 20px; right: 18px; width: 22px; height: 22px; border-radius: 50%; border: 2px solid #c9d6ef; display: grid; place-items: center; color: #fff; }
.ck-plan.on .ck-radio { background: #1f5bff; border-color: #1f5bff; }
.ck-plan-nombre { font-size: 15px; font-weight: 700; color: #5b6b85; }
.ck-plan-precio { font-size: 32px; font-weight: 800; color: #081433; letter-spacing: -.02em; line-height: 1.1; }
.ck-plan-detalle { font-size: 13.5px; color: #5b6b85; }
.ck-ahorro { margin-top: 8px; font-size: 12.5px; font-weight: 700; color: #15803d; background: #ecfdf3; border-radius: 999px; padding: 4px 10px; }
.ck-ahorro.vacio { background: #f5f8fd; color: #5b6b85; font-weight: 600; }
.ck-resumen { background: #fff; border: 1px solid #e3e8f2; border-radius: 24px; padding: 22px; box-shadow: 0 34px 70px -34px rgba(8,20,51,.4); position: sticky; top: 16px; }
.ck-resumen h2 { margin: 0 0 14px; font-size: 18px; color: #081433; font-weight: 800; }
.ck-bloque { border-bottom: 1px solid #edf1f8; padding: 12px 0; display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.ck-fila-titulo { display: flex; flex-direction: column; gap: 2px; }
.ck-fila-titulo strong { font-size: 14px; }
.ck-fila-titulo small { color: #5b6b85; font-size: 12.5px; }
.ck-contador { display: flex; align-items: center; gap: 6px; }
.ck-contador span { min-width: 26px; text-align: center; font-weight: 700; }
.ck .ck-contador button { width: 32px; height: 32px; min-height: 0 !important; padding: 0 !important; border-radius: 50% !important; background: #f5f8fd !important; color: #081433 !important; border: 1px solid #e3e8f2 !important; box-shadow: none !important; display: grid !important; place-items: center; cursor: pointer; transform: none !important; }
.ck-cupon { flex-direction: column; align-items: stretch; }
.ck-cupon-form { display: flex; gap: 8px; }
.ck-cupon-form input::placeholder { text-transform: none; }
.ck-cupon-form input { flex: 1; min-width: 0; border: 1px solid #e3e8f2; border-radius: 999px; padding: 10px 14px; font-size: 14px; text-transform: uppercase; font-family: inherit; }
.ck-cupon-ok { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 13px; color: #15803d; }
.ck-cupon-ok span { display: inline-flex; align-items: center; gap: 5px; }
.ck .ck-enlace { background: none !important; border: none !important; color: #1f5bff !important; box-shadow: none !important; padding: 0 !important; min-height: 0 !important; font-weight: 600 !important; cursor: pointer; }
.ck-error-mini { color: #b91c1c; font-size: 12.5px; margin: 6px 0 0; }
.ck-lineas { padding: 12px 0 6px; display: flex; flex-direction: column; gap: 8px; font-size: 14px; color: #3d4b66; }
.ck-lineas > div { display: flex; justify-content: space-between; gap: 10px; }
.ck-verde { color: #15803d; }
.ck-total { border-top: 1px solid #edf1f8; padding-top: 12px; font-size: 20px; font-weight: 800; color: #081433; }
.ck-nota { color: #8a97ad; font-size: 12px; }
.ck .ck-pagar {
  width: 100%; margin-top: 14px; display: inline-flex !important; align-items: center; justify-content: center; gap: 8px;
  background: linear-gradient(120deg,#1f5bff 0%,#2f8cff 45%,#2fe3ff 100%) !important; color: #fff !important; border: none !important;
  border-radius: 999px !important; padding: 15px 20px !important; font-size: 16.5px !important; font-weight: 800 !important;
  box-shadow: 0 14px 28px -10px rgba(31,91,255,.75) !important; cursor: pointer; text-transform: none !important;
}
.ck .ck-pagar:hover:not(:disabled) { filter: brightness(1.06); transform: translateY(-2px); }
.ck .ck-pagar:disabled { opacity: .55; cursor: not-allowed; }
.ck .ck-secundario { background: #fff !important; color: #081433 !important; border: 1px solid #e3e8f2 !important; border-radius: 999px !important; padding: 10px 16px !important; font-weight: 700 !important; box-shadow: none !important; cursor: pointer; min-height: 0 !important; }
.ck-medios { margin-top: 10px; display: block; font-size: 12.5px; color: #5b6b85; text-align: center; }
.ck-medios svg { color: #16a34a; display: inline-block; vertical-align: -3px; margin-right: 4px; }
.ck-medios span, .ck-medios b { display: inline !important; }
.ck-incluye { list-style: none; padding: 14px 0 0; margin: 14px 0 0; border-top: 1px solid #edf1f8; display: flex; flex-direction: column; gap: 7px; font-size: 13.5px; color: #3d4b66; }
.ck-incluye li { display: flex; gap: 8px; align-items: flex-start; }
.ck-incluye svg { color: #1f5bff; flex-shrink: 0; margin-top: 2px; }
.ck-error { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; border-radius: 12px; padding: 10px 12px; font-size: 13.5px; margin: 10px 0 0; }
.ck-resultado { max-width: 480px; margin: 12vh auto 0; background: #fff; border: 1px solid #e3e8f2; border-radius: 24px; padding: 36px 28px; text-align: center; box-shadow: 0 34px 70px -24px rgba(8,20,51,.4); }
.ck-resultado-icono { font-size: 52px; margin-bottom: 8px; }
.ck-resultado h1 { margin: 0 0 8px; font-size: 26px; color: #081433; font-weight: 800; }
.ck-resultado p { color: #5b6b85; line-height: 1.55; margin: 0 0 8px; }
@media (max-width: 900px) {
  .ck-cuerpo { grid-template-columns: 1fr; }
  .ck-resumen { position: static; }
}
@media (max-width: 520px) {
  .ck-planes { grid-template-columns: 1fr; }
  .ck .ck-plan { padding: 18px 16px 14px !important; }
  .ck-plan-precio { font-size: 28px; }
  .ck-espacio { width: 0; }
}
`;
