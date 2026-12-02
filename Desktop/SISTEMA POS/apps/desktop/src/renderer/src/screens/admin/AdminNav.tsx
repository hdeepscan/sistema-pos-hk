import { useCallback, useEffect, useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { Bell, BellRing, X } from "lucide-react";
import { api } from "../../lib/api";
import { useEventoSocket } from "../../lib/socket";
import { activarPush, pushActivo, pushDisponible } from "../../lib/push";
import { sonarMensaje } from "../../lib/mensajes-avisos";
import { estilosPanel } from "./estilosPanel";

// Navegación del panel de CENTRALA + avisos emergentes para el dueño (soporte, errores) y el
// botón para activar las notificaciones push en este navegador.

const ENLACES: [string, string][] = [
  ["/centrala-admin", "Clientes"],
  ["/centrala-admin/alertas", "Alertas"],
  ["/centrala-admin/soporte", "Soporte"],
  ["/centrala-admin/metricas", "Métricas"],
  ["/centrala-admin/riesgo", "En riesgo"],
  ["/centrala-admin/planes", "Planes y cupones"],
  ["/centrala-admin/anuncios", "Anuncios"],
  ["/centrala-admin/contador", "Reporte contador"],
  ["/centrala-admin/facturacion", "Facturación electrónica"],
];

interface Aviso {
  clave: string;
  titulo: string;
  cuerpo: string;
  url: string | null;
}

export function AdminNav() {
  const navigate = useNavigate();
  const [sinLeer, setSinLeer] = useState(0);
  const [alertas, setAlertas] = useState(0);
  const [push, setPush] = useState<"activo" | "inactivo" | "no-disponible">("no-disponible");
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const [errorPush, setErrorPush] = useState<string | null>(null);

  const contar = useCallback(() => {
    api.get("/admin/soporte").then(({ data }) => setSinLeer(data.reduce((a: number, c: any) => a + (c.noLeidos ?? 0), 0))).catch(() => {});
    api.get("/admin/alertas").then(({ data }) => setAlertas(data.alertas.filter((a: any) => a.nivel !== "baja").length)).catch(() => {});
  }, []);

  useEffect(() => {
    contar();
    if (pushDisponible()) pushActivo().then((a) => setPush(a ? "activo" : "inactivo"));
    const t = setInterval(contar, 60_000);
    return () => clearInterval(t);
  }, [contar]);

  const mostrar = useCallback((titulo: string, cuerpo: string, url: string | null) => {
    const clave = `${Date.now()}-${Math.random()}`;
    setAvisos((a) => [...a.slice(-3), { clave, titulo, cuerpo, url }]);
    setTimeout(() => setAvisos((a) => a.filter((x) => x.clave !== clave)), 9000);
    sonarMensaje();
  }, []);

  useEventoSocket(
    "plataforma:aviso",
    useCallback(
      (d: { titulo: string; cuerpo: string; url: string | null }) => {
        mostrar(d.titulo, d.cuerpo, d.url);
        contar();
      },
      [mostrar, contar]
    )
  );

  return (
    <>
      <nav className="ap-nav">
        {ENLACES.map(([ruta, nombre]) => (
          <NavLink key={ruta} to={ruta} end={ruta === "/centrala-admin"} className={({ isActive }) => `ap-nav-enlace ${isActive ? "on" : ""}`}>
            {nombre}
            {ruta.endsWith("/soporte") && sinLeer > 0 && <span className="ap-insignia">{sinLeer}</span>}
            {ruta.endsWith("/alertas") && alertas > 0 && <span className="ap-insignia">{alertas}</span>}
          </NavLink>
        ))}
        {push !== "no-disponible" && (
          <button
            type="button"
            className={`ap-push ${push === "activo" ? "on" : ""}`}
            title={push === "activo" ? "Notificaciones activas en este navegador" : "Activar notificaciones en este navegador"}
            onClick={async () => {
              if (push === "activo") return;
              const e = await activarPush();
              setErrorPush(e);
              if (!e) setPush("activo");
            }}
          >
            {push === "activo" ? <BellRing size={16} /> : <Bell size={16} />}
            {push === "activo" ? "Notificaciones activas" : "Activar notificaciones"}
          </button>
        )}
      </nav>
      {errorPush && <p className="ap-error">{errorPush}</p>}

      {avisos.length > 0 && (
        <div className="ap-avisos">
          {avisos.map((a) => (
            <div
              key={a.clave}
              className="ap-aviso"
              onClick={() => {
                if (a.url) navigate(a.url.replace(/^#/, ""));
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
      )}
    </>
  );
}

/** Contenedor común de las páginas del panel. */
export function AdminPagina({ titulo, descripcion, acciones, children }: { titulo: string; descripcion?: string; acciones?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="ap">
      <style>{estilosPanel}</style>
      <AdminNav />
      <div className="ap-cabecera">
        <div>
          <h2>{titulo}</h2>
          {descripcion && <p>{descripcion}</p>}
        </div>
        {acciones && <div className="ap-acciones">{acciones}</div>}
      </div>
      {children}
    </div>
  );
}

export const pesos = (n: number) => `$${Math.round(n || 0).toLocaleString("es-CO")}`;
export const fechaCorta = (f?: string | null) =>
  f ? new Date(f).toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric" }) : "—";
export const fechaHora = (f?: string | null) =>
  f ? new Date(f).toLocaleString("es-CO", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—";
