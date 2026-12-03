import { useCallback, useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  BarChart3,
  Bell,
  BellRing,
  FileSpreadsheet,
  Home,
  LifeBuoy,
  LogOut,
  Megaphone,
  Menu,
  Receipt,
  Store,
  Tag,
  TrendingDown,
  Users,
  X,
} from "lucide-react";
import { api } from "../../lib/api";
import { useEventoSocket } from "../../lib/socket";
import { activarPush, pushActivo, pushDisponible } from "../../lib/push";
import { useSesionStore } from "../../lib/store";
import { electronAPI } from "../../lib/electron-api";
import { estilosPanel } from "./estilosPanel";
import logo from "../../assets/CENTRALA.pdf.png";

// Armazón del panel de CENTRALA: menú lateral por secciones (en celular, un botón ☰), contadores
// de soporte y alertas, notificaciones push, ir al negocio propio y cerrar sesión.

type Enlace = { ruta: string; nombre: string; icono: React.ReactNode; contador?: "soporte" | "alertas" };
const SECCIONES: { titulo: string | null; enlaces: Enlace[] }[] = [
  { titulo: null, enlaces: [{ ruta: "/centrala-admin", nombre: "Inicio", icono: <Home size={18} /> }] },
  {
    titulo: "Clientes",
    enlaces: [
      { ruta: "/centrala-admin/clientes", nombre: "Clientes", icono: <Users size={18} /> },
      { ruta: "/centrala-admin/riesgo", nombre: "En riesgo", icono: <TrendingDown size={18} /> },
    ],
  },
  {
    titulo: "Comunicación",
    enlaces: [
      { ruta: "/centrala-admin/soporte", nombre: "Soporte", icono: <LifeBuoy size={18} />, contador: "soporte" },
      { ruta: "/centrala-admin/anuncios", nombre: "Anuncios", icono: <Megaphone size={18} /> },
    ],
  },
  {
    titulo: "Ingresos",
    enlaces: [
      { ruta: "/centrala-admin/planes", nombre: "Planes y cupones", icono: <Tag size={18} /> },
      { ruta: "/centrala-admin/contador", nombre: "Reporte contador", icono: <FileSpreadsheet size={18} /> },
      { ruta: "/centrala-admin/facturacion", nombre: "Facturación electrónica", icono: <Receipt size={18} /> },
    ],
  },
  {
    titulo: "Análisis",
    enlaces: [
      { ruta: "/centrala-admin/metricas", nombre: "Métricas", icono: <BarChart3 size={18} /> },
      { ruta: "/centrala-admin/alertas", nombre: "Alertas", icono: <AlertTriangle size={18} />, contador: "alertas" },
    ],
  },
];

export function AdminLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const { usuario, logout } = useSesionStore();
  const [menuAbierto, setMenuAbierto] = useState(false);
  const [contadores, setContadores] = useState({ soporte: 0, alertas: 0 });
  const [push, setPush] = useState<"activo" | "inactivo" | "no-disponible">("no-disponible");
  const [errorPush, setErrorPush] = useState<string | null>(null);

  const contar = useCallback(() => {
    api.get("/admin/soporte").then(({ data }) => setContadores((c) => ({ ...c, soporte: data.reduce((a: number, x: any) => a + (x.noLeidos ?? 0), 0) }))).catch(() => {});
    api.get("/admin/alertas").then(({ data }) => setContadores((c) => ({ ...c, alertas: data.alertas.filter((a: any) => a.nivel !== "baja").length }))).catch(() => {});
  }, []);

  useEffect(() => {
    if (pushDisponible()) pushActivo().then((a) => setPush(a ? "activo" : "inactivo"));
    const t = setInterval(contar, 60_000);
    return () => clearInterval(t);
  }, [contar]);

  // Al cambiar de página se cierra el menú del celular y se refrescan los contadores.
  useEffect(() => {
    setMenuAbierto(false);
    contar();
  }, [location.pathname, contar]);

  useEventoSocket("plataforma:aviso", useCallback(() => contar(), [contar]));

  async function cerrarSesion() {
    await electronAPI.setConfig({ token: null, empresaId: null });
    logout();
    navigate("/login");
  }

  const menu = (
    <>
      <div className="adm-marca">
        <img src={logo} alt="" />
        <div>
          <strong>CENTRALA</strong>
          <span>Panel del dueño</span>
        </div>
      </div>
      <nav className="adm-menu">
        {SECCIONES.map((s, i) => (
          <div key={i} className="adm-seccion">
            {s.titulo && <div className="adm-seccion-titulo">{s.titulo}</div>}
            {s.enlaces.map((e) => {
              const n = e.contador ? contadores[e.contador] : 0;
              return (
                <NavLink key={e.ruta} to={e.ruta} end={e.ruta === "/centrala-admin"} className={({ isActive }) => `adm-enlace ${isActive ? "on" : ""}`}>
                  {e.icono}
                  <span>{e.nombre}</span>
                  {n > 0 && <span className="ap-insignia">{n}</span>}
                </NavLink>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="adm-pie">
        {push !== "no-disponible" && (
          <button
            type="button"
            className={`adm-pie-boton ${push === "activo" ? "ok" : ""}`}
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
        {errorPush && <p className="adm-pie-error">{errorPush}</p>}
        <button type="button" className="adm-pie-boton" onClick={() => navigate("/pos")}>
          <Store size={16} /> Ir a mi negocio
        </button>
        <button type="button" className="adm-pie-boton" onClick={cerrarSesion}>
          <LogOut size={16} /> Cerrar sesión
        </button>
        {usuario && <div className="adm-usuario">{usuario.nombre}</div>}
      </div>
    </>
  );

  return (
    <div className="adm-shell">
      <style>{estilosPanel}</style>
      <aside className="adm-lateral">{menu}</aside>

      {/* Celular: barra superior con botón de menú */}
      <header className="adm-barra-movil">
        <button type="button" onClick={() => setMenuAbierto(true)} aria-label="Abrir menú">
          <Menu size={22} />
          {contadores.soporte + contadores.alertas > 0 && <span className="ap-insignia">{contadores.soporte + contadores.alertas}</span>}
        </button>
        <strong>CENTRALA · Panel</strong>
      </header>
      {menuAbierto && (
        <div className="adm-movil-fondo" onClick={() => setMenuAbierto(false)}>
          <aside className="adm-lateral adm-lateral-movil" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="adm-cerrar-menu" onClick={() => setMenuAbierto(false)} aria-label="Cerrar menú">
              <X size={20} />
            </button>
            {menu}
          </aside>
        </div>
      )}

      <main className="adm-contenido" data-clarity-mask="true">
        <Outlet />
      </main>
    </div>
  );
}

/** Contenedor común de las páginas del panel (título, descripción y acciones). */
export function AdminPagina({ titulo, descripcion, acciones, children }: { titulo: string; descripcion?: string; acciones?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="ap">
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
