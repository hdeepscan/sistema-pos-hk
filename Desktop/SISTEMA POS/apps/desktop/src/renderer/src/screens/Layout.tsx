import type { PropsWithChildren } from "react";
import { useCallback, useEffect, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { useSesionStore, usePermiso, useTemaStore } from "../lib/store";
import { useMensajeNuevo, usePedidoShopify } from "../lib/socket";
import { api } from "../lib/api";
import { reproducir } from "../lib/sonidos";
import type { PedidoShopifyEvent } from "@sistema-pos/shared";
import logo from "../assets/CENTRALA.pdf.png";
import { electronAPI } from "../lib/electron-api";
import { ThemeToggle } from "../components/ThemeToggle";
import { InstalarAppBanner } from "../components/InstalarAppBanner";
import { ToastContainer } from "../components/ToastContainer";
import { AvisosMensajes } from "../components/AvisosMensajes";
import { BotonSoporte } from "../components/soporte/SoporteCliente";
import { AnunciosBanner } from "../components/AnunciosBanner";
import { renovarPushSiHayPermiso } from "../lib/push";
import { SubscriptionCard } from "../components/SubscriptionCard";
import { SubscriptionGuard } from "../components/SubscriptionGuard";
import {
  ShoppingCart,
  ReceiptText,
  Wallet,
  Bell,
  Package,
  Layers,
  Users,
  CreditCard,
  FileText,
  Truck,
  TrendingDown,
  Landmark,
  Calendar,
  BarChart3,
  UserCog,
  History,
  Settings,
  Printer,
  DatabaseBackup,
  ShoppingBag,
  Megaphone,
  BookOpen,
  LogOut,
  LineChart,
  MessageCircle,
  Menu,
  X,
  Monitor,
  Briefcase,
  ChevronDown,
  Users as UsersIcon,
} from "lucide-react";

const INTERVALO_CREDITOS_MS = 5 * 60 * 1000;

interface LayoutProps extends PropsWithChildren {
  isMobile?: boolean;
  setIsMobile?: (value: boolean | null) => void;
}

export default function Layout({ children, isMobile = false, setIsMobile }: LayoutProps) {
  const { empresa, sucursales, sucursalActivaId, usuario, logout } = useSesionStore();
  // Si ya había dado permiso de notificaciones, se mantiene la suscripción al día.
  useEffect(() => {
    void renovarPushSiHayPermiso();
  }, []);
  const [mostrarMenuVistaToggle, setMostrarMenuVistaToggle] = useState(false);
  const puedeVerCreditos = usePermiso("creditos.administrar");
  const puedeAdministrarUsuarios = usePermiso("usuarios.administrar");
  const puedeVerVentas = usePermiso("ventas.ver");
  const puedeAdministrarProductos = usePermiso("productos.administrar");
  const puedeAdministrarClientes = usePermiso("clientes.administrar");
  const puedeAdministrarGastos = usePermiso("gastos.administrar");
  const puedeVerReportes = usePermiso("reportes.ver");
  const puedeAdministrarConfiguracion = usePermiso("configuracion.administrar");
  const puedeVerContabilidad = usePermiso("contabilidad.ver");
  const puedeAtenderMensajes = usePermiso("mensajes.atender");
  const puedeVerVentasFE = usePermiso("ventas.ver");
  const puedeNomina = usePermiso("nomina.administrar");
  // El grupo Administración queda abierto si se está en una de sus pantallas.
  const rutaActual = typeof window !== "undefined" ? window.location.hash : "";
  const [adminAbierto, setAdminAbierto] = useState(() =>
    /#\/(administracion|nomina|gastos|contabilidad|cuentas-bancarias)/.test(rutaActual)
  );
  const [mensajesNoLeidos, setMensajesNoLeidos] = useState(0);
  const sucursalActiva = sucursales.find((s) => s.id === sucursalActivaId);
  const [alertas, setAlertas] = useState<(PedidoShopifyEvent & { toastId: string })[]>([]);
  const [creditosVencidos, setCreditosVencidos] = useState(0);
  const [alertaCreditosOculta, setAlertaCreditosOculta] = useState(false);
  const [alertasCobro, setAlertasCobro] = useState(0);
  const [eventosHoy, setEventosHoy] = useState(0);
  const [pedidosPendientes, setPedidosPendientes] = useState(0);
  const [shopDomain, setShopDomain] = useState<string | null>(null);
  const [update, setUpdate] = useState<{ estado: string; version?: string; porcentaje?: number } | null>(null);
  const [diasRestantes, setDiasRestantes] = useState<number | null>(null);
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => {
    if (/^\/(administracion|nomina|gastos|contabilidad|cuentas-bancarias)/.test(location.pathname)) setAdminAbierto(true);
  }, [location.pathname]);
  // Celular: el mismo menú lateral se abre como cajón desde la izquierda.
  const [menuAbierto, setMenuAbierto] = useState(false);

  useEffect(() => {
    setMenuAbierto(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!isMobile || !menuAbierto) return;
    const cerrarConEsc = (e: KeyboardEvent) => e.key === "Escape" && setMenuAbierto(false);
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", cerrarConEsc);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", cerrarConEsc);
    };
  }, [isMobile, menuAbierto]);

  // Calcular días restantes de suscripción
  useEffect(() => {
    if (empresa?.fechaVencimiento) {
      const hoy = new Date();
      const vencimiento = new Date(empresa.fechaVencimiento);
      const diferencia = Math.ceil(
        (vencimiento.getTime() - hoy.getTime()) / (1000 * 60 * 60 * 24)
      );
      setDiasRestantes(diferencia);
    }
  }, [empresa?.fechaVencimiento]);

  useEffect(() => {
    api
      .get("/shopify/config")
      .then(({ data }) => setShopDomain(data.conectado ? data.shopDomain : null))
      .catch(() => setShopDomain(null));
  }, []);

  const cargarPendientesShopify = useCallback(() => {
    api
      .get<{ pendientes: number }>("/pedidos-shopify/resumen")
      .then(({ data }) => setPedidosPendientes(data.pendientes))
      .catch(() => {});
  }, []);

  // Conversaciones con mensajes sin leer (Messenger, Instagram, WhatsApp).
  const cargarMensajesNoLeidos = useCallback(() => {
    if (!puedeAtenderMensajes) return;
    api
      .get<{ total: number }>("/mensajeria/resumen")
      .then(({ data }) => setMensajesNoLeidos(data.total))
      .catch(() => {});
  }, [puedeAtenderMensajes]);

  useEffect(() => {
    cargarMensajesNoLeidos();
    const timer = setInterval(cargarMensajesNoLeidos, INTERVALO_CREDITOS_MS);
    return () => clearInterval(timer);
  }, [cargarMensajesNoLeidos]);

  useMensajeNuevo(useCallback(() => cargarMensajesNoLeidos(), [cargarMensajesNoLeidos]));

  useEffect(() => {
    cargarPendientesShopify();
    const timer = setInterval(cargarPendientesShopify, INTERVALO_CREDITOS_MS);
    return () => clearInterval(timer);
  }, [cargarPendientesShopify]);

  usePedidoShopify(
    useCallback(
      (evt: PedidoShopifyEvent) => {
        void reproducir("pedido_shopify");
        setAlertas((prev) => [...prev, { ...evt, toastId: `${evt.ordenId}-${Date.now()}` }]);
        cargarPendientesShopify();
      },
      [cargarPendientesShopify]
    )
  );

  useEffect(() => {
    if (!puedeVerCreditos) return;
    let activo = true;
    const cargar = () => {
      api
        .get<{ vencidos: number }>("/creditos/resumen")
        .then(({ data }) => {
          if (!activo) return;
          setCreditosVencidos((anterior) => {
            if (data.vencidos > anterior) void reproducir("credito_vencido");
            return data.vencidos;
          });
        })
        .catch(() => {});
      api
        .get<{ alertas: number }>("/creditos-manuales/resumen")
        .then(({ data }) => {
          if (activo) setAlertasCobro(data.alertas);
        })
        .catch(() => {});
      api
        .get<{ pendientesHoy: number }>("/calendario/resumen")
        .then(({ data }) => {
          if (activo) setEventosHoy(data.pendientesHoy);
        })
        .catch(() => {});
    };
    cargar();
    const timer = setInterval(cargar, INTERVALO_CREDITOS_MS);
    return () => {
      activo = false;
      clearInterval(timer);
    };
  }, [puedeVerCreditos]);

  // Aviso global de actualizacion (se muestra en cualquier pantalla).
  useEffect(() => electronAPI.onEstadoActualizacion((e) => setUpdate(e)), []);

  function cerrarAlerta(toastId: string) {
    setAlertas((prev) => prev.filter((a) => a.toastId !== toastId));
  }

  function verPedido(ordenId: string) {
    if (shopDomain) electronAPI.abrirEnlaceExterno(`https://${shopDomain}/admin/orders/${ordenId}`);
  }

  async function prepararPedido(alerta: PedidoShopifyEvent & { toastId: string }) {
    try {
      await api.patch(`/pedidos-shopify/${alerta.id}/atender`);
    } catch {
      // si ya se marco atendido desde otro lado, igual cerramos la alerta
    }
    cerrarAlerta(alerta.toastId);
    cargarPendientesShopify();
  }

  async function cerrarSesion() {
    await electronAPI.setConfig({ token: null, empresaId: null, sucursalId: null });
    logout();
  }

  // Paywall estricto: bloquear acceso si la suscripción está vencida
  if (empresa?.fechaVencimiento && new Date() >= new Date(empresa.fechaVencimiento)) {
    return (
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: "100vh", padding: "20px", background: "#F8FAFC" }}>
        <div style={{ maxWidth: "600px", textAlign: "center", background: "white", padding: "40px", borderRadius: "12px", boxShadow: "0 4px 12px rgba(0,0,0,0.1)" }}>
          <h1 style={{ fontSize: "32px", fontWeight: 700, color: "#0F172A", margin: "0 0 16px 0" }}>Suscripción Requerida</h1>
          <p style={{ fontSize: "16px", color: "#64748B", margin: "0 0 32px 0" }}>Tu acceso ha expirado. Elige un plan de pago para continuar usando Centrala POS.</p>
          <a href="/suscripcion" style={{ display: "inline-block", background: "#3B82F6", color: "white", padding: "12px 30px", textDecoration: "none", borderRadius: "8px", fontWeight: "bold", marginBottom: "16px" }}>Ir a Planes de Suscripción</a>
          <button onClick={() => logout()} style={{ display: "block", margin: "0 auto", background: "transparent", color: "#3B82F6", border: "1px solid #3B82F6", padding: "10px 20px", borderRadius: "8px", cursor: "pointer", fontWeight: "600" }}>Cerrar Sesión</button>
        </div>
      </div>
    );
  }

  return (
    <SubscriptionGuard>

      <div className="app-shell">
        {/* Toast Container - Notificaciones Globales */}
        <ToastContainer />
        <AvisosMensajes activo={puedeAtenderMensajes} />

      {/* Celular: barra superior con menú, marca y notificaciones */}
      {isMobile && (
        <header className="mobile-topbar">
          <button
            type="button"
            className="mobile-topbar-boton"
            onClick={() => setMenuAbierto(true)}
            aria-label="Abrir menú"
          >
            <Menu size={22} />
            {mensajesNoLeidos + creditosVencidos + alertasCobro + eventosHoy > 0 && <span className="mobile-topbar-punto" />}
          </button>
          <div className="mobile-topbar-marca">
            <img src={logo} alt="" />
            <div>
              <strong>CENTRALA</strong>
              <span>{sucursalActiva?.nombre ?? empresa?.nombre}</span>
            </div>
          </div>
          {puedeAtenderMensajes ? (
            <NavLink to="/mensajes" className="mobile-topbar-boton" aria-label="Mensajes">
              <MessageCircle size={21} />
              {mensajesNoLeidos > 0 && <span className="mobile-topbar-contador">{mensajesNoLeidos > 99 ? "99+" : mensajesNoLeidos}</span>}
            </NavLink>
          ) : (
            <NavLink to="/notificaciones" className="mobile-topbar-boton" aria-label="Notificaciones">
              <Bell size={21} />
              {alertasCobro > 0 && <span className="mobile-topbar-contador">{alertasCobro}</span>}
            </NavLink>
          )}
        </header>
      )}

      {isMobile && menuAbierto && <div className="sidebar-overlay" onClick={() => setMenuAbierto(false)} />}

      <aside
        className={`sidebar${isMobile ? " sidebar--drawer" : ""}${isMobile && menuAbierto ? " abierta" : ""}`}
        aria-hidden={isMobile && !menuAbierto ? true : undefined}
        onClick={
          isMobile
            ? (e) => {
                // Al tocar una opción del menú, se cierra el cajón.
                if ((e.target as HTMLElement).closest("a")) setMenuAbierto(false);
              }
            : undefined
        }
      >
        {isMobile && (
          <button type="button" className="sidebar-cerrar" onClick={() => setMenuAbierto(false)} aria-label="Cerrar menú">
            <X size={20} />
          </button>
        )}
        <div className="sidebar-brand" style={{ padding: "28px 16px", borderBottom: "1px solid rgba(34, 197, 94, 0.08)", display: "flex", flexDirection: "column", alignItems: "center" }}>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14, width: "100%" }}>
            <div style={{ borderRadius: 20, padding: 16, display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 4px 12px rgba(34, 197, 94, 0.1)" }}>
              <img src={logo} alt="CENTRALA" style={{ height: 88, width: 88, objectFit: "contain" }} />
            </div>
            <div style={{ textAlign: "center" }}>
              <div style={{ fontFamily: '"Montserrat", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif', fontSize: 15, fontWeight: 700, color: "var(--text-primary)", letterSpacing: "-0.5px", lineHeight: "1.35" }}>
                CENTRALA
              </div>
              <div style={{ fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif', fontSize: 12, color: "var(--text-muted)", marginTop: 3, fontWeight: 400, lineHeight: "1.4" }}>Panel de Control</div>
            </div>
          </div>
        </div>

        {/* Tarjeta de Suscripción con Contador Regresivo */}
        <div style={{ padding: "0 12px" }}>
          <SubscriptionCard
            fechaVencimiento={empresa?.fechaVencimiento}
            planSuscripcion={empresa?.planSuscripcion}
            onRenewClick={() => navigate("/suscripcion")}
          />
        </div>

        <div className="sidebar-context">
          <strong>{empresa?.nombre}</strong>
          {sucursalActiva?.nombre} · {usuario?.nombre}
        </div>

        <div className="sidebar-section-label">Operacion</div>
        <NavLink to="/pos" data-module="pos" className="flex items-center gap-3">
          <ShoppingCart size={20} className="flex-shrink-0" />
          <span>Punto de venta</span>
        </NavLink>
        {puedeVerVentas && (
          <NavLink to="/ventas" data-module="ventas" className="flex items-center gap-3">
            <ReceiptText size={20} className="flex-shrink-0" />
            <span>Ventas</span>
          </NavLink>
        )}
        <NavLink to="/caja" data-module="caja" className="flex items-center gap-3">
          <Wallet size={20} className="flex-shrink-0" />
          <span>Caja</span>
        </NavLink>
        <NavLink to="/notificaciones" data-module="notificaciones" className="flex items-center gap-3">
          <Bell size={20} className="flex-shrink-0" />
          <div style={{ display: "flex", alignItems: "center", gap: 6, flex: 1 }}>
            <span>Notificaciones</span>
            {alertasCobro > 0 && (
              <span className="badge warning" style={{ marginLeft: "auto" }}>
                {alertasCobro}
              </span>
            )}
          </div>
        </NavLink>

        <div className="sidebar-section-label">Catalogo</div>
        {puedeAdministrarProductos && (
          <>
            <NavLink to="/productos" data-module="productos" className="flex items-center gap-3">
              <Package size={20} className="flex-shrink-0" />
              <span>Productos</span>
            </NavLink>
            <NavLink to="/colecciones" data-module="colecciones" className="flex items-center gap-3">
              <Layers size={20} className="flex-shrink-0" />
              <span>Colecciones</span>
            </NavLink>
          </>
        )}

        <div className="sidebar-section-label">Negocio</div>
        {puedeAdministrarClientes && (
          <NavLink to="/clientes" data-module="clientes" className="flex items-center gap-3">
            <Users size={20} className="flex-shrink-0" />
            <span>Clientes</span>
          </NavLink>
        )}
        {puedeVerCreditos && (
          <NavLink to="/creditos" data-module="creditos" className="flex items-center gap-3">
            <CreditCard size={20} className="flex-shrink-0" />
            <div style={{ display: "flex", alignItems: "center", gap: 6, flex: 1 }}>
              <span>Creditos</span>
              {creditosVencidos > 0 && <span className="badge danger" style={{ marginLeft: "auto" }}>{creditosVencidos}</span>}
            </div>
          </NavLink>
        )}
        {puedeAtenderMensajes && (
          <NavLink to="/mensajes" data-module="mensajes" className="flex items-center gap-3">
            <MessageCircle size={20} className="flex-shrink-0" />
            <div style={{ display: "flex", alignItems: "center", gap: 6, flex: 1 }}>
              <span>Mensajes</span>
              {mensajesNoLeidos > 0 && <span className="badge danger" style={{ marginLeft: "auto" }}>{mensajesNoLeidos}</span>}
            </div>
          </NavLink>
        )}
        {puedeVerVentasFE && (
          <NavLink to="/facturacion" data-module="facturacion" className="flex items-center gap-3">
            <ReceiptText size={20} className="flex-shrink-0" />
            <span>Factura electrónica</span>
          </NavLink>
        )}
        <NavLink to="/cotizaciones" data-module="cotizaciones" className="flex items-center gap-3">
          <FileText size={20} className="flex-shrink-0" />
          <span>Cotizaciones</span>
        </NavLink>
        <NavLink to="/proveedores" data-module="proveedores" className="flex items-center gap-3">
          <Truck size={20} className="flex-shrink-0" />
          <span>Proveedores</span>
        </NavLink>
        <NavLink to="/calendario" data-module="calendario" className="flex items-center gap-3">
          <Calendar size={20} className="flex-shrink-0" />
          <div style={{ display: "flex", alignItems: "center", gap: 6, flex: 1 }}>
            <span>Calendario</span>
            {eventosHoy > 0 && <span className="badge warning" style={{ marginLeft: "auto" }}>{eventosHoy}</span>}
          </div>
        </NavLink>
        {/* Administración: módulo con sus propios módulos (nómina, gastos, contabilidad, bancos) */}
        <div className={`sidebar-grupo${adminAbierto ? " abierto" : ""}`}>
          <button type="button" className="sidebar-grupo-boton" onClick={() => setAdminAbierto((v) => !v)} aria-expanded={adminAbierto}>
            <Briefcase size={20} className="flex-shrink-0" />
            <span>Administración</span>
            <ChevronDown size={16} className="sidebar-grupo-flecha" />
          </button>
          {adminAbierto && (
            <div className="sidebar-grupo-items">
              <NavLink to="/administracion" end className="flex items-center gap-3">
                <span>Inicio</span>
              </NavLink>
              {puedeNomina && (
                <NavLink to="/nomina" data-module="nomina" className="flex items-center gap-3">
                  <UsersIcon size={18} className="flex-shrink-0" />
                  <span>Nómina</span>
                </NavLink>
              )}
              {puedeAdministrarGastos && (
                <NavLink to="/gastos" data-module="gastos" className="flex items-center gap-3">
                  <TrendingDown size={18} className="flex-shrink-0" />
                  <span>Gastos y costos</span>
                </NavLink>
              )}
              {puedeVerContabilidad && (
                <NavLink to="/contabilidad" className="flex items-center gap-3">
                  <BookOpen size={18} className="flex-shrink-0" />
                  <span>Contabilidad</span>
                </NavLink>
              )}
              <NavLink to="/cuentas-bancarias" data-module="cuentas" className="flex items-center gap-3">
                <Landmark size={18} className="flex-shrink-0" />
                <span>Cuentas bancarias</span>
              </NavLink>
            </div>
          )}
        </div>
        {puedeVerReportes && (
          <NavLink to="/reportes" data-module="reportes" className="flex items-center gap-3">
            <BarChart3 size={20} className="flex-shrink-0" />
            <span>Reportes</span>
          </NavLink>
        )}

        {usuario?.email === "hnieto@deepscan.com.co" && (
          <>
            <div className="sidebar-section-label">Super Admin</div>
            <NavLink to="/admin/analytics" data-module="analytics" className="flex items-center gap-3">
              <LineChart size={20} className="flex-shrink-0" />
              <span>📊 Panel Analytics</span>
            </NavLink>
          </>
        )}

        <div className="sidebar-section-label">Sistema</div>
        {puedeAdministrarUsuarios && (
          <NavLink to="/usuarios" data-module="usuarios" className="flex items-center gap-3">
            <UserCog size={20} className="flex-shrink-0" />
            <span>Usuarios</span>
          </NavLink>
        )}
        {(puedeAdministrarUsuarios || puedeAdministrarConfiguracion) && (
          <NavLink to="/auditoria" data-module="auditoria" className="flex items-center gap-3">
            <History size={20} className="flex-shrink-0" />
            <span>Auditoria</span>
          </NavLink>
        )}
        <NavLink to="/configuracion" data-module="configuracion" className="flex items-center gap-3">
          <Settings size={20} className="flex-shrink-0" />
          <span>Configuracion</span>
        </NavLink>
        {puedeAdministrarConfiguracion && (
          <NavLink to="/plantilla-recibo" data-module="plantilla" className="flex items-center gap-3">
            <Printer size={20} className="flex-shrink-0" />
            <span>Plantilla del recibo</span>
          </NavLink>
        )}
        {puedeAdministrarConfiguracion && (
          <NavLink to="/backups" data-module="backups" className="flex items-center gap-3">
            <DatabaseBackup size={20} className="flex-shrink-0" />
            <span>Copias de seguridad</span>
          </NavLink>
        )}
        <NavLink to="/shopify" data-module="shopify" className="flex items-center gap-3">
          <ShoppingBag size={20} className="flex-shrink-0" />
          <span>Shopify</span>
        </NavLink>
        <NavLink to="/meta-ads" data-module="metaads" className="flex items-center gap-3">
          <Megaphone size={20} className="flex-shrink-0" />
          <span>Meta Ads</span>
        </NavLink>


        <div style={{ flex: 1 }} />

        {/* Theme Toggle */}
        <div style={{ marginBottom: 12 }}>
          <ThemeToggle />
        </div>

        {/* Mi Perfil */}
        <NavLink to="/perfil" data-module="perfil" className="flex items-center gap-3" style={{ marginBottom: 12 }}>
          <UserCog size={20} className="flex-shrink-0" />
          <span>Mi Perfil</span>
        </NavLink>

        {isMobile && setIsMobile && (
          <button
            className="secondary"
            type="button"
            onClick={() => setIsMobile(null)}
            style={{ marginBottom: 8, width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}
          >
            <Monitor size={18} />
            <span>Usar vista de escritorio</span>
          </button>
        )}

        {!usuario?.esSuperAdmin && <BotonSoporte />}

        <button className="secondary" onClick={cerrarSesion} type="button" style={{ marginTop: 0, width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
          <LogOut size={20} />
          <span>Cerrar sesion</span>
        </button>
      </aside>

      <main className="main-content">
        <AnunciosBanner />
        {isMobile && <InstalarAppBanner />}
        {update && (update.estado === "disponible" || update.estado === "descargando" || update.estado === "listo-para-instalar") && (
          <div className="card" style={{ marginBottom: 16, borderLeft: "4px solid var(--brand, #4f46e5)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <div>
                <div style={{ fontWeight: 700, marginBottom: 2 }}>
                  {update.estado === "listo-para-instalar"
                    ? `Actualizacion lista (v${update.version ?? ""})`
                    : update.estado === "descargando"
                      ? `Descargando actualizacion... ${update.porcentaje ?? 0}%`
                      : `Hay una version nueva disponible${update.version ? ` (v${update.version})` : ""}`}
                </div>
                <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
                  {update.estado === "listo-para-instalar"
                    ? "Instalala cuando quieras; se reinicia el programa."
                    : "Puedes actualizar sin perder informacion."}
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
                {update.estado === "disponible" && (
                  <button type="button" onClick={() => electronAPI.descargarActualizacion()}>
                    Descargar
                  </button>
                )}
                {update.estado === "listo-para-instalar" && (
                  <button type="button" onClick={() => electronAPI.instalarActualizacion()}>
                    Instalar y reiniciar
                  </button>
                )}
                <button type="button" className="secondary" onClick={() => setUpdate(null)}>
                  Ahora no
                </button>
              </div>
            </div>
          </div>
        )}
        {creditosVencidos > 0 && !alertaCreditosOculta && (
          <div className="card pedido-alerta" style={{ marginBottom: 16, borderLeftColor: "var(--danger)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <div>
                <div style={{ fontWeight: 700, marginBottom: 2 }}>
                  ⚠ Tienes {creditosVencidos} credito{creditosVencidos > 1 ? "s" : ""} vencido{creditosVencidos > 1 ? "s" : ""}
                </div>
                <div style={{ fontSize: 13, color: "var(--text-muted)" }}>Revisalos para gestionar el cobro cuanto antes.</div>
              </div>
              <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
                <button type="button" onClick={() => navigate("/creditos")}>
                  Ver creditos
                </button>
                <button className="secondary" type="button" onClick={() => setAlertaCreditosOculta(true)}>
                  Ocultar
                </button>
              </div>
            </div>
          </div>
        )}

        {children}
      </main>

      {alertas.length > 0 && (
        <div className="pedido-alertas" style={{ position: "fixed", top: 16, right: 16, display: "flex", flexDirection: "column", gap: 8, zIndex: 100, width: 340 }}>
          {alertas.map((a) => (
            <div key={a.toastId} className="card pedido-alerta">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start" }}>
                <div>
                  <div style={{ fontWeight: 700, marginBottom: 2 }}>🎉 ¡Nuevo pedido en Shopify!</div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>
                    Pedido {a.nombre} · ${a.total.toLocaleString("es-CO")}
                  </div>
                  {a.clienteNombre && <div style={{ fontSize: 12.5 }}>Cliente: {a.clienteNombre}</div>}
                  {a.productos.length > 0 && (
                    <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                      {a.productos.map((p) => `${p.cantidad}x ${p.nombre}`).join(", ")}
                    </div>
                  )}
                  <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
                    {new Date(a.fecha).toLocaleTimeString("es-CO")}
                  </div>
                </div>
                <button className="secondary" style={{ padding: "2px 8px" }} onClick={() => cerrarAlerta(a.toastId)} type="button">
                  ✕
                </button>
              </div>
              <div className="toolbar" style={{ marginTop: 8 }}>
                {shopDomain && (
                  <button className="secondary" type="button" onClick={() => verPedido(a.ordenId)}>
                    Ver pedido
                  </button>
                )}
                <button type="button" onClick={() => prepararPedido(a)}>
                  Preparar pedido
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Botón flotante para cambiar vista Desktop/Móvil (en el celular esta opción vive dentro del menú) */}
      {setIsMobile && !isMobile && (
        <div
          style={{
            position: "fixed",
            bottom: 32,
            right: 32,
            zIndex: 999,
          }}
        >
          <div style={{ position: "relative", display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 12 }}>
            {/* Menú desplegable */}
            {mostrarMenuVistaToggle && (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  padding: "16px",
                  background: "var(--surface)",
                  border: "1px solid var(--border-light)",
                  borderRadius: "12px",
                  boxShadow: "0 8px 24px rgba(0, 0, 0, 0.15)",
                  animation: "slideInUp 0.3s ease-out",
                  minWidth: "240px",
                }}
              >
                <div style={{ fontSize: "12px", fontWeight: "600", color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                  Modo de Visualización
                </div>

                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    onClick={() => {
                      if (isMobile) {
                        setIsMobile();
                        setMostrarMenuVistaToggle(false);
                      }
                    }}
                    style={{
                      flex: 1,
                      padding: "10px 12px",
                      background: !isMobile ? "var(--brand)" : "var(--surface-secondary)",
                      color: !isMobile ? "#fff" : "var(--text)",
                      border: !isMobile ? "none" : "1px solid var(--border-light)",
                      borderRadius: "8px",
                      cursor: "pointer",
                      fontSize: "13px",
                      fontWeight: "600",
                      transition: "all 0.2s ease",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "8px",
                    }}
                    title="Ver en vista de escritorio"
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect x="2" y="3" width="20" height="14" rx="2" />
                      <path d="M8 21h8M12 17v4" />
                    </svg>
                    Desktop
                  </button>

                  <button
                    onClick={() => {
                      if (!isMobile) {
                        setIsMobile();
                        setMostrarMenuVistaToggle(false);
                      }
                    }}
                    style={{
                      flex: 1,
                      padding: "10px 12px",
                      background: isMobile ? "var(--brand)" : "var(--surface-secondary)",
                      color: isMobile ? "#fff" : "var(--text)",
                      border: isMobile ? "none" : "1px solid var(--border-light)",
                      borderRadius: "8px",
                      cursor: "pointer",
                      fontSize: "13px",
                      fontWeight: "600",
                      transition: "all 0.2s ease",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "8px",
                    }}
                    title="Ver en vista móvil"
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect x="5" y="2" width="14" height="20" rx="2" ry="2" />
                      <path d="M12 18h.01" />
                    </svg>
                    Móvil
                  </button>
                </div>

                <div style={{ fontSize: "11px", color: "var(--text-muted)", textAlign: "center", marginTop: "4px", lineHeight: "1.4" }}>
                  Tu preferencia será guardada
                </div>
              </div>
            )}

            {/* Botón principal flotante */}
            <button
              onClick={() => setMostrarMenuVistaToggle(!mostrarMenuVistaToggle)}
              style={{
                width: 56,
                height: 56,
                borderRadius: "50%",
                border: "none",
                background: "linear-gradient(135deg, var(--brand) 0%, #1ea94e 100%)",
                color: "#fff",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                boxShadow: "0 6px 20px rgba(34, 197, 94, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.2)",
                transition: "all 0.3s cubic-bezier(0.34, 1.56, 0.64, 1)",
                position: "relative",
                overflow: "hidden",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = "scale(1.12) translateY(-2px)";
                e.currentTarget.style.boxShadow = "0 10px 28px rgba(34, 197, 94, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.2)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = "scale(1) translateY(0)";
                e.currentTarget.style.boxShadow = "0 6px 20px rgba(34, 197, 94, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.2)";
              }}
              title="Cambiar entre vista Desktop y Móvil"
            >
              {isMobile ? (
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="2" y="3" width="20" height="14" rx="2" />
                  <path d="M8 21h8M12 17v4" />
                </svg>
              ) : (
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="5" y="2" width="14" height="20" rx="2" ry="2" />
                  <path d="M12 18h.01" />
                </svg>
              )}
            </button>
          </div>

          {/* Indicador de vista actual cuando el menú está cerrado */}
          {!mostrarMenuVistaToggle && (
            <div
              style={{
                position: "absolute",
                bottom: 72,
                right: 0,
                background: "var(--surface)",
                padding: "6px 12px",
                borderRadius: "8px",
                fontSize: "11px",
                fontWeight: "600",
                color: "var(--text-muted)",
                whiteSpace: "nowrap",
                boxShadow: "0 2px 8px rgba(0, 0, 0, 0.1)",
                opacity: 0.8,
              }}
            >
              Vista: <strong style={{ color: "var(--brand)" }}>{isMobile ? "Móvil" : "Desktop"}</strong>
            </div>
          )}
        </div>
      )}
      </div>
    </SubscriptionGuard>
  );
}
