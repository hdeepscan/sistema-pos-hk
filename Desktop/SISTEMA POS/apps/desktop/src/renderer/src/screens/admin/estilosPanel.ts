// Estilos compartidos por todas las páginas del panel de CENTRALA (clientes, ficha, alertas...).
export const estilosPanel = `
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
