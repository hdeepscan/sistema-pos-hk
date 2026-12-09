import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ArrowRight, BarChart3, HelpCircle, Send, Sparkles, X } from "lucide-react";
import { api } from "../lib/api";
import { mensajeError } from "../lib/errores";

type Modo = "ayuda" | "negocio";
interface Mensaje {
  rol: "usuario" | "asistente";
  texto: string;
  error?: boolean;
}
interface Estado {
  ayuda: { activa: boolean; restantes: number; limite: number };
  negocio: { activa: boolean; permitido: boolean; restantes: number; limite: number };
}

const SUGERENCIAS: Record<Modo, string[]> = {
  ayuda: ["¿Cómo creo un producto con variantes?", "¿Cómo cierro la caja?", "¿Cómo concilio el extracto del banco?", "¿Cómo registro un abono de un cliente?"],
  negocio: ["¿Cuánto vendí esta semana comparado con la pasada?", "¿Qué productos se me están acabando?", "¿Quién me debe más?", "¿Qué día y a qué hora vendo más?"],
};

// En escanear la cámara ocupa la pantalla. En el POS sale solo el ícono, para no estorbar.
// Pantallas a las que el asistente puede llevar (igual que la lista del servidor).
const PANTALLAS: Record<string, string> = {
  "/pos": "Punto de venta", "/ventas": "Ventas", "/caja": "Caja", "/notificaciones": "Notificaciones",
  "/productos": "Productos", "/escanear": "Escanear y cargar", "/colecciones": "Colecciones", "/clientes": "Clientes",
  "/creditos": "Créditos", "/mensajes": "Mensajes", "/facturacion": "Factura electrónica", "/cotizaciones": "Cotizaciones",
  "/proveedores": "Proveedores", "/calendario": "Calendario", "/administracion": "Administración", "/nomina": "Nómina",
  "/gastos": "Gastos y costos", "/contabilidad": "Contabilidad", "/conciliacion": "Conciliación",
  "/cuentas-bancarias": "Cuentas bancarias", "/reportes": "Reportes", "/usuarios": "Usuarios", "/auditoria": "Auditoría",
  "/configuracion": "Configuración", "/plantilla-recibo": "Plantilla del recibo", "/backups": "Copias de seguridad",
  "/shopify": "Shopify", "/meta-ads": "Meta Ads", "/perfil": "Mi perfil", "/suscripcion": "Mi plan",
};
const sinTildes = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

