import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { useSesionStore } from "../lib/store";
import { electronAPI } from "../lib/electron-api";
import { Pagination } from "../components/Pagination";
import FichaCliente, { NOMBRE_ESTADO, fecha, pesos, textoDias } from "../components/admin/FichaCliente";
import { exportarExcel } from "../lib/export";
import { AdminNav } from "./admin/AdminNav";
import { estilosPanel as styles } from "./admin/estilosPanel";

interface Cliente {
  id: string;
  nombre: string;
  estado: "activa" | "prueba" | "por_vencer" | "vencida" | "bloqueada" | "sin_vencimiento";
  plan: string;
  plan_nombre: string;
  dias_restantes: number | null;
  usuario_admin_id: string | null;
  email_admin: string;
  nombre_admin: string;
  fecha_creacion: string;
  fecha_vencimiento: string | null;
  bloqueada_por_admin: boolean;
  razon_bloqueo?: string;
  usuarios_activos: number;
  limite_usuarios: number;
  ventas_mes: number;
  ventas_mes_total: number;
  ultima_venta: string | null;
  total_pagado: number;
  ultimo_pago: string | null;
  etiquetas?: string[];
}

interface Resumen {
  totalClientes: number;
  activa: number;
  prueba: number;
  por_vencer: number;
  vencida: number;
  bloqueada: number;
  sin_vencimiento: number;
  pagando: number;
  nuevosMes: number;
  ingresosMes: number;
  pagosMes: number;
  ingresosMesAnterior: number;
  ventasPlataformaMes: { cantidad: number; total: number };
  emisorFacturas: { nombre: string; conectado: boolean } | null;
}

type Filtro = "todos" | Cliente["estado"] | "inactivos";

interface AuditLog {
  id: string;
  accion: string;
  usuario: string;
  detalles: string;
  fecha: string;
  ip?: string;
}


