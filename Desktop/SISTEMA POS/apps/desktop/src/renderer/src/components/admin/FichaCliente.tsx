import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { mensajeError } from "../../lib/errores";

// Ficha de un negocio en el panel de CENTRALA: suscripción, uso, usuarios, pagos e historial,
// con las acciones para manejar la suscripción.

export const NOMBRE_ESTADO: Record<string, string> = {
  activa: "Activa",
  prueba: "En prueba",
  por_vencer: "Por vencer",
  vencida: "Vencida",
  bloqueada: "Bloqueada",
  sin_vencimiento: "Sin vencimiento",
};

const NOMBRE_PLAN: Record<string, string> = {
  TRIAL_5D: "Prueba",
  MENSUAL: "Mensual",
  TRIMESTRAL: "Trimestral",
  ANUAL: "Anual",
  USUARIOS_ADICIONALES: "Usuarios adicionales",
  FACTURACION_ELECTRONICA: "Facturación electrónica",
};

const NOMBRE_ACCION: Record<string, string> = {
  CREAR_CLIENTE: "Cliente creado",
  EXTENDER_LICENCIA: "Días agregados",
  CAMBIAR_SUSCRIPCION: "Suscripción modificada",
  PAGO_MANUAL: "Pago manual registrado",
  RECORDATORIO_RENOVACION: "Recordatorio enviado",
  RESET_PASSWORD: "Contraseña reseteada",
  BLOQUEAR_CLIENTE: "Cliente bloqueado",
  DESBLOQUEAR_CLIENTE: "Cliente desbloqueado",
  ENVIAR_CORREO: "Correo enviado",
};

export const pesos = (n: number) => `$${Math.round(n || 0).toLocaleString("es-CO")}`;
export const fecha = (f?: string | null) =>
  f ? new Date(f).toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric" }) : "—";