// La IA a veces escribe mal la ruta: se corrige por la ruta o por el nombre de la pantalla.
function rutaValida(ruta: string, nombre: string): string | null {
  const r = ruta.trim().toLowerCase().replace(/^#/, "").replace(/\/+$/, "") || "/";
  if (PANTALLAS[r]) return r;
  const n = sinTildes(nombre);
  for (const [k, v] of Object.entries(PANTALLAS)) if (sinTildes(v) === n) return k;
  for (const [k, v] of Object.entries(PANTALLAS)) if (n.includes(sinTildes(v)) || sinTildes(v).includes(n)) return k;
  return null;
}

const OCULTO_EN = ["/escanear"];
const CLAVE_GUARDADO = "centrala-asistente";

function leerGuardado(): Record<Modo, Mensaje[]> {
  try {
    const crudo = sessionStorage.getItem(CLAVE_GUARDADO);
    if (crudo) {
      const d = JSON.parse(crudo);
      if (Array.isArray(d?.ayuda) && Array.isArray(d?.negocio)) return d;
    }
  } catch {
    /* sin almacenamiento */
  }
  return { ayuda: [], negocio: [] };
}

// Convierte **negrita** en <strong>.
function enLinea(texto: string): ReactNode[] {
  return texto.split(/(\*\*[^*]+\*\*)/g).map((parte, i) =>
    parte.startsWith("**") && parte.endsWith("**") && parte.length > 4 ? <strong key={i}>{parte.slice(2, -2)}</strong> : <Fragment key={i}>{parte}</Fragment>
  );
}

function Respuesta({ texto, onIr }: { texto: string; onIr: (ruta: string) => void }) {
  const enlaces: { ruta: string; nombre: string }[] = [];
  const limpio = texto.replace(/\[\[\s*(#?\/?[a-z0-9/_-]*)\s*\|\s*([^\]]{1,40}?)\s*\]\]/gi, (_, ruta: string, nombre: string) => {
    const destino = rutaValida(ruta, nombre);
    if (destino && !enlaces.some((e) => e.ruta === destino)) enlaces.push({ ruta: destino, nombre });
    return `**${nombre}**`;
  });
  // Una línea que solo tenía el enlace no se repite: ya sale como botón.
  const lineas = limpio.split("\n").filter((l) => !/^\s*(\*\*[^*]+\*\*\s*)+$/.test(l) || !enlaces.some((e) => l.includes(`**${e.nombre}**`)));
  return (
    <>
      {lineas.map((l, i) => {
        const t = l.trim();
        if (!t) return <div key={i} className="asis-espacio" />;
        const num = t.match(/^(\d+)[.)]\s+(.*)$/);
        if (num) return <div key={i} className="asis-item"><span className="asis-num">{num[1]}</span><span>{enLinea(num[2])}</span></div>;
        const vineta = t.match(/^[-*•]\s+(.*)$/);
        if (vineta) return <div key={i} className="asis-item"><span className="asis-punto" /><span>{enLinea(vineta[1])}</span></div>;
        return <p key={i}>{enLinea(t)}</p>;
      })}
      {enlaces.length > 0 && (
        <div className="asis-enlaces">
          {enlaces.map((e) => (
            <button key={e.ruta} type="button" className="asis-enlace" onClick={() => onIr(e.ruta)}>
              Ir a {e.nombre} <ArrowRight size={14} />
            </button>
          ))}
        </div>
      )}
    </>
  );
}

export function Asistente() {
  const location = useLocation();
  const navigate = useNavigate();
  const [abierto, setAbierto] = useState(false);
  const [modo, setModo] = useState<Modo>("ayuda");
  const [conversaciones, setConversaciones] = useState<Record<Modo, Mensaje[]>>(leerGuardado);
  const [texto, setTexto] = useState("");
  const [pensando, setPensando] = useState(false);
  const [estado, setEstado] = useState<Estado | null>(null);
  const refLista = useRef<HTMLDivElement>(null);
  const refEntrada = useRef<HTMLTextAreaElement>(null);

  const mensajes = conversaciones[modo];

  useEffect(() => {
    try {
      sessionStorage.setItem(CLAVE_GUARDADO, JSON.stringify(conversaciones));
    } catch {
      /* sin almacenamiento */
    }
  }, [conversaciones]);

  useEffect(() => {
    if (!abierto) return;
    api.get<Estado>("/asistente/estado").then(({ data }) => setEstado(data)).catch(() => {});
    setTimeout(() => refEntrada.current?.focus(), 50);
  }, [abierto]);

  useEffect(() => {
    refLista.current?.scrollTo({ top: refLista.current.scrollHeight, behavior: "smooth" });
  }, [mensajes, pensando, modo]);

  useEffect(() => {
    if (!abierto) return;
    const alTeclear = (e: KeyboardEvent) => e.key === "Escape" && setAbierto(false);
    window.addEventListener("keydown", alTeclear);
    return () => window.removeEventListener("keydown", alTeclear);
  }, [abierto]);

  if (OCULTO_EN.includes(location.pathname)) return null;

  const infoModo = estado?.[modo];
  const negocioBloqueado = modo === "negocio" && estado && (!estado.negocio.permitido || !estado.negocio.activa);
  const ayudaInactiva = modo === "ayuda" && estado && !estado.ayuda.activa;
  const sinCupo = !!infoModo && infoModo.restantes <= 0;
  const deshabilitado = pensando || !!negocioBloqueado || !!ayudaInactiva || sinCupo;

  async function enviar(pregunta?: string) {
    const contenido = (pregunta ?? texto).trim();
    if (!contenido || deshabilitado) return;
    const modoActual = modo;
    const nuevos: Mensaje[] = [...conversaciones[modoActual], { rol: "usuario", texto: contenido }];
    setConversaciones((c) => ({ ...c, [modoActual]: nuevos }));
    setTexto("");
    setPensando(true);
    try {
      const { data } = await api.post<{ respuesta: string; restantes: number }>("/asistente/preguntar", {
        modo: modoActual,
        pantalla: location.pathname,
        mensajes: nuevos.filter((m) => !m.error).map(({ rol, texto }) => ({ rol, texto })),
      });
      setConversaciones((c) => ({ ...c, [modoActual]: [...c[modoActual], { rol: "asistente", texto: data.respuesta }] }));
      setEstado((e) => (e ? { ...e, [modoActual]: { ...e[modoActual], restantes: data.restantes } } : e));
    } catch (err) {
      setConversaciones((c) => ({
        ...c,
        [modoActual]: [...c[modoActual], { rol: "asistente", texto: mensajeError(err, "No pude responder. Intenta de nuevo."), error: true }],
      }));
    } finally {
      setPensando(false);
      setTimeout(() => refEntrada.current?.focus(), 30);
    }
  }

  function irA(ruta: string) {
    // Se cierra el chat para que se vea la pantalla (también si ya estabas en ella).
    setAbierto(false);
    if (location.pathname !== ruta) navigate(ruta);
  }

  return (
    <>
      {!abierto && (
        <button type="button" className={`asis-burbuja${location.pathname === "/pos" ? " compacta" : ""}`} onClick={() => setAbierto(true)} aria-label="Abrir asistente" title="Asistente CENTRALA">
          <Sparkles size={22} />
          <span className="asis-burbuja-texto">Asistente</span>
        </button>
      )}

      {abierto && (
        <section className="asis-panel" role="dialog" aria-label="Asistente de CENTRALA">
          <header className="asis-cabecera">
            <div className="asis-titulo">
              <span className="asis-logo"><Sparkles size={18} /></span>
              <div>
                <strong>Asistente CENTRALA</strong>
                <small>{modo === "ayuda" ? "Te explico cómo usar CENTRALA" : "Pregúntame por tu negocio"}</small>
              </div>
            </div>
            <button type="button" className="asis-cerrar" onClick={() => setAbierto(false)} aria-label="Cerrar">
              <X size={18} />
            </button>
          </header>

          <div className="asis-pestanas" role="tablist">
            <button type="button" role="tab" aria-selected={modo === "ayuda"} className={`asis-pestana${modo === "ayuda" ? " activa" : ""}`} onClick={() => setModo("ayuda")}>
              <HelpCircle size={15} /> Ayuda
            </button>
            <button type="button" role="tab" aria-selected={modo === "negocio"} className={`asis-pestana${modo === "negocio" ? " activa" : ""}`} onClick={() => setModo("negocio")}>
              <BarChart3 size={15} /> Mi negocio
            </button>
          </div>

          <div className="asis-lista" ref={refLista}>
            {mensajes.length === 0 && (
              <div className="asis-bienvenida">
                <p>
                  {modo === "ayuda"
                    ? "Hola 👋 Pregúntame cómo hacer cualquier cosa en CENTRALA."
                    : "Hola 👋 Pregúntame por tus ventas, inventario, clientes, créditos o gastos. Uso tus datos reales, solo para consultar."}
                </p>
                {negocioBloqueado ? (
                  <div className="asis-aviso">
                    {!estado!.negocio.permitido
                      ? "Tu usuario no tiene permiso para ver los datos del negocio. Pídeselo al administrador."
                      : "Esta parte todavía no está activada. Mientras tanto puedes usar la pestaña Ayuda."}
                  </div>
                ) : ayudaInactiva ? (
                  <div className="asis-aviso">La ayuda todavía no está activada.</div>
                ) : (
                  <div className="asis-sugerencias">
                    {SUGERENCIAS[modo].map((s) => (
                      <button key={s} type="button" className="asis-sugerencia" onClick={() => void enviar(s)}>
                        {s}
                      </button>
                    ))}
                  </div>
                )}
                {modo === "ayuda" && <small className="asis-privacidad">En Ayuda no se envían datos de tu negocio.</small>}
              </div>
            )}

            {mensajes.map((m, i) => (
              <div key={i} className={`asis-msg ${m.rol}${m.error ? " error" : ""}`}>
                {m.rol === "asistente" ? <Respuesta texto={m.texto} onIr={irA} /> : <p>{m.texto}</p>}
              </div>
            ))}

            {pensando && (
              <div className="asis-msg asistente asis-pensando" aria-label="Pensando">
                <span /><span /><span />
                {modo === "negocio" && <em>Revisando tus datos…</em>}
              </div>
            )}
          </div>

          <form
            className="asis-entrada"
            onSubmit={(e) => {
              e.preventDefault();
              void enviar();
            }}
          >
            <textarea
              ref={refEntrada}
              value={texto}
              rows={1}
              maxLength={1500}
              placeholder={sinCupo ? "Ya usaste las preguntas de hoy" : "Escribe tu pregunta…"}
              disabled={!!negocioBloqueado || !!ayudaInactiva || sinCupo}
              onChange={(e) => setTexto(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void enviar();
                }
              }}
            />
            <button type="submit" className="asis-enviar" disabled={deshabilitado || !texto.trim()} aria-label="Enviar">
              <Send size={17} />
            </button>
          </form>
          <footer className="asis-pie">
            {infoModo ? `${infoModo.restantes} de ${infoModo.limite} preguntas disponibles hoy` : " "}
            {mensajes.length > 0 && (
              <button type="button" className="asis-limpiar" onClick={() => setConversaciones((c) => ({ ...c, [modo]: [] }))}>
                Nueva conversación
              </button>
            )}
          </footer>
        </section>
      )}
    </>
  );
}
