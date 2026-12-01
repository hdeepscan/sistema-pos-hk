import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { useSesionStore } from "../lib/store";
import { electronAPI } from "../lib/electron-api";
import { Pagination } from "../components/Pagination";
import FichaCliente, { NOMBRE_ESTADO, fecha, pesos, textoDias } from "../components/admin/FichaCliente";
import { exportarExcel } from "../lib/export";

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

const styles = `
  .admin-container {
    min-height: 100vh;
    background: #FFFFFF;
    background-size: 200% 100%;
    animation: subtleShineAdmin 8s ease-in-out infinite;
    padding: 32px;
  }

  @keyframes subtleShineAdmin {
    0% {
      background: linear-gradient(90deg, #FFFFFF 0%, #F9FAFB 50%, #FFFFFF 100%);
      background-position: -200% center;
    }
    50% {
      background: linear-gradient(90deg, #FFFFFF 0%, #F8F9FA 50%, #FFFFFF 100%);
      background-position: 200% center;
    }
    100% {
      background: linear-gradient(90deg, #FFFFFF 0%, #F9FAFB 50%, #FFFFFF 100%);
      background-position: -200% center;
    }
  }

  .admin-header {
    max-width: 1400px;
    margin: 0 auto 32px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
  }

  .admin-header h1 {
    font-size: 32px;
    font-weight: 700;
    color: #0f172a;
    margin: 0;
    font-family: "Montserrat", sans-serif;
  }

  .header-actions {
    display: flex;
    gap: 12px;
  }

  .btn-primary {
    background: #3B82F6;
    color: white;
    border: none;
    border-radius: 10px;
    padding: 10px 18px;
    font-weight: 600;
    font-size: 13px;
    text-transform: uppercase;
    cursor: pointer;
    transition: all 0.3s ease;
    box-shadow: 0 4px 12px rgba(59, 130, 246, 0.3);
  }

  .btn-primary:hover {
    background: #2563EB;
    transform: translateY(-2px);
    box-shadow: 0 6px 16px rgba(59, 130, 246, 0.4);
  }

  .btn-secondary {
    background: #F9FAFB;
    color: #0f172a;
    border: 2px solid #E2E8F0;
    border-radius: 10px;
    padding: 8px 14px;
    font-weight: 600;
    font-size: 12px;
    cursor: pointer;
    transition: all 0.3s ease;
  }

  .btn-secondary:hover {
    border-color: #3B82F6;
    background: #FFFFFF;
  }

  .logout-btn {
    background: #3B82F6;
    color: white;
    border: none;
    border-radius: 10px;
    padding: 10px 20px;
    font-weight: 600;
    font-size: 13px;
    text-transform: uppercase;
    cursor: pointer;
    transition: all 0.3s ease;
    box-shadow: 0 4px 12px rgba(59, 130, 246, 0.3);
  }

  .logout-btn:hover {
    background: #2563EB;
    transform: translateY(-2px);
    box-shadow: 0 6px 16px rgba(59, 130, 246, 0.4);
  }

  /* ===== DASHBOARD KPI GRID ===== */
  .kpi-section {
    max-width: 1400px;
    margin: 0 auto 32px;
  }

  .kpi-section-title {
    font-size: 14px;
    font-weight: 700;
    color: #3B82F6;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    margin-bottom: 16px;
  }

  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
    gap: 16px;
    margin-bottom: 24px;
  }

  .kpi-card {
    background: #FFFFFF;
    border: 1px solid rgba(59, 130, 246, 0.08);
    border-radius: 16px;
    padding: 24px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
    transition: all 0.3s ease;
  }

  .kpi-card:hover {
    transform: translateY(-3px);
    box-shadow: 0 6px 16px rgba(59, 130, 246, 0.08);
    border-color: rgba(59, 130, 246, 0.15);
  }

  .kpi-label {
    font-size: 12px;
    color: #94a3b8;
    text-transform: uppercase;
    font-weight: 600;
    margin-bottom: 8px;
    letter-spacing: 0.3px;
  }

  .kpi-value {
    font-size: 32px;
    font-weight: 800;
    color: #3B82F6;
    margin-bottom: 4px;
  }

  .kpi-subtitle {
    font-size: 12px;
    color: #64748b;
    font-weight: 500;
  }

  .kpi-trend {
    font-size: 11px;
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid #E2E8F0;
  }

  .trend-positive {
    color: #16a34a;
  }

  .trend-negative {
    color: #dc2626;
  }

  .admin-section {
    background: #FFFFFF;
    border: 1px solid rgba(59, 130, 246, 0.08);
    border-radius: 16px;
    padding: 32px;
    max-width: 1400px;
    margin: 0 auto;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
  }

  .section-title {
    font-size: 22px;
    font-weight: 700;
    color: #0f172a;
    margin-bottom: 24px;
    font-family: "Montserrat", sans-serif;
  }

  .search-bar {
    margin-bottom: 24px;
    display: flex;
    gap: 12px;
  }

  .search-input {
    flex: 1;
    padding: 10px 14px;
    border: 2px solid #E2E8F0;
    border-radius: 10px;
    background: #F9FAFB;
    font-size: 14px;
    transition: all 0.3s;
    color: #0f172a;
  }

  .search-input::placeholder {
    color: #94a3b8;
  }

  .search-input:focus {
    outline: none;
    border-color: #3B82F6;
    background: #FFFFFF;
    box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.1);
  }

  .clients-table {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 24px;
  }

  .clients-table th {
    background: #3B82F6;
    color: white;
    padding: 14px;
    text-align: left;
    font-weight: 600;
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    border-radius: 10px 10px 0 0;
  }

  .clients-table td {
    padding: 14px;
    border-bottom: 1px solid rgba(0, 0, 0, 0.05);
    font-size: 14px;
  }

  .clients-table tr:last-child td {
    border-bottom: none;
  }

  .clients-table tr:hover {
    background: rgba(59, 130, 246, 0.04);
  }

  .status-badge {
    display: inline-block;
    padding: 6px 12px;
    border-radius: 8px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
  }

  .status-activa {
    background: rgba(34, 197, 94, 0.2);
    color: #16a34a;
  }

  .status-bloqueada {
    background: rgba(239, 68, 68, 0.2);
    color: #dc2626;
  }

  .status-prueba {
    background: rgba(59, 130, 246, 0.2);
    color: #2563eb;
  }

  .status-vencida {
    background: rgba(168, 85, 247, 0.2);
    color: #9333ea;
  }

  .action-menu-container {
    position: relative;
    display: inline-block;
  }

  .action-menu-btn {
    background: #F9FAFB;
    border: 2px solid #E2E8F0;
    color: #0f172a;
    padding: 8px 12px;
    border-radius: 8px;
    font-size: 16px;
    cursor: pointer;
    transition: all 0.2s;
    font-weight: 600;
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 40px;
    min-height: 40px;
  }

  .action-menu-btn:hover {
    background: #FFFFFF;
    border-color: #3B82F6;
    color: #3B82F6;
  }

  .action-menu-dropdown {
    position: absolute;
    top: 100%;
    right: 0;
    background: #FFFFFF;
    border: 1px solid #E2E8F0;
    border-radius: 12px;
    box-shadow: 0 10px 25px rgba(0, 0, 0, 0.1);
    min-width: 220px;
    z-index: 500;
    margin-top: 4px;
    overflow: hidden;
  }

  .action-menu-item {
    padding: 12px 16px;
    border-bottom: 1px solid #F1F5F9;
    cursor: pointer;
    font-size: 13px;
    color: #0f172a;
    transition: all 0.2s;
    display: flex;
    align-items: center;
    gap: 10px;
    font-weight: 500;
  }

  .action-menu-item:last-child {
    border-bottom: none;
  }

  .action-menu-item:hover {
    background: #F9FAFB;
    color: #3B82F6;
    padding-left: 20px;
  }

  .action-menu-item.danger:hover {
    background: rgba(239, 68, 68, 0.1);
    color: #dc2626;
  }

  .days-remaining {
    font-weight: 600;
  }

  .days-low {
    color: #dc2626;
  }

  .days-medium {
    color: #f97316;
  }

  .days-high {
    color: #16a34a;
  }

  /* ===== MODALS ===== */
  .modal-overlay {
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.5);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 1000;
    padding: 16px;
  }

  .modal-content {
    background: #FFFFFF;
    border-radius: 16px;
    padding: 32px;
    max-width: 500px;
    width: 100%;
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.15);
    animation: slideUp 0.3s ease;
  }

  @keyframes slideUp {
    from {
      opacity: 0;
      transform: translateY(20px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  .modal-header {
    font-size: 22px;
    font-weight: 700;
    color: #0f172a;
    margin-bottom: 16px;
    font-family: "Montserrat", sans-serif;
  }

  .modal-subtitle {
    font-size: 13px;
    color: #64748b;
    margin-bottom: 24px;
  }

  .form-group {
    margin-bottom: 16px;
  }

  .form-label {
    font-size: 12px;
    font-weight: 700;
    color: #1e293b;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    margin-bottom: 6px;
    display: block;
  }

  .form-input,
  .form-select {
    width: 100%;
    padding: 10px 14px;
    border: 2px solid #E2E8F0;
    border-radius: 10px;
    background: #F9FAFB;
    font-size: 14px;
    color: #0f172a;
    transition: all 0.3s;
    font-family: inherit;
  }

  .form-input::placeholder {
    color: #94a3b8;
  }

  .form-input:focus,
  .form-select:focus {
    outline: none;
    border-color: #3B82F6;
    background: #FFFFFF;
    box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.1);
  }

  .modal-actions {
    display: flex;
    gap: 12px;
    margin-top: 24px;
  }

  .modal-actions button {
    flex: 1;
  }

  .loading {
    text-align: center;
    padding: 40px;
    color: #64748b;
  }

  .error {
    background: rgba(239, 68, 68, 0.1);
    border: 1px solid rgba(239, 68, 68, 0.3);
    color: #dc2626;
    padding: 16px;
    border-radius: 12px;
    margin-bottom: 16px;
    font-size: 13px;
  }

  .success {
    background: rgba(34, 197, 94, 0.1);
    border: 1px solid rgba(34, 197, 94, 0.3);
    color: #16a34a;
    padding: 16px;
    border-radius: 12px;
    margin-bottom: 16px;
    font-size: 13px;
  }

  .pagination-controls {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-top: 24px;
    padding-top: 16px;
    border-top: 1px solid rgba(0, 0, 0, 0.05);
  }

  .items-per-page {
    display: flex;
    align-items: center;
    gap: 12px;
    font-size: 13px;
  }

  .items-per-page select {
    padding: 8px 12px;
    border: 2px solid #E2E8F0;
    border-radius: 8px;
    background: #F9FAFB;
    cursor: pointer;
    color: #0f172a;
  }

  .pagination-info {
    font-size: 13px;
    color: #64748b;
    font-weight: 500;
  }

  .password-display {
    background: #EFF6FF;
    border: 2px solid #3B82F6;
    border-radius: 10px;
    padding: 16px;
    margin: 16px 0;
    font-family: "Courier New", monospace;
    font-size: 14px;
    font-weight: 600;
    color: #3B82F6;
    word-break: break-all;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  .copy-btn {
    background: #3B82F6;
    color: white;
    border: none;
    padding: 6px 12px;
    border-radius: 6px;
    cursor: pointer;
    font-size: 12px;
    font-weight: 600;
    flex-shrink: 0;
  }

  .copy-btn:hover {
    background: #2563EB;
  }

  .drawer-overlay {
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.5);
    z-index: 999;
  }

  .drawer {
    position: fixed;
    right: 0;
    top: 0;
    bottom: 0;
    width: 500px;
    background: #FFFFFF;
    box-shadow: -10px 0 40px rgba(0, 0, 0, 0.15);
    animation: slideInRight 0.3s ease;
    overflow-y: auto;
    z-index: 1000;
  }

  @keyframes slideInRight {
    from {
      transform: translateX(100%);
    }
    to {
      transform: translateX(0);
    }
  }

  .drawer-header {
    padding: 24px;
    border-bottom: 1px solid #E2E8F0;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  .drawer-title {
    font-size: 18px;
    font-weight: 700;
    color: #0f172a;
    font-family: "Montserrat", sans-serif;
  }

  .drawer-close {
    background: none;
    border: none;
    font-size: 24px;
    cursor: pointer;
    color: #64748b;
  }

  .drawer-content {
    padding: 24px;
  }

  .audit-log-item {
    padding: 16px;
    border-bottom: 1px solid #E2E8F0;
    font-size: 13px;
  }

  .audit-log-item:last-child {
    border-bottom: none;
  }

  .audit-action {
    font-weight: 600;
    color: #3B82F6;
    margin-bottom: 4px;
  }

  .audit-meta {
    color: #94a3b8;
    font-size: 12px;
    margin-top: 8px;
  }

  .adm-kpis { grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); }
  .adm-emisor { margin-top: -8px; padding: 12px 16px; border-radius: 12px; background: #fef3c7; color: #78350f; font-size: 14px; }
  .adm-emisor.ok { background: #dcfce7; color: #14532d; }
  .kpi-click { text-align: left; cursor: pointer; font: inherit; }
  .kpi-click:hover { border-color: #3b82f6; transform: translateY(-2px); }
  .kpi-alerta .kpi-value { color: #d97706; }
  .kpi-peligro .kpi-value { color: #dc2626; }
  .search-bar { flex-wrap: wrap; }
  .search-input { min-width: 220px; }
  .adm-orden { width: auto; min-width: 170px; }
  .adm-filtros { display: flex; flex-wrap: wrap; gap: 8px; margin: -8px 0 20px; }
  .adm-filtro {
    border: 1px solid #e2e8f0; background: #fff; color: #334155; border-radius: 999px;
    padding: 6px 12px; font-size: 13px; font-weight: 600; cursor: pointer;
  }
  .adm-filtro span { background: #f1f5f9; border-radius: 999px; padding: 1px 7px; margin-left: 4px; font-size: 12px; }
  .adm-filtro.on { background: #2563eb; border-color: #2563eb; color: #fff; }
  .adm-filtro.on span { background: rgba(255,255,255,.25); }
  .fila-cliente { cursor: pointer; }
  .fila-cliente:hover td { background: #f8fafc; }
  .celda-sub { font-size: 12px; color: #64748b; margin-top: 2px; }
  .estado-activa { background: rgba(34,197,94,.15); color: #15803d; }
  .estado-prueba { background: rgba(59,130,246,.15); color: #1d4ed8; }
  .estado-por_vencer { background: rgba(245,158,11,.18); color: #b45309; }
  .estado-vencida { background: rgba(239,68,68,.15); color: #b91c1c; }
  .estado-bloqueada { background: #0f172a; color: #fff; }
  .estado-sin_vencimiento { background: #f1f5f9; color: #475569; }

  .fc-drawer { width: 620px; max-width: 100%; }
  .fc-sub { font-size: 13px; color: #64748b; margin-top: 2px; }
  .fc-aviso { margin: 12px 24px 0; padding: 10px 14px; border-radius: 10px; background: #dcfce7; color: #166534; font-weight: 600; font-size: 14px; }
  .fc-estado { border-radius: 14px; padding: 16px; margin-bottom: 14px; background: #f1f5f9; }
  .fc-estado-activa { background: #dcfce7; }
  .fc-estado-prueba { background: #dbeafe; }
  .fc-estado-por_vencer { background: #fef3c7; }
  .fc-estado-vencida, .fc-estado-bloqueada { background: #fee2e2; }
  .fc-estado-titulo { font-weight: 700; font-size: 16px; color: #0f172a; }
  .fc-estado-texto { font-size: 14px; color: #334155; margin-top: 4px; }
  .fc-acciones { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
  .fc-acciones button { padding: 8px 12px; font-size: 13px; }
  .fc-peligro { color: #dc2626 !important; }
  .fc-form { display: flex; flex-direction: column; gap: 10px; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px; margin-bottom: 16px; background: #f8fafc; }
  .fc-form label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; font-weight: 600; color: #334155; flex: 1; min-width: 0; }
  .fc-form .form-input, .fc-form .form-select { width: 100%; box-sizing: border-box; }
  .fc-fila { display: flex; gap: 10px; }
  .fc-ayuda { margin: 0; font-size: 13px; color: #475569; }
  .fc-chips { display: flex; gap: 6px; }
  .fc-chip { border: 1px solid #cbd5e1; background: #fff; border-radius: 999px; padding: 4px 12px; cursor: pointer; font-weight: 600; }
  .fc-chip.on { background: #2563eb; color: #fff; border-color: #2563eb; }
  .fc-tabs { display: flex; gap: 4px; border-bottom: 1px solid #e2e8f0; margin: 8px 0 14px; overflow-x: auto; }
  .fc-tab { background: none; border: none; padding: 10px 12px; font-weight: 600; color: #64748b; cursor: pointer; border-bottom: 2px solid transparent; white-space: nowrap; }
  .fc-tab.on { color: #2563eb; border-bottom-color: #2563eb; }
  .fc-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }
  .fc-dato { border: 1px solid #e2e8f0; border-radius: 12px; padding: 12px; }
  .fc-dato-titulo { font-size: 12px; color: #64748b; font-weight: 600; }
  .fc-dato-valor { font-size: 18px; font-weight: 700; color: #0f172a; margin-top: 2px; }
  .fc-dato-detalle { font-size: 12px; color: #475569; }
  .fc-h4 { margin: 18px 0 8px; font-size: 14px; color: #0f172a; }
  .fc-lista { list-style: none; margin: 0; padding: 0; }
  .fc-lista li { display: flex; justify-content: space-between; gap: 12px; padding: 10px 0; border-bottom: 1px solid #f1f5f9; font-size: 14px; }
  .fc-lista li > span:first-child { min-width: 0; overflow-wrap: anywhere; }
  .fc-lista small { color: #64748b; }
  .fc-der { text-align: right; white-space: nowrap; }
  .fc-ok { color: #15803d !important; font-weight: 600; }
  .fc-mal { color: #b91c1c !important; font-weight: 600; }
  .fc-vacio { text-align: center; color: #94a3b8; padding: 24px 0; }

  @media (max-width: 768px) {
    .fc-fila { flex-direction: column; }
    .fc-grid { grid-template-columns: 1fr 1fr; }
    .clients-table { display: block; overflow-x: auto; }
    .admin-header {
      flex-direction: column;
      align-items: flex-start;
    }

    .drawer {
      width: 100%;
      max-width: 100%;
    }

    .kpi-grid {
      grid-template-columns: 1fr;
    }

    .modal-content {
      padding: 24px;
    }
  }
`;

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
            <button className="btn-secondary" onClick={() => navigate("/centrala-admin/facturacion")}>
              🧾 Facturación electrónica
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