export default function CentralaAdmin() {
  const navigate = useNavigate();
  const logout = useSesionStore((s) => s.logout);

  // State
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [showEmailModal, setShowEmailModal] = useState(false);
  const [selectedClientForEmail, setSelectedClientForEmail] = useState<any>(null);
  const [emailFormData, setEmailFormData] = useState({ tipoPlantilla: "BIENVENIDA", asunto: "", mensaje: "" });
  const [enviadoCorreo, setEnviadoCorreo] = useState(false);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [resumen, setResumen] = useState<Resumen | null>(null);
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [orden, setOrden] = useState<"vencimiento" | "recientes" | "nombre" | "ventas" | "pagado">("vencimiento");
  const [fichaId, setFichaId] = useState<string | null>(null);
  const [etiqueta, setEtiqueta] = useState("");
  const [enviandoRecordatorios, setEnviandoRecordatorios] = useState(false);

  // Modals
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showExtendModal, setShowExtendModal] = useState(false);
  const [showBlockModal, setShowBlockModal] = useState(false);
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [showAuditDrawer, setShowAuditDrawer] = useState(false);

  // Modal state
  const [selectedClient, setSelectedClient] = useState<Cliente | null>(null);
  const [generatedPassword, setGeneratedPassword] = useState("");
  const [formData, setFormData] = useState({
    nombre: "",
    email: "",
    nombreAdmin: "",
    plan: "prueba",
    diasExtensión: 30,
    razonBloqueo: "",
  });
  const [openActionsMenu, setOpenActionsMenu] = useState<string | null>(null);

  // Load clientes
  useEffect(() => {
    cargarClientes();
  }, []);

  async function cargarClientes() {
    setCargando(true);
    setError(null);
    try {
      const [{ data }, res] = await Promise.all([
        api.get("/admin/clientes"),
        api.get("/admin/resumen").catch(() => null),
      ]);
      if (res) setResumen(res.data);
      // El backend devuelve un array directamente, no un objeto con propiedad 'clientes'
      setClientes(Array.isArray(data) ? data : []);
    } catch (err: any) {
      console.error("❌ Error cargando clientes:", {
        status: err.response?.status,
        message: err.response?.data?.error || err.message,
        config: err.config,
      });
      setError(
        err.response?.status === 401
          ? "No autorizado - Token inválido"
          : err.response?.status === 403
          ? "Acceso denegado - Solo Super Admin"
          : `Error cargando clientes: ${err.response?.data?.error || err.message}`
      );
    } finally {
      setCargando(false);
    }
  }

  async function cargarAuditoria() {
    try {
      const { data } = await api.get("/admin/auditoria");
      setAuditLogs(
        (Array.isArray(data) ? data : data.logs || []).map((l: any) => ({
          id: l.id,
          accion: l.accion,
          usuario: l.usuario ?? "Administrador",
          detalles: l.detalles ?? "",
          fecha: l.fecha,
        }))
      );
    } catch (err) {
      console.error("Error cargando auditoría");
    }
  }

  // Acciones cliente
  async function handleCreateCliente() {
    try {
      console.log("📤 POST CREATE CLIENT:", {
        url: "/admin/clientes",
        payload: {
          nombreEmpresa: formData.nombre,
          emailAdmin: formData.email,
          nombreAdmin: formData.nombreAdmin,
          tipoLicencia: formData.plan,
        },
      });

      const { data } = await api.post("/admin/clientes", {
        nombreEmpresa: formData.nombre,
        emailAdmin: formData.email,
        nombreAdmin: formData.nombreAdmin,
        tipoLicencia: formData.plan,
      });

      console.log("✅ CREATE CLIENT SUCCESS:", data);
      setShowCreateModal(false);
      setFormData({
        nombre: "",
        email: "",
        nombreAdmin: "",
        plan: "prueba",
        diasExtensión: 30,
        razonBloqueo: "",
      });
      cargarClientes();
    } catch (err: any) {
      console.error("❌ CREATE CLIENT FAILED:", {
        status: err.response?.status,
        statusText: err.response?.statusText,
        errorMessage: err.response?.data?.error,
        fullResponse: err.response?.data,
        payload: {
          nombreEmpresa: formData.nombre,
          emailAdmin: formData.email,
          nombreAdmin: formData.nombreAdmin,
          tipoLicencia: formData.plan,
        },
        axiosError: err.message,
      });
      setError(
        err.response?.data?.error || `Error creando cliente: ${err.message}`
      );
    }
  }

  async function handleExtendLicense(clienteId: string) {
    try {
      console.log("📤 POST EXTEND LICENSE:", {
        url: `/admin/clientes/${clienteId}/licencia`,
        payload: { dias: formData.diasExtensión },
      });

      const { data } = await api.patch(`/admin/clientes/${clienteId}/licencia`, {
        dias: formData.diasExtensión,
      });

      console.log("✅ EXTEND LICENSE SUCCESS:", data);
      setShowExtendModal(false);
      setFormData({ ...formData, diasExtensión: 30 });
      cargarClientes();
    } catch (err: any) {
      console.error("❌ EXTEND LICENSE FAILED:", {
        status: err.response?.status,
        statusText: err.response?.statusText,
        errorMessage: err.response?.data?.error,
        fullResponse: err.response?.data,
        payload: { dias: formData.diasExtensión },
        clienteId,
        axiosError: err.message,
      });
      setError(
        err.response?.data?.error || `Error extendiendo licencia: ${err.message}`
      );
    }
  }

  async function handleResetPassword(clienteId: string) {
    try {
      console.log("📤 POST RESET PASSWORD:", {
        url: `/admin/clientes/${clienteId}/reset-password`,
      });

      const { data } = await api.post(`/admin/clientes/${clienteId}/reset-password`);

      console.log("✅ RESET PASSWORD SUCCESS:", data);
      setGeneratedPassword(data.passwordTemporal);
      setShowPasswordModal(true);
    } catch (err: any) {
      console.error("❌ RESET PASSWORD FAILED:", {
        status: err.response?.status,
        statusText: err.response?.statusText,
        errorMessage: err.response?.data?.error,
        fullResponse: err.response?.data,
        clienteId,
        axiosError: err.message,
      });
      setError(
        err.response?.data?.error || `Error generando contraseña: ${err.message}`
      );
    }
  }

  async function handleToggleBlock(clienteId: string, shouldBlock: boolean) {
    try {
      console.log("📤 PATCH TOGGLE BLOCK:", {
        url: `/admin/clientes/${clienteId}/bloquear`,
        payload: {
          bloqueado: shouldBlock,
          razon: formData.razonBloqueo,
        },
      });

      const { data } = await api.patch(`/admin/clientes/${clienteId}/bloquear`, {
        bloqueado: shouldBlock,
        razon: formData.razonBloqueo,
      });

      console.log("✅ TOGGLE BLOCK SUCCESS:", data);
      setShowBlockModal(false);
      setFormData({ ...formData, razonBloqueo: "" });
      cargarClientes();
    } catch (err: any) {
      console.error("❌ TOGGLE BLOCK FAILED:", {
        status: err.response?.status,
        statusText: err.response?.statusText,
        errorMessage: err.response?.data?.error,
        fullResponse: err.response?.data,
        payload: {
          bloqueado: shouldBlock,
          razon: formData.razonBloqueo,
        },
        clienteId,
        axiosError: err.message,
      });
      setError(
        err.response?.data?.error || `Error cambiando estado de bloqueo: ${err.message}`
      );
    }
  }

  async function handleHardDelete(clienteId: string, clienteNombre: string) {
    try {
      console.log("🗑️ DELETE CLIENT REQUEST:", {
        url: `/admin/clientes/${clienteId}`,
        clienteId,
        clienteNombre,
      });

      const { data } = await api.delete(`/admin/clientes/${clienteId}`);

      console.log("✅ HARD DELETE SUCCESS:", data);

      // Mostrar alerta de éxito
      alert(`Empresa "${clienteNombre}" eliminada definitivamente.`);

      // Actualizar estado local filtrando el cliente borrado
      setClientes(clientes.filter((c) => c.id !== clienteId));

      // Limpiar selección si la empresa borrada era la seleccionada
      if (selectedClient?.id === clienteId) {
        setSelectedClient(null);
      }

      // Recargar para asegurar sincronización
      setTimeout(() => cargarClientes(), 500);
    } catch (err: any) {
      console.error("❌ HARD DELETE FAILED:", {
        status: err.response?.status,
        statusText: err.response?.statusText,
        errorMessage: err.response?.data?.error,
        fullResponse: err.response?.data,
        clienteId,
        axiosError: err.message,
      });
      setError(
        err.response?.data?.error || `Error eliminando empresa: ${err.message}`
      );
    }
  }

  async function handleSendEmail() {
    if (!selectedClientForEmail) return;

    try {
      setCargando(true);
      console.log("📧 SEND EMAIL REQUEST:", {
        usuarioEmail: selectedClientForEmail.adminEmail,
        tipoPlantilla: emailFormData.tipoPlantilla,
      });

      const { data } = await api.post(
        `/admin/usuarios/${selectedClientForEmail.usuarioId}/enviar-correo`,
        {
          tipoPlantilla: emailFormData.tipoPlantilla,
          asunto: emailFormData.asunto,
          mensaje: emailFormData.mensaje,
        }
      );

      console.log("✅ EMAIL SENT:", data);
      setEnviadoCorreo(true);
      setTimeout(() => {
        setShowEmailModal(false);
        setEnviadoCorreo(false);
        setEmailFormData({ tipoPlantilla: "BIENVENIDA", asunto: "", mensaje: "" });
        setSelectedClientForEmail(null);
        alert("Correo enviado exitosamente a " + selectedClientForEmail.adminEmail);
      }, 1500);
    } catch (err: any) {
      console.error("❌ EMAIL SEND FAILED:", err);
      setError(err.response?.data?.error || "Error enviando correo");
    } finally {
      setCargando(false);
    }
  }

  async function handleLogout() {
    await electronAPI.setConfig({ token: null, empresaId: null });
    logout();
    navigate("/login");
  }

  // Filtros, orden y paginación
  const texto = busqueda.trim().toLowerCase();
  const hace30 = Date.now() - 30 * 86400000;
  const clientesFiltrados = clientes
    .filter((c) => {
      if (filtro === "inactivos") return !c.ultima_venta || new Date(c.ultima_venta).getTime() < hace30;
      return filtro === "todos" || c.estado === filtro;
    })
    .filter((c) => !etiqueta || (c.etiquetas ?? []).includes(etiqueta))
    .filter(
      (c) =>
        !texto ||
        c.nombre.toLowerCase().includes(texto) ||
        c.email_admin.toLowerCase().includes(texto) ||
        c.nombre_admin.toLowerCase().includes(texto)
    )
    .sort((a, b) => {
      if (orden === "nombre") return a.nombre.localeCompare(b.nombre, "es");
      if (orden === "recientes") return +new Date(b.fecha_creacion) - +new Date(a.fecha_creacion);
      if (orden === "ventas") return b.ventas_mes - a.ventas_mes;
      if (orden === "pagado") return b.total_pagado - a.total_pagado;
      // Vencimiento: primero los que vencen antes; los que no vencen, al final.
      const da = a.dias_restantes ?? Number.MAX_SAFE_INTEGER;
      const db = b.dias_restantes ?? Number.MAX_SAFE_INTEGER;
      return da - db;
    });

  const totalPages = Math.max(1, Math.ceil(clientesFiltrados.length / itemsPerPage));
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = startIndex + itemsPerPage;
  const paginatedClientes = clientesFiltrados.slice(startIndex, endIndex);

  const conteoFiltro = (f: Filtro) =>
    f === "todos"
      ? clientes.length
      : f === "inactivos"
        ? clientes.filter((c) => !c.ultima_venta || new Date(c.ultima_venta).getTime() < hace30).length
        : clientes.filter((c) => c.estado === f).length;

  function elegirFiltro(f: Filtro) {
    setFiltro(f);
    setCurrentPage(1);
  }

  async function exportarClientes() {
    await exportarExcel(
      `clientes-centrala-${new Date().toISOString().slice(0, 10)}`,
      [
        { encabezado: "Empresa", clave: "nombre" },
        { encabezado: "Administrador", clave: "nombre_admin" },
        { encabezado: "Correo", clave: "email_admin" },
        { encabezado: "Estado", clave: "estado", formato: (v) => NOMBRE_ESTADO[v] ?? v },
        { encabezado: "Plan", clave: "plan_nombre" },
        { encabezado: "Vence", clave: "fecha_vencimiento", formato: (v) => (v ? fecha(v) : "No vence") },
        { encabezado: "Días restantes", clave: "dias_restantes", formato: (v) => (v === null ? "" : String(v)) },
        { encabezado: "Usuarios", clave: "usuarios_activos", formato: (v, f) => `${v} de ${f.limite_usuarios}` },
        { encabezado: "Ventas del mes", clave: "ventas_mes" },
        { encabezado: "Valor ventas del mes", clave: "ventas_mes_total", formato: (v) => String(Math.round(v)) },
        { encabezado: "Última venta", clave: "ultima_venta", formato: (v) => (v ? fecha(v) : "Nunca") },
        { encabezado: "Total pagado", clave: "total_pagado", formato: (v) => String(Math.round(v)) },
        { encabezado: "Último pago", clave: "ultimo_pago", formato: (v) => (v ? fecha(v) : "") },
        { encabezado: "Cliente desde", clave: "fecha_creacion", formato: (v) => fecha(v) },
      ],
      clientesFiltrados
    );
  }

  async function enviarRecordatorios() {
    const destino = clientes.filter((c) => c.estado === "por_vencer" || c.estado === "vencida" || (c.estado === "prueba" && (c.dias_restantes ?? 99) <= 3));
    if (destino.length === 0) {
      alert("No hay clientes por vencer ni vencidos en este momento.");
      return;
    }
    const ok = window.confirm(
      `Se enviará un recordatorio de renovación por correo a ${destino.length} cliente(s):\n\n${destino
        .map((c) => `• ${c.nombre} — ${textoDias(c.dias_restantes)}`)
        .join("\n")}\n\n¿Enviar?`
    );
    if (!ok) return;
    setEnviandoRecordatorios(true);
    try {
      const { data } = await api.post("/admin/recordatorios", { empresaIds: destino.map((c) => c.id) });
      alert(
        `Recordatorios enviados: ${data.enviados.length}` +
          (data.fallidos.length ? `\n\nNo enviados:\n${data.fallidos.map((f: any) => `• ${f.nombre}: ${f.motivo}`).join("\n")}` : "")
      );
    } catch (err: any) {
      setError(err.response?.data?.error || "No se pudieron enviar los recordatorios");
    } finally {
      setEnviandoRecordatorios(false);
    }
  }

  const variacionIngresos =
    resumen && resumen.ingresosMesAnterior > 0
      ? Math.round(((resumen.ingresosMes - resumen.ingresosMesAnterior) / resumen.ingresosMesAnterior) * 100)
      : null;

  return (
    <>
      <style>{styles}</style>
      <div className="admin-container">
        {/* Header */}
        <div className="admin-header">
          <div>
            <h1>👤 Centrala Admin</h1>
          </div>
          <div className="header-actions">
            <button
              className="btn-primary"
              onClick={() => {
                setShowCreateModal(true);
                cargarAuditoria();
              }}
            >
              ➕ Crear Cliente
            </button>
            <button
              className="btn-secondary"
              onClick={() => {
                setShowAuditDrawer(true);
                cargarAuditoria();
              }}
            >
              📋 Auditoría
            </button>
            <button className="logout-btn" onClick={handleLogout}>
              Cerrar Sesión
            </button>
          </div>
        </div>

        <div style={{ maxWidth: 1400, margin: "0 auto" }}>
          <AdminNav />
        </div>

        {/* Indicadores reales */}
        <div className="kpi-section">
          <div className="kpi-section-title">Suscripciones</div>
          <div className="kpi-grid adm-kpis">
            <button type="button" className="kpi-card kpi-click" onClick={() => elegirFiltro("activa")}>
              <div className="kpi-label">Pagando</div>
              <div className="kpi-value">{resumen?.pagando ?? "—"}</div>
              <div className="kpi-subtitle">de {resumen?.totalClientes ?? clientes.length} clientes</div>
            </button>
            <button type="button" className="kpi-card kpi-click" onClick={() => elegirFiltro("prueba")}>
              <div className="kpi-label">En prueba</div>
              <div className="kpi-value">{resumen?.prueba ?? "—"}</div>
              <div className="kpi-subtitle">{resumen ? `${resumen.nuevosMes} nuevo(s) este mes` : ""}</div>
            </button>
            <button type="button" className="kpi-card kpi-click kpi-alerta" onClick={() => elegirFiltro("por_vencer")}>
              <div className="kpi-label">Por vencer (7 días)</div>
              <div className="kpi-value">{resumen?.por_vencer ?? "—"}</div>
              <div className="kpi-subtitle">Hay que recordarles</div>
            </button>
            <button type="button" className="kpi-card kpi-click kpi-peligro" onClick={() => elegirFiltro("vencida")}>
              <div className="kpi-label">Vencidos</div>
              <div className="kpi-value">{resumen?.vencida ?? "—"}</div>
              <div className="kpi-subtitle">En modo solo consulta</div>
            </button>
            <div className="kpi-card">
              <div className="kpi-label">Ingresos del mes</div>
              <div className="kpi-value">{resumen ? pesos(resumen.ingresosMes) : "—"}</div>
              <div className="kpi-subtitle">
                {resumen ? `${resumen.pagosMes} pago(s) · mes pasado ${pesos(resumen.ingresosMesAnterior)}` : ""}
              </div>
              {variacionIngresos !== null && (
                <div className={`kpi-trend ${variacionIngresos >= 0 ? "trend-positive" : "trend-negative"}`}>
                  {variacionIngresos >= 0 ? "↑" : "↓"} {Math.abs(variacionIngresos)}% vs mes pasado
                </div>
              )}
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Ventas de tus clientes (mes)</div>
              <div className="kpi-value">{resumen ? resumen.ventasPlataformaMes.cantidad.toLocaleString("es-CO") : "—"}</div>
              <div className="kpi-subtitle">{resumen ? pesos(resumen.ventasPlataformaMes.total) : ""}</div>
            </div>
          </div>
          {resumen?.emisorFacturas && (
            <div className={`adm-emisor ${resumen.emisorFacturas.conectado ? "ok" : ""}`}>
              {resumen.emisorFacturas.conectado ? "✅" : "⚠️"} Tus cobros se facturan desde <strong>{resumen.emisorFacturas.nombre}</strong>
              {resumen.emisorFacturas.conectado
                ? " · cada pago genera su factura electrónica."
                : " · aún no tiene su cuenta de TFactura conectada. Conéctala en Facturación electrónica para que cada pago se facture solo."}
            </div>
          )}
        </div>

        {/* Clientes Section */}
        <div className="admin-section">
          <h2 className="section-title">📊 Gestión de Clientes</h2>

          {error && <div className="error">{error}</div>}

          <div className="search-bar">
            <input
              type="text"
              className="search-input"
              placeholder="Buscar por empresa, correo o administrador..."
              value={busqueda}
              onChange={(e) => {
                setBusqueda(e.target.value);
                setCurrentPage(1);
              }}
            />
            <select className="form-select adm-orden" value={orden} onChange={(e) => setOrden(e.target.value as any)}>
              <option value="vencimiento">Vencen primero</option>
              <option value="recientes">Más recientes</option>
              <option value="nombre">Nombre A-Z</option>
              <option value="ventas">Más ventas este mes</option>
              <option value="pagado">Más pagado</option>
            </select>
            {(() => {
              const todas = [...new Set(clientes.flatMap((c) => c.etiquetas ?? []))].sort();
              return todas.length > 0 ? (
                <select className="form-select adm-orden" value={etiqueta} onChange={(e) => { setEtiqueta(e.target.value); setCurrentPage(1); }}>
                  <option value="">Todas las etiquetas</option>
                  {todas.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              ) : null;
            })()}
            <button className="btn-secondary" onClick={exportarClientes}>
              📊 Excel
            </button>
            <button className="btn-secondary" onClick={enviarRecordatorios} disabled={enviandoRecordatorios}>
              🔔 {enviandoRecordatorios ? "Enviando…" : "Recordar renovación"}
            </button>
            <button className="btn-primary" onClick={cargarClientes}>
              🔄 Actualizar
            </button>
          </div>

          <div className="adm-filtros">
            {(
              [
                ["todos", "Todos"],
                ["activa", "Activos"],
                ["prueba", "En prueba"],
                ["por_vencer", "Por vencer"],
                ["vencida", "Vencidos"],
                ["bloqueada", "Bloqueados"],
                ["sin_vencimiento", "Sin vencimiento"],
                ["inactivos", "Sin ventas 30 días"],
              ] as [Filtro, string][]
            ).map(([f, t]) => (
              <button key={f} type="button" className={`adm-filtro ${filtro === f ? "on" : ""}`} onClick={() => elegirFiltro(f)}>
                {t} <span>{conteoFiltro(f)}</span>
              </button>
            ))}
          </div>

          {cargando ? (
            <div className="loading">Cargando clientes...</div>
          ) : paginatedClientes.length === 0 ? (
            <div className="loading">No hay clientes para mostrar</div>
          ) : (
            <>
              <table className="clients-table">
                <thead>
                  <tr>
                    <th>Empresa</th>
                    <th>Estado</th>
                    <th>Plan</th>
                    <th>Vence</th>
                    <th>Uso este mes</th>
                    <th>Pagado</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedClientes.map((cliente) => (
                    <tr key={cliente.id} className="fila-cliente" onClick={() => setFichaId(cliente.id)}>
                      <td>
                        <strong>{cliente.nombre}</strong>
                        {(cliente.etiquetas ?? []).map((t) => (
                          <span key={t} className="ap-etiqueta" style={{ marginLeft: 6 }}>
                            {t}
                          </span>
                        ))}
                        <div className="celda-sub">
                          {cliente.nombre_admin} · {cliente.email_admin}
                        </div>
                      </td>
                      <td>
                        <span className={`status-badge estado-${cliente.estado}`}>{NOMBRE_ESTADO[cliente.estado] ?? cliente.estado}</span>
                      </td>
                      <td>{cliente.plan_nombre}</td>
                      <td>
                        <div>{cliente.fecha_vencimiento ? fecha(cliente.fecha_vencimiento) : "No vence"}</div>
                        <span
                          className={`days-remaining ${
                            cliente.dias_restantes === null
                              ? "days-high"
                              : cliente.dias_restantes <= 7
                                ? "days-low"
                                : cliente.dias_restantes <= 30
                                  ? "days-medium"
                                  : "days-high"
                          }`}
                        >
                          {textoDias(cliente.dias_restantes)}
                        </span>
                      </td>
                      <td>
                        <div>
                          {cliente.ventas_mes} venta{cliente.ventas_mes === 1 ? "" : "s"} · {pesos(cliente.ventas_mes_total)}
                        </div>
                        <div className="celda-sub">
                          {cliente.ultima_venta ? `Última: ${fecha(cliente.ultima_venta)}` : "Sin ventas aún"} · {cliente.usuarios_activos}/
                          {cliente.limite_usuarios} usuarios
                        </div>
                      </td>
                      <td>
                        <div>{pesos(cliente.total_pagado)}</div>
                        {cliente.ultimo_pago && <div className="celda-sub">Último: {fecha(cliente.ultimo_pago)}</div>}
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div className="action-menu-container">
                          <button
                            className="action-menu-btn"
                            onClick={() =>
                              setOpenActionsMenu(
                                openActionsMenu === cliente.id ? null : cliente.id
                              )
                            }
                          >
                            ⋮
                          </button>

                          {openActionsMenu === cliente.id && (
                            <div className="action-menu-dropdown">
                              <div
                                className="action-menu-item"
                                onClick={() => {
                                  handleResetPassword(cliente.id);
                                  setOpenActionsMenu(null);
                                }}
                              >
                                <span>🔑</span> Resetear Contraseña
                              </div>

                              <div
                                className="action-menu-item"
                                onClick={() => {
                                  setSelectedClient(cliente);
                                  setShowExtendModal(true);
                                  setOpenActionsMenu(null);
                                }}
                              >
                                <span>⏱️</span> Agregar días
                              </div>

                              <div
                                className="action-menu-item danger"
                                onClick={() => {
                                  setSelectedClient(cliente);
                                  setShowBlockModal(true);
                                  setOpenActionsMenu(null);
                                }}
                              >
                                <span>{cliente.bloqueada_por_admin ? "🔓" : "🔒"}</span>
                                {cliente.bloqueada_por_admin
                                  ? "Desbloquear Cliente"
                                  : "Bloquear Cliente"}
                              </div>

                              <div
                                className="action-menu-item"
                                onClick={() => {
                                  setFichaId(cliente.id);
                                  setOpenActionsMenu(null);
                                }}
                              >
                                <span>📋</span> Ver ficha y suscripción
                              </div>

                              <div
                                className="action-menu-item"
                                onClick={() => {
                                  setSelectedClientForEmail({
                                    usuarioId: cliente.usuario_admin_id,
                                    nombre: cliente.nombre,
                                    adminEmail: cliente.email_admin,
                                    adminNombre: cliente.nombre_admin
                                  });
                                  setShowEmailModal(true);
                                  setOpenActionsMenu(null);
                                }}
                              >
                                <span>✉️</span> Enviar Correo
                              </div>

                              <div
                                className="action-menu-item danger"
                                onClick={() => {
                                  const confirmed = window.confirm(
                                    `¿Estás seguro de eliminar esta empresa y todos sus usuarios?\n\nEmpresa: ${cliente.nombre}\nEsta acción no se puede deshacer.`
                                  );
                                  if (confirmed) {
                                    handleHardDelete(cliente.id, cliente.nombre);
                                  }
                                  setOpenActionsMenu(null);
                                }}
                              >
                                <span>🗑️</span> Eliminar Definitivamente
                              </div>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Pagination */}
              <div className="pagination-controls">
                <div className="items-per-page">
                  <label>Mostrar:</label>
                  <select
                    value={itemsPerPage}
                    onChange={(e) => {
                      setItemsPerPage(Number(e.target.value));
                      setCurrentPage(1);
                    }}
                  >
                    <option value={5}>5</option>
                    <option value={10}>10</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                  </select>
                </div>

                <div className="pagination-info">
                  Mostrando {startIndex + 1} a {Math.min(endIndex, clientesFiltrados.length)} de{" "}
                  {clientesFiltrados.length}
                </div>

                <div style={{ display: "flex", gap: "8px" }}>
                  <button
                    className="btn-secondary"
                    onClick={() => setCurrentPage(Math.max(1, currentPage - 1))}
                    disabled={currentPage === 1}
                  >
                    ← Anterior
                  </button>
                  <span style={{ padding: "8px 12px", fontWeight: 600, color: "#0f172a" }}>
                    Página {currentPage} de {totalPages}
                  </span>
                  <button
                    className="btn-secondary"
                    onClick={() => setCurrentPage(Math.min(totalPages, currentPage + 1))}
                    disabled={currentPage === totalPages}
                  >
                    Siguiente →
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {fichaId && (
          <FichaCliente
            empresaId={fichaId}
            onCerrar={() => setFichaId(null)}
            onCambio={cargarClientes}
            onBloquear={() => {
              const c = clientes.find((x) => x.id === fichaId);
              if (c) {
                setSelectedClient(c);
                setShowBlockModal(true);
              }
            }}
            onResetPassword={() => {
              if (window.confirm("Se generará una contraseña temporal para el administrador de este negocio. ¿Continuar?")) {
                handleResetPassword(fichaId);
              }
            }}
            onCorreo={() => {
              const c = clientes.find((x) => x.id === fichaId);
              if (c) {
                setSelectedClientForEmail({
                  usuarioId: c.usuario_admin_id,
                  nombre: c.nombre,
                  adminEmail: c.email_admin,
                  adminNombre: c.nombre_admin,
                });
                setShowEmailModal(true);
              }
            }}
          />
        )}

        {/* MODAL: Crear Cliente */}
        {showCreateModal && (
          <div className="modal-overlay" onClick={() => setShowCreateModal(false)}>
            <div className="modal-content" onClick={(e) => e.stopPropagation()}>
              <h3 className="modal-header">➕ Crear Nuevo Cliente</h3>
              <p className="modal-subtitle">Añade una nueva empresa al sistema</p>

              <div className="form-group">
                <label className="form-label">Nombre de Empresa</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Mi Empresa S.A."
                  value={formData.nombre}
                  onChange={(e) => setFormData({ ...formData, nombre: e.target.value })}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Email Admin</label>
                <input
                  type="email"
                  className="form-input"
                  placeholder="admin@empresa.com"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Nombre Admin</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Juan Pérez"
                  value={formData.nombreAdmin}
                  onChange={(e) => setFormData({ ...formData, nombreAdmin: e.target.value })}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Plan de Suscripción</label>
                <select
                  className="form-select"
                  value={formData.plan}
                  onChange={(e) => setFormData({ ...formData, plan: e.target.value })}
                >
                  <option value="prueba">Prueba (14 días)</option>
                  <option value="mensual">Mensual (30 días)</option>
                  <option value="trimestral">Trimestral (90 días)</option>
                  <option value="anual">Anual (1 año)</option>
                </select>
              </div>

              <div className="modal-actions">
                <button className="btn-secondary" onClick={() => setShowCreateModal(false)}>
                  Cancelar
                </button>
                <button
                  className="btn-primary"
                  onClick={handleCreateCliente}
                >
                  Crear Cliente
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MODAL: Extender Licencia */}
        {showExtendModal && selectedClient && (
          <div className="modal-overlay" onClick={() => setShowExtendModal(false)}>
            <div className="modal-content" onClick={(e) => e.stopPropagation()}>
              <h3 className="modal-header">⏱️ Extender Licencia</h3>
              <p className="modal-subtitle">{selectedClient.nombre}</p>

              <div className="form-group">
                <label className="form-label">Días a Agregar</label>
                <input
                  type="number"
                  className="form-input"
                  placeholder="30"
                  value={formData.diasExtensión}
                  onChange={(e) =>
                    setFormData({ ...formData, diasExtensión: Number(e.target.value) })
                  }
                />
              </div>

              <div className="modal-actions">
                <button className="btn-secondary" onClick={() => setShowExtendModal(false)}>
                  Cancelar
                </button>
                <button
                  className="btn-primary"
                  onClick={() => handleExtendLicense(selectedClient.id)}
                >
                  Extender
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MODAL: Reset Password */}
        {showPasswordModal && (
          <div className="modal-overlay" onClick={() => setShowPasswordModal(false)}>
            <div className="modal-content" onClick={(e) => e.stopPropagation()}>
              <h3 className="modal-header">🔑 Contraseña Temporal</h3>
              <p className="modal-subtitle">
                Copia esta contraseña y compártela con el cliente
              </p>

              <div className="password-display">
                <span>{generatedPassword}</span>
                <button
                  className="copy-btn"
                  onClick={() => {
                    navigator.clipboard.writeText(generatedPassword);
                  }}
                >
                  Copiar
                </button>
              </div>

              <div className="modal-actions">
                <button className="btn-primary" onClick={() => setShowPasswordModal(false)}>
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MODAL: Bloquear Cliente */}
        {showBlockModal && selectedClient && (
          <div className="modal-overlay" onClick={() => setShowBlockModal(false)}>
            <div className="modal-content" onClick={(e) => e.stopPropagation()}>
              <h3 className="modal-header">
                {selectedClient.bloqueada_por_admin ? "🔓 Desbloquear" : "🔒 Bloquear"}
              </h3>
              <p className="modal-subtitle">{selectedClient.nombre}</p>

              {!selectedClient.bloqueada_por_admin && (
                <div className="form-group">
                  <label className="form-label">Razón del Bloqueo</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Ej: No pago o violación de términos"
                    value={formData.razonBloqueo}
                    onChange={(e) => setFormData({ ...formData, razonBloqueo: e.target.value })}
                  />
                </div>
              )}

              <div className="modal-actions">
                <button className="btn-secondary" onClick={() => setShowBlockModal(false)}>
                  Cancelar
                </button>
                <button
                  className="btn-primary"
                  onClick={() =>
                    handleToggleBlock(
                      selectedClient.id,
                      !selectedClient.bloqueada_por_admin
                    )
                  }
                >
                  {selectedClient.bloqueada_por_admin ? "Desbloquear" : "Bloquear"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* DRAWER: Auditoría */}
        {showAuditDrawer && (
          <>
            <div className="drawer-overlay" onClick={() => setShowAuditDrawer(false)} />
            <div className="drawer">
              <div className="drawer-header">
                <h3 className="drawer-title">📋 Registro de Auditoría</h3>
                <button
                  className="drawer-close"
                  onClick={() => setShowAuditDrawer(false)}
                >
                  ✕
                </button>
              </div>
              <div className="drawer-content">
                {auditLogs.length === 0 ? (
                  <div style={{ textAlign: "center", color: "#94a3b8", padding: "32px 0" }}>
                    No hay registros de auditoría
                  </div>
                ) : (
                  auditLogs.map((log) => (
                    <div key={log.id} className="audit-log-item">
                      <div className="audit-action">{log.accion}</div>
                      <div style={{ color: "#64748b" }}>Por: {log.usuario}</div>
                      <div style={{ color: "#94a3b8", fontSize: "12px", marginTop: "4px" }}>
                        {log.detalles}
                      </div>
                      <div className="audit-meta">{new Date(log.fecha).toLocaleString()}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </>
        )}

        {/* MODAL: Enviar Correo */}
        {showEmailModal && selectedClientForEmail && (
          <>
            <div
              style={{
                position: "fixed",
                inset: 0,
                backgroundColor: "rgba(0, 0, 0, 0.5)",
                backdropFilter: "blur(4px)",
                zIndex: 999,
                display: "flex",
                alignItems: "center",
                justifyContent: "center"
              }}
              onClick={() => !enviadoCorreo && setShowEmailModal(false)}
            />
            <div
              style={{
                position: "fixed",
                inset: 0,
                zIndex: 1000,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                pointerEvents: "none"
              }}
            >
              <div
                style={{
                  backgroundColor: "white",
                  borderRadius: "12px",
                  boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1)",
                  width: "90%",
                  maxWidth: "600px",
                  maxHeight: "90vh",
                  overflowY: "auto",
                  pointerEvents: "auto"
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <div style={{ padding: "24px", borderBottom: "1px solid #e5e7eb" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <h2 style={{ fontSize: "20px", fontWeight: "600", margin: 0 }}>✉️ Enviar Correo</h2>
                    <button
                      onClick={() => !enviadoCorreo && setShowEmailModal(false)}
                      disabled={enviadoCorreo}
                      style={{
                        background: "none",
                        border: "none",
                        fontSize: "20px",
                        cursor: !enviadoCorreo ? "pointer" : "not-allowed",
                        opacity: enviadoCorreo ? 0.5 : 1
                      }}
                    >
                      ✕
                    </button>
                  </div>
                </div>

                {enviadoCorreo ? (
                  <div style={{ padding: "48px 24px", textAlign: "center" }}>
                    <div style={{ fontSize: "56px", marginBottom: "16px" }}>✅</div>
                    <p style={{ color: "#16a34a", fontWeight: "600", fontSize: "16px", margin: 0 }}>
                      Correo enviado exitosamente
                    </p>
                    <p style={{ color: "#666", marginTop: "8px", fontSize: "14px", margin: 0 }}>
                      a {selectedClientForEmail?.adminEmail}
                    </p>
                  </div>
                ) : (
                  <div style={{ padding: "24px" }}>
                    <div style={{ marginBottom: "20px" }}>
                      <label style={{ display: "block", fontSize: "12px", fontWeight: "600", color: "#666", marginBottom: "8px" }}>
                        EMPRESA
                      </label>
                      <p style={{ color: "#0f172a", fontWeight: "500", margin: "0 0 4px 0", fontSize: "15px" }}>
                        {selectedClientForEmail?.nombre}
                      </p>
                      <p style={{ color: "#666", fontSize: "13px", margin: 0 }}>
                        Administrador: {selectedClientForEmail?.adminNombre} ({selectedClientForEmail?.adminEmail})
                      </p>
                    </div>

                    <div style={{ marginBottom: "20px" }}>
                      <label style={{ display: "block", fontSize: "12px", fontWeight: "600", color: "#666", marginBottom: "8px" }}>
                        TIPO DE PLANTILLA
                      </label>
                      <select
                        value={emailFormData.tipoPlantilla}
                        onChange={(e) => {
                          setEmailFormData({
                            ...emailFormData,
                            tipoPlantilla: e.target.value,
                            asunto: "",
                            mensaje: ""
                          });
                        }}
                        style={{
                          width: "100%",
                          padding: "10px 12px",
                          borderRadius: "6px",
                          border: "1px solid #d1d5db",
                          fontSize: "14px",
                          fontFamily: "inherit"
                        }}
                      >
                        <option value="BIENVENIDA">Correo de Bienvenida (con datos de acceso)</option>
                        <option value="CREDENCIALES">Reenviar Credenciales (Generar nueva contraseña)</option>
                        <option value="AVISO">Aviso del Sistema</option>
                        <option value="PERSONALIZADO">Mensaje Personalizado (HTML)</option>
                        <option value="HTML_PLANTILLA">Plantilla HTML Prediseñada</option>
                      </select>
                    </div>

                    {emailFormData.tipoPlantilla === "BIENVENIDA" && (
                      <div style={{
                        background: "#eff6ff",
                        border: "1px solid #bfdbfe",
                        borderRadius: "6px",
                        padding: "12px",
                        marginBottom: "20px",
                        color: "#1e40af",
                        fontSize: "13px"
                      }}>
                        ✉️ Envía el correo de bienvenida con el logo de CENTRALA, el enlace a la plataforma y los datos de acceso.
                        Se generará una contraseña temporal nueva (la anterior dejará de funcionar).
                      </div>
                    )}

                    {emailFormData.tipoPlantilla === "CREDENCIALES" && (
                      <div style={{
                        background: "#eff6ff",
                        border: "1px solid #bfdbfe",
                        borderRadius: "6px",
                        padding: "12px",
                        marginBottom: "20px",
                        color: "#1e40af",
                        fontSize: "13px"
                      }}>
                        ⚠️ Esto generará una nueva contraseña y la enviará al administrador
                      </div>
                    )}

                    {emailFormData.tipoPlantilla === "AVISO" && (
                      <>
                        <div style={{ marginBottom: "16px" }}>
                          <label style={{ display: "block", fontSize: "12px", fontWeight: "600", color: "#666", marginBottom: "8px" }}>
                            ASUNTO
                          </label>
                          <input
                            type="text"
                            placeholder="Ej: Actualización importante"
                            value={emailFormData.asunto}
                            onChange={(e) =>
                              setEmailFormData({ ...emailFormData, asunto: e.target.value })
                            }
                            style={{
                              width: "100%",
                              padding: "10px 12px",
                              borderRadius: "6px",
                              border: "1px solid #d1d5db",
                              fontSize: "14px",
                              fontFamily: "inherit",
                              boxSizing: "border-box"
                            }}
                          />
                        </div>

                        <div style={{ marginBottom: "20px" }}>
                          <label style={{ display: "block", fontSize: "12px", fontWeight: "600", color: "#666", marginBottom: "8px" }}>
                            MENSAJE
                          </label>
                          <textarea
                            placeholder="Escribe tu mensaje..."
                            rows={6}
                            value={emailFormData.mensaje}
                            onChange={(e) =>
                              setEmailFormData({ ...emailFormData, mensaje: e.target.value })
                            }
                            style={{
                              width: "100%",
                              padding: "10px 12px",
                              borderRadius: "6px",
                              border: "1px solid #d1d5db",
                              fontSize: "14px",
                              fontFamily: "inherit",
                              boxSizing: "border-box",
                              resize: "vertical"
                            }}
                          />
                        </div>
                      </>
                    )}

                    {emailFormData.tipoPlantilla === "PERSONALIZADO" && (
                      <>
                        <div style={{ marginBottom: "16px" }}>
                          <label style={{ display: "block", fontSize: "12px", fontWeight: "600", color: "#666", marginBottom: "8px" }}>
                            ASUNTO
                          </label>
                          <input
                            type="text"
                            placeholder="Ej: Información importante"
                            value={emailFormData.asunto}
                            onChange={(e) =>
                              setEmailFormData({ ...emailFormData, asunto: e.target.value })
                            }
                            style={{
                              width: "100%",
                              padding: "10px 12px",
                              borderRadius: "6px",
                              border: "1px solid #d1d5db",
                              fontSize: "14px",
                              fontFamily: "inherit",
                              boxSizing: "border-box"
                            }}
                          />
                        </div>

                        <div style={{ marginBottom: "20px" }}>
                          <label style={{ display: "block", fontSize: "12px", fontWeight: "600", color: "#666", marginBottom: "8px" }}>
                            CONTENIDO HTML
                          </label>
                          <textarea
                            placeholder="Puedes escribir HTML puro o texto simple..."
                            rows={8}
                            value={emailFormData.mensaje}
                            onChange={(e) =>
                              setEmailFormData({ ...emailFormData, mensaje: e.target.value })
                            }
                            style={{
                              width: "100%",
                              padding: "10px 12px",
                              borderRadius: "6px",
                              border: "1px solid #d1d5db",
                              fontSize: "13px",
                              fontFamily: "monospace",
                              boxSizing: "border-box",
                              resize: "vertical"
                            }}
                          />
                          <small style={{ color: "#666", marginTop: "4px", display: "block" }}>
                            Soporta HTML. Ej: &lt;h2&gt;Hola&lt;/h2&gt;&lt;p&gt;Tu mensaje&lt;/p&gt;
                          </small>
                        </div>
                      </>
                    )}

                    {emailFormData.tipoPlantilla === "HTML_PLANTILLA" && (
                      <>
                        <div style={{ marginBottom: "16px" }}>
                          <label style={{ display: "block", fontSize: "12px", fontWeight: "600", color: "#666", marginBottom: "8px" }}>
                            ASUNTO
                          </label>
                          <input
                            type="text"
                            placeholder="Ej: Bienvenido a Centrala"
                            value={emailFormData.asunto}
                            onChange={(e) =>
                              setEmailFormData({ ...emailFormData, asunto: e.target.value })
                            }
                            style={{
                              width: "100%",
                              padding: "10px 12px",
                              borderRadius: "6px",
                              border: "1px solid #d1d5db",
                              fontSize: "14px",
                              fontFamily: "inherit",
                              boxSizing: "border-box"
                            }}
                          />
                        </div>

                        <div style={{ marginBottom: "20px" }}>
                          <label style={{ display: "block", fontSize: "12px", fontWeight: "600", color: "#666", marginBottom: "8px" }}>
                            CONTENIDO (Markdown/HTML)
                          </label>
                          <textarea
                            placeholder="Selecciona una plantilla prediseñada o crea la tuya..."
                            rows={8}
                            value={emailFormData.mensaje}
                            onChange={(e) =>
                              setEmailFormData({ ...emailFormData, mensaje: e.target.value })
                            }
                            style={{
                              width: "100%",
                              padding: "10px 12px",
                              borderRadius: "6px",
                              border: "1px solid #d1d5db",
                              fontSize: "13px",
                              fontFamily: "monospace",
                              boxSizing: "border-box",
                              resize: "vertical"
                            }}
                          />
                          <div style={{ marginTop: "8px", fontSize: "12px", color: "#666" }}>
                            <button
                              type="button"
                              onClick={() => setEmailFormData({
                                ...emailFormData,
                                mensaje: `<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e0e0e0; border-radius: 8px;">
  <h2 style="color: #0f172a; margin-top: 0;">Hola</h2>
  <p style="color: #666; line-height: 1.6;">Tu mensaje aquí...</p>
  <p style="color: #999; font-size: 12px; margin-top: 20px;">Equipo Centrala POS</p>
</div>`
                              })}
                              style={{
                                background: "#f3f4f6",
                                border: "1px solid #d1d5db",
                                padding: "4px 8px",
                                borderRadius: "4px",
                                cursor: "pointer",
                                fontSize: "12px"
                              }}
                            >
                              Usar plantilla básica
                            </button>
                          </div>
                        </div>
                      </>
                    )}

                    <div style={{ display: "flex", gap: "12px", justifyContent: "flex-end" }}>
                      <button
                        onClick={() => setShowEmailModal(false)}
                        disabled={enviadoCorreo}
                        style={{
                          padding: "10px 20px",
                          borderRadius: "6px",
                          border: "1px solid #d1d5db",
                          background: "white",
                          color: "#0f172a",
                          cursor: "pointer",
                          fontSize: "14px",
                          fontWeight: "500"
                        }}
                      >
                        Cancelar
                      </button>
                      <button
                        onClick={handleSendEmail}
                        disabled={cargando || (!["CREDENCIALES", "BIENVENIDA"].includes(emailFormData.tipoPlantilla) && (!emailFormData.asunto || !emailFormData.mensaje))}
                        style={{
                          padding: "10px 20px",
                          borderRadius: "6px",
                          border: "none",
                          background: (cargando || (!["CREDENCIALES", "BIENVENIDA"].includes(emailFormData.tipoPlantilla) && (!emailFormData.asunto || !emailFormData.mensaje))) ? "#ccc" : "#3b82f6",
                          color: "white",
                          cursor: (cargando || (!["CREDENCIALES", "BIENVENIDA"].includes(emailFormData.tipoPlantilla) && (!emailFormData.asunto || !emailFormData.mensaje))) ? "not-allowed" : "pointer",
                          fontSize: "14px",
                          fontWeight: "500"
                        }}
                      >
                        {cargando ? "Enviando..." : "Enviar Correo"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
}