const fechaHora = (f?: string | null) =>
  f ? new Date(f).toLocaleString("es-CO", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—";

export function textoDias(dias: number | null | undefined) {
  if (dias === null || dias === undefined) return "No vence";
  if (dias < 0) return `Venció hace ${Math.abs(dias)} día${Math.abs(dias) === 1 ? "" : "s"}`;
  if (dias === 0) return "Vence hoy";
  return `${dias} día${dias === 1 ? "" : "s"}`;
}

/** Fecha local YYYY-MM-DD para un <input type="date">. */
function aInputFecha(f?: string | null) {
  if (!f) return "";
  const d = new Date(f);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

type Ficha = {
  id: string;
  nombre: string;
  fechaRegistro: string;
  suscripcion: {
    plan: string;
    planNombre: string;
    estado: string;
    fechaVencimiento: string | null;
    diasRestantes: number | null;
    bloqueada: boolean;
    razonBloqueo: string | null;
    limiteUsuarios: number;
  };
  usuarios: { id: string; nombre: string; email: string; rol: string; activo: boolean; creadoEn: string }[];
  pagos: {
    id: string;
    referenciaPago: string;
    estado: string;
    monto: number;
    tipoPlan: string;
    metodoPago: string;
    fechaPago: string | null;
    creado: string;
    usuariosAdicionales: number;
    factura: { estado: string; numero: string | null; urlPdf: string | null; error: string | null } | null;
  }[];
  totalPagado: number;
  uso: {
    ventasMes: number;
    ventasMesTotal: number;
    ventasTotal: number;
    ultimaVenta: { fecha: string; total: number } | null;
    productos: number;
    clientes: number;
    sucursales: number;
  };
  integraciones: {
    shopify: string | null;
    metaAnuncios: boolean;
    mensajeria: { tipo: string; nombre: string }[];
    facturacionElectronica: { disponibles: number; periodoHasta: string | null } | null;
  };
  historial: { id: string; accion: string; detalles: string | null; fecha: string }[];
};

type Accion = null | "plan" | "fecha" | "dias" | "pago" | "usuarios";

export default function FichaCliente({
  empresaId,
  onCerrar,
  onCambio,
  onBloquear,
  onResetPassword,
  onCorreo,
}: {
  empresaId: string;
  onCerrar: () => void;
  onCambio: () => void;
  onBloquear: () => void;
  onResetPassword: () => void;
  onCorreo: () => void;
}) {
  const [ficha, setFicha] = useState<Ficha | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [tab, setTab] = useState<"resumen" | "usuarios" | "pagos" | "historial">("resumen");
  const [accion, setAccion] = useState<Accion>(null);
  const [guardando, setGuardando] = useState(false);
  const [form, setForm] = useState({
    plan: "MENSUAL",
    fecha: "",
    dias: 30,
    limite: 2,
    pagoPlan: "MENSUAL",
    monto: "",
    metodo: "Transferencia",
    referencia: "",
    nota: "",
  });

  async function cargar() {
    setError(null);
    try {
      const { data } = await api.get(`/admin/clientes/${empresaId}/ficha`);
      setFicha(data);
      setForm((f) => ({
        ...f,
        plan: data.suscripcion.plan,
        fecha: aInputFecha(data.suscripcion.fechaVencimiento),
        limite: data.suscripcion.limiteUsuarios,
        pagoPlan: data.suscripcion.plan === "TRIAL_5D" ? "MENSUAL" : data.suscripcion.plan,
      }));
    } catch (err) {
      setError(mensajeError(err, "No se pudo cargar la ficha"));
    }
  }

  useEffect(() => {
    cargar();
  }, [empresaId]);

  async function ejecutar(fn: () => Promise<unknown>, exito: string) {
    setGuardando(true);
    setError(null);
    try {
      await fn();
      setAviso(exito);
      setAccion(null);
      await cargar();
      onCambio();
      setTimeout(() => setAviso(null), 4000);
    } catch (err) {
      setError(mensajeError(err, "No se pudo guardar"));
    } finally {
      setGuardando(false);
    }
  }

  const s = ficha?.suscripcion;

  return (
    <>
      <div className="drawer-overlay" onClick={onCerrar} />
      <div className="drawer fc-drawer">
        <div className="drawer-header">
          <div>
            <h3 className="drawer-title">{ficha?.nombre ?? "Cargando…"}</h3>
            {ficha && <div className="fc-sub">Cliente desde {fecha(ficha.fechaRegistro)}</div>}
          </div>
          <button className="drawer-close" onClick={onCerrar} aria-label="Cerrar">
            ✕
          </button>
        </div>

        {error && <div className="error" style={{ margin: "12px 24px 0" }}>{error}</div>}
        {aviso && <div className="fc-aviso">{aviso}</div>}

        {!ficha || !s ? (
          !error && <div className="loading">Cargando…</div>
        ) : (
          <div className="drawer-content">
            <div className={`fc-estado fc-estado-${s.estado}`}>
              <div>
                <div className="fc-estado-titulo">
                  {NOMBRE_ESTADO[s.estado] ?? s.estado} · Plan {s.planNombre}
                </div>
                <div className="fc-estado-texto">
                  {s.fechaVencimiento ? `Vence el ${fecha(s.fechaVencimiento)} · ${textoDias(s.diasRestantes)}` : "Esta cuenta no tiene fecha de vencimiento"}
                </div>
                {s.bloqueada && <div className="fc-estado-texto">Bloqueada{s.razonBloqueo ? `: ${s.razonBloqueo}` : ""}</div>}
              </div>
            </div>

            <div className="fc-acciones">
              <button className="btn-primary" onClick={() => setAccion(accion === "pago" ? null : "pago")}>
                💵 Registrar pago
              </button>
              <button className="btn-secondary" onClick={() => setAccion(accion === "dias" ? null : "dias")}>
                ➕ Dar días
              </button>
              <button className="btn-secondary" onClick={() => setAccion(accion === "fecha" ? null : "fecha")}>
                📅 Fecha exacta
              </button>
              <button className="btn-secondary" onClick={() => setAccion(accion === "plan" ? null : "plan")}>
                🔁 Cambiar plan
              </button>
              <button className="btn-secondary" onClick={() => setAccion(accion === "usuarios" ? null : "usuarios")}>
                👥 Límite usuarios
              </button>
              <button
                className="btn-secondary"
                disabled={guardando}
                onClick={() =>
                  ejecutar(async () => {
                    const { data } = await api.post("/admin/recordatorios", { empresaIds: [empresaId] });
                    if (data.fallidos?.length) throw new Error(data.fallidos.map((f: any) => `${f.nombre}: ${f.motivo}`).join(", "));
                  }, "Recordatorio de renovación enviado")
                }
              >
                🔔 Recordatorio
              </button>
            </div>

            {accion && (
              <div className="fc-form">
                {accion === "pago" && (
                  <>
                    <p className="fc-ayuda">
                      Para pagos por transferencia, Nequi o efectivo. Queda en el historial de pagos y suma el periodo del plan
                      {s.diasRestantes && s.diasRestantes > 0 ? " a los días que le quedan." : " desde hoy."}
                    </p>
                    <div className="fc-fila">
                      <label>
                        Plan pagado
                        <select className="form-select" value={form.pagoPlan} onChange={(e) => setForm({ ...form, pagoPlan: e.target.value })}>
                          <option value="MENSUAL">Mensual (30 días)</option>
                          <option value="TRIMESTRAL">Trimestral (90 días)</option>
                          <option value="ANUAL">Anual (1 año)</option>
                        </select>
                      </label>
                      <label>
                        Valor recibido
                        <input
                          className="form-input"
                          inputMode="numeric"
                          placeholder="40000"
                          value={form.monto}
                          onChange={(e) => setForm({ ...form, monto: e.target.value.replace(/\D/g, "") })}
                        />
                      </label>
                    </div>
                    <div className="fc-fila">
                      <label>
                        Medio
                        <select className="form-select" value={form.metodo} onChange={(e) => setForm({ ...form, metodo: e.target.value })}>
                          <option>Transferencia</option>
                          <option>Nequi</option>
                          <option>Daviplata</option>
                          <option>Efectivo</option>
                          <option>Otro</option>
                        </select>
                      </label>
                      <label>
                        Comprobante (opcional)
                        <input className="form-input" value={form.referencia} onChange={(e) => setForm({ ...form, referencia: e.target.value })} />
                      </label>
                    </div>
                    <label>
                      Nota (opcional)
                      <input className="form-input" value={form.nota} onChange={(e) => setForm({ ...form, nota: e.target.value })} />
                    </label>
                    <button
                      className="btn-primary"
                      disabled={guardando || !form.monto}
                      onClick={() =>
                        ejecutar(
                          () =>
                            api.post(`/admin/clientes/${empresaId}/pago-manual`, {
                              plan: form.pagoPlan,
                              monto: Number(form.monto),
                              metodo: form.metodo,
                              referencia: form.referencia || undefined,
                              nota: form.nota || undefined,
                            }),
                          "Pago registrado y suscripción extendida"
                        )
                      }
                    >
                      Guardar pago
                    </button>
                  </>
                )}

                {accion === "dias" && (
                  <>
                    <p className="fc-ayuda">Días de cortesía. Usa un número negativo para quitar días.</p>
                    <div className="fc-chips">
                      {[5, 15, 30, 90].map((d) => (
                        <button key={d} type="button" className={`fc-chip ${form.dias === d ? "on" : ""}`} onClick={() => setForm({ ...form, dias: d })}>
                          +{d}
                        </button>
                      ))}
                    </div>
                    <input
                      className="form-input"
                      type="number"
                      value={form.dias}
                      onChange={(e) => setForm({ ...form, dias: Number(e.target.value) })}
                    />
                    <button
                      className="btn-primary"
                      disabled={guardando || !form.dias}
                      onClick={() => ejecutar(() => api.patch(`/admin/clientes/${empresaId}/suscripcion`, { dias: form.dias }), "Días actualizados")}
                    >
                      {form.dias >= 0 ? `Agregar ${form.dias} días` : `Quitar ${Math.abs(form.dias)} días`}
                    </button>
                  </>
                )}

                {accion === "fecha" && (
                  <>
                    <p className="fc-ayuda">La cuenta vence al final del día que elijas. Déjalo vacío para que nunca venza.</p>
                    <input className="form-input" type="date" value={form.fecha} onChange={(e) => setForm({ ...form, fecha: e.target.value })} />
                    <button
                      className="btn-primary"
                      disabled={guardando}
                      onClick={() =>
                        ejecutar(
                          () => api.patch(`/admin/clientes/${empresaId}/suscripcion`, { fechaVencimiento: form.fecha || null }),
                          "Fecha de vencimiento actualizada"
                        )
                      }
                    >
                      Guardar fecha
                    </button>
                  </>
                )}

                {accion === "plan" && (
                  <>
                    <p className="fc-ayuda">Solo cambia el nombre del plan; la fecha de vencimiento se mantiene.</p>
                    <select className="form-select" value={form.plan} onChange={(e) => setForm({ ...form, plan: e.target.value })}>
                      <option value="TRIAL_5D">Prueba</option>
                      <option value="MENSUAL">Mensual</option>
                      <option value="TRIMESTRAL">Trimestral</option>
                      <option value="ANUAL">Anual</option>
                    </select>
                    <button
                      className="btn-primary"
                      disabled={guardando}
                      onClick={() => ejecutar(() => api.patch(`/admin/clientes/${empresaId}/suscripcion`, { plan: form.plan }), "Plan actualizado")}
                    >
                      Guardar plan
                    </button>
                  </>
                )}

                {accion === "usuarios" && (
                  <>
                    <p className="fc-ayuda">
                      Cuántos usuarios puede crear este negocio. Hoy tiene {ficha.usuarios.filter((u) => u.activo).length} activo(s).
                    </p>
                    <input
                      className="form-input"
                      type="number"
                      min={1}
                      value={form.limite}
                      onChange={(e) => setForm({ ...form, limite: Number(e.target.value) })}
                    />
                    <button
                      className="btn-primary"
                      disabled={guardando}
                      onClick={() =>
                        ejecutar(() => api.patch(`/admin/clientes/${empresaId}/suscripcion`, { limiteUsuarios: form.limite }), "Límite de usuarios actualizado")
                      }
                    >
                      Guardar límite
                    </button>
                  </>
                )}
              </div>
            )}

            <div className="fc-tabs">
              {(
                [
                  ["resumen", "Resumen"],
                  ["usuarios", `Usuarios (${ficha.usuarios.length})`],
                  ["pagos", `Pagos (${ficha.pagos.length})`],
                  ["historial", "Historial"],
                ] as const
              ).map(([k, t]) => (
                <button key={k} className={`fc-tab ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>
                  {t}
                </button>
              ))}
            </div>

            {tab === "resumen" && (
              <>
                <div className="fc-grid">
                  <Dato titulo="Ventas este mes" valor={String(ficha.uso.ventasMes)} detalle={pesos(ficha.uso.ventasMesTotal)} />
                  <Dato
                    titulo="Última venta"
                    valor={ficha.uso.ultimaVenta ? fecha(ficha.uso.ultimaVenta.fecha) : "Nunca"}
                    detalle={ficha.uso.ultimaVenta ? pesos(ficha.uso.ultimaVenta.total) : "Aún no vende"}
                  />
                  <Dato titulo="Ventas en total" valor={ficha.uso.ventasTotal.toLocaleString("es-CO")} />
                  <Dato titulo="Total pagado a CENTRALA" valor={pesos(ficha.totalPagado)} />
                  <Dato titulo="Productos" valor={ficha.uso.productos.toLocaleString("es-CO")} />
                  <Dato titulo="Clientes" valor={ficha.uso.clientes.toLocaleString("es-CO")} />
                  <Dato titulo="Sucursales" valor={String(ficha.uso.sucursales)} />
                  <Dato
                    titulo="Usuarios"
                    valor={`${ficha.usuarios.filter((u) => u.activo).length} de ${s.limiteUsuarios}`}
                  />
                </div>

                <h4 className="fc-h4">Conexiones</h4>
                <ul className="fc-lista">
                  <li>
                    <span>Shopify</span>
                    <strong>{ficha.integraciones.shopify ?? "No conectado"}</strong>
                  </li>
                  <li>
                    <span>Meta (anuncios / catálogo)</span>
                    <strong>{ficha.integraciones.metaAnuncios ? "Conectado" : "No conectado"}</strong>
                  </li>
                  <li>
                    <span>Mensajería</span>
                    <strong>
                      {ficha.integraciones.mensajeria.length
                        ? ficha.integraciones.mensajeria.map((c) => `${c.tipo.toLowerCase()}: ${c.nombre}`).join(" · ")
                        : "Ninguna"}
                    </strong>
                  </li>
                  <li>
                    <span>Facturación electrónica</span>
                    <strong>
                      {ficha.integraciones.facturacionElectronica && ficha.integraciones.facturacionElectronica.periodoHasta
                        ? `${ficha.integraciones.facturacionElectronica.disponibles} facturas disponibles`
                        : "Sin paquete"}
                    </strong>
                  </li>
                </ul>

                <h4 className="fc-h4">Acceso</h4>
                <div className="fc-acciones">
                  <button className="btn-secondary" onClick={onCorreo}>
                    ✉️ Enviar correo
                  </button>
                  <button className="btn-secondary" onClick={onResetPassword}>
                    🔑 Resetear contraseña
                  </button>
                  <button className="btn-secondary fc-peligro" onClick={onBloquear}>
                    {s.bloqueada ? "🔓 Desbloquear" : "🔒 Bloquear"}
                  </button>
                </div>
              </>
            )}

            {tab === "usuarios" && (
              <ul className="fc-lista">
                {ficha.usuarios.map((u) => (
                  <li key={u.id}>
                    <span>
                      <strong>{u.nombre}</strong>
                      <br />
                      <small>{u.email}</small>
                    </span>
                    <span className="fc-der">
                      {u.rol}
                      <br />
                      <small className={u.activo ? "fc-ok" : "fc-mal"}>{u.activo ? "Activo" : "Inactivo"}</small>
                    </span>
                  </li>
                ))}
              </ul>
            )}

            {tab === "pagos" &&
              (ficha.pagos.length === 0 ? (
                <div className="fc-vacio">Este cliente no tiene pagos registrados.</div>
              ) : (
                <ul className="fc-lista">
                  {ficha.pagos.map((p) => (
                    <li key={p.id}>
                      <span>
                        <strong>{NOMBRE_PLAN[p.tipoPlan] ?? p.tipoPlan}</strong>
                        {p.usuariosAdicionales > 0 && ` · ${p.usuariosAdicionales} usuario(s)`}
                        <br />
                        <small>
                          {fechaHora(p.fechaPago ?? p.creado)} · {p.metodoPago}
                        </small>
                      </span>
                      <span className="fc-der">
                        {pesos(p.monto)}
                        <br />
                        <small className={p.estado === "COMPLETADO" ? "fc-ok" : p.estado === "PENDIENTE" ? "" : "fc-mal"}>
                          {p.estado === "COMPLETADO" ? "Pagado" : p.estado === "PENDIENTE" ? "Pendiente" : p.estado === "FALLIDO" ? "Fallido" : "Reembolsado"}
                        </small>
                        {p.estado === "COMPLETADO" && <FacturaCobro pago={p} onFacturar={() => ejecutar(() => api.post(`/admin/pagos/${p.id}/facturar`), "Factura solicitada. En unos segundos queda emitida.")} />}
                      </span>
                    </li>
                  ))}
                </ul>
              ))}

            {tab === "historial" &&
              (ficha.historial.length === 0 ? (
                <div className="fc-vacio">Sin movimientos registrados desde el panel.</div>
              ) : (
                <ul className="fc-lista">
                  {ficha.historial.map((h) => (
                    <li key={h.id}>
                      <span>
                        <strong>{NOMBRE_ACCION[h.accion] ?? h.accion}</strong>
                        <br />
                        <small>{resumenDetalles(h.detalles)}</small>
                      </span>
                      <span className="fc-der">
                        <small>{fechaHora(h.fecha)}</small>
                      </span>
                    </li>
                  ))}
                </ul>
              ))}
          </div>
        )}
      </div>
    </>
  );
}

function FacturaCobro({
  pago,
  onFacturar,
}: {
  pago: Ficha["pagos"][number];
  onFacturar: () => void;
}) {
  const f = pago.factura;
  if (f && f.estado === "EMITIDA") {
    return (
      <>
        <br />
        {f.urlPdf ? (
          <a href={f.urlPdf} target="_blank" rel="noreferrer" className="fc-ok" style={{ fontSize: 12 }}>
            Factura {f.numero ?? ""} ↗
          </a>
        ) : (
          <small className="fc-ok">Factura {f.numero ?? "emitida"}</small>
        )}
      </>
    );
  }
  if (f && ["PENDIENTE", "ENVIANDO", "VALIDANDO"].includes(f.estado)) {
    return (
      <>
        <br />
        <small>Factura en proceso…</small>
      </>
    );
  }
  return (
    <>
      <br />
      <button type="button" className="fc-chip" style={{ fontSize: 11, marginTop: 4 }} title={f?.error ?? undefined} onClick={onFacturar}>
        {f?.estado === "ERROR" ? "Reintentar factura" : "Facturar"}
      </button>
    </>
  );
}

function Dato({ titulo, valor, detalle }: { titulo: string; valor: string; detalle?: string }) {
  return (
    <div className="fc-dato">
      <div className="fc-dato-titulo">{titulo}</div>
      <div className="fc-dato-valor">{valor}</div>
      {detalle && <div className="fc-dato-detalle">{detalle}</div>}
    </div>
  );
}

function resumenDetalles(detalles: string | null): string {
  if (!detalles) return "";
  try {
    const d = JSON.parse(detalles);
    const partes: string[] = [];
    if (d.plan) partes.push(`Plan ${NOMBRE_PLAN[d.plan] ?? d.plan}`);
    if (d.monto) partes.push(pesos(d.monto));
    if (d.metodo) partes.push(d.metodo);
    if (d.dias !== undefined && d.dias !== null) partes.push(`${d.dias} días`);
    if (d.cambios) {
      const c = d.cambios;
      if (c.plan) partes.push(`Plan → ${NOMBRE_PLAN[c.plan] ?? c.plan}`);
      if (c.dias) partes.push(`${c.dias > 0 ? "+" : ""}${c.dias} días`);
      if (c.fechaVencimiento !== undefined) partes.push(c.fechaVencimiento ? `Vence → ${c.fechaVencimiento}` : "Sin vencimiento");
      if (c.limiteUsuarios) partes.push(`Límite usuarios → ${c.limiteUsuarios}`);
    }
    if (d.nuevaFecha || d.nueva_fecha) partes.push(`Vence ${fecha(d.nuevaFecha ?? d.nueva_fecha)}`);
    if (d.razon) partes.push(d.razon);
    return partes.join(" · ");
  } catch {
    return detalles.slice(0, 120);
  }
}
