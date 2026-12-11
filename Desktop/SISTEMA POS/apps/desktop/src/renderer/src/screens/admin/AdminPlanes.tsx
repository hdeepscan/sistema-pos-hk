import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";
import { mensajeError } from "../../lib/errores";
import { AdminPagina, fechaCorta, pesos } from "./AdminNav";
import { confirmar } from "../../lib/dialogo";

// Precios de los planes de CENTRALA y cupones de descuento.

interface Plan {
  tipoPlan: string;
  nombre: string;
  precio: number;
  descuento: number;
  precioFinal: number;
  diasDuracion: number;
  precioXUsuarioAdicional: number;
  activo: boolean;
}
interface Cupon {
  id: string;
  codigo: string;
  descripcion: string | null;
  tipo: "PORCENTAJE" | "VALOR";
  valor: number;
  planes: string[];
  soloPrimerPago: boolean;
  usosMaximos: number | null;
  usos: number;
  vence: string | null;
  activo: boolean;
}

const PLANES_PAGOS = [
  ["MENSUAL", "Mensual"],
  ["TRIMESTRAL", "Trimestral"],
  ["SEMESTRAL", "Semestral"],
  ["ANUAL", "Anual"],
];
const CUPON_VACIO = { codigo: "", descripcion: "", tipo: "PORCENTAJE", valor: "", planes: [] as string[], soloPrimerPago: false, usosMaximos: "", vence: "", activo: true };

interface PruebaGratis {
  activa: boolean;
  dias: number;
  resumen: {
    total: number;
    ultimos30: number;
    enPrueba: number;
    pagaron: number;
    conversion: number | null;
    recientes: { id: string; nombre: string; celular: string | null; inicio: string; vence: string | null; estado: "en_prueba" | "vencida" | "pago" }[];
  };
}
const ESTADO_PRUEBA = { en_prueba: ["En prueba", "#dbeafe", "#1d4ed8"], vencida: ["Terminó sin pagar", "#fee2e2", "#b91c1c"], pago: ["Pagó ✓", "#dcfce7", "#15803d"] } as const;
const ENLACE_PRUEBA = "https://centrala.up.railway.app/#/registro?plan=GRATIS";

function TarjetaPruebaGratis({ ok, setError }: { ok: (t: string) => void; setError: (t: string | null) => void }) {
  const [datos, setDatos] = useState<PruebaGratis | null>(null);
  const [dias, setDias] = useState("7");
  const [guardando, setGuardando] = useState(false);
  const cargar = useCallback(async () => {
    try {
      const { data } = await api.get<PruebaGratis>("/admin/prueba-gratis");
      setDatos(data);
      setDias(String(data.dias));
    } catch (err) {
      setError(mensajeError(err, "No se pudo cargar la prueba gratis"));
    }
  }, [setError]);
  useEffect(() => {
    cargar();
  }, [cargar]);

  async function guardar(activa: boolean) {
    setGuardando(true);
    try {
      await api.put("/admin/prueba-gratis", { activa, dias: Number(dias) || 7 });
      ok(activa ? `Prueba gratis activa: ${Number(dias) || 7} días para negocios nuevos` : "Prueba gratis desactivada");
      cargar();
    } catch (err) {
      setError(mensajeError(err, "No se pudo guardar"));
    } finally {
      setGuardando(false);
    }
  }

  if (!datos) return <div className="card"><h3 style={{ marginTop: 0 }}>Prueba gratis</h3><p className="ap-nota">Cargando…</p></div>;
  const r = datos.resumen;
  return (
    <div className="card">
      <div className="ap-fila-titulo">
        <h3 style={{ margin: 0 }}>🎁 Prueba gratis para negocios nuevos</h3>
        <span style={{ padding: "4px 12px", borderRadius: 999, fontWeight: 700, fontSize: 13, background: datos.activa ? "#dcfce7" : "#f1f5f9", color: datos.activa ? "#15803d" : "#475569" }}>
          {datos.activa ? "Activa" : "Apagada"}
        </span>
      </div>
      <p className="ap-nota">
        Quien se registra entra sin pagar y usa todo CENTRALA durante los días que elijas. Solo aplica a correos y celulares que nunca han tenido cuenta. Al terminar, el negocio elige su plan y paga como cualquier cliente.
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end", marginBottom: 14 }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13, fontWeight: 600, color: "#334155" }}>
          Días de prueba
          <input className="ap-num" inputMode="numeric" value={dias} onChange={(e) => setDias(e.target.value.replace(/\D/g, "").slice(0, 2))} />
        </label>
        {datos.activa ? (
          <>
            <button disabled={guardando} onClick={() => guardar(true)}>Guardar días</button>
            <button className="secondary" disabled={guardando} onClick={() => guardar(false)}>Apagar prueba gratis</button>
          </>
        ) : (
          <button disabled={guardando} onClick={() => guardar(true)}>Activar prueba gratis</button>
        )}
      </div>
      {datos.activa && (
        <div style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 12, padding: 12, marginBottom: 14, fontSize: 13 }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>Enlace para tus anuncios y tu página web</div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <code style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 8, padding: "6px 10px", wordBreak: "break-all" }}>{ENLACE_PRUEBA}</code>
            <button className="secondary" onClick={() => { navigator.clipboard?.writeText(ENLACE_PRUEBA); ok("Enlace copiado"); }}>Copiar</button>
          </div>
        </div>
      )}
      <div className="fc-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", marginBottom: 14 }}>
        <div className="fc-dato"><div className="fc-dato-titulo">Pruebas iniciadas</div><div className="fc-dato-valor">{r.total}</div><div className="fc-dato-detalle">{r.ultimos30} en los últimos 30 días</div></div>
        <div className="fc-dato"><div className="fc-dato-titulo">En prueba ahora</div><div className="fc-dato-valor">{r.enPrueba}</div></div>
        <div className="fc-dato"><div className="fc-dato-titulo">Ya pagaron</div><div className="fc-dato-valor">{r.pagaron}</div></div>
        <div className="fc-dato"><div className="fc-dato-titulo">Conversión</div><div className="fc-dato-valor">{r.conversion === null ? "—" : `${r.conversion}%`}</div><div className="fc-dato-detalle">de las pruebas que terminaron</div></div>
      </div>
      {r.recientes.length > 0 && (
        <div className="ap-tabla-scroll">
          <table className="ap-tabla">
            <thead><tr><th>Negocio</th><th>Celular</th><th>Empezó</th><th>Vence</th><th>Estado</th></tr></thead>
            <tbody>
              {r.recientes.map((x) => {
                const [txt, bg, color] = ESTADO_PRUEBA[x.estado];
                return (
                  <tr key={x.id}>
                    <td><strong>{x.nombre}</strong></td>
                    <td>{x.celular ? <a href={`https://wa.me/57${x.celular}`} target="_blank" rel="noreferrer">{x.celular}</a> : "—"}</td>
                    <td>{fechaCorta(x.inicio)}</td>
                    <td>{fechaCorta(x.vence)}</td>
                    <td><span style={{ background: bg, color, padding: "2px 10px", borderRadius: 999, fontWeight: 600, fontSize: 12 }}>{txt}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}


interface ReferidosPanel {
  activo: boolean;
  diasReferente: number;
  diasReferido: number;
  resumen: {
    total: number;
    pagaron: number;
    ranking: { negocio: string; invitados: number; pagaron: number }[];
    recientes: { id: string; referente: string; referido: string; fecha: string; estado: string }[];
  };
}

function TarjetaReferidos({ ok, setError }: { ok: (t: string) => void; setError: (t: string | null) => void }) {
  const [datos, setDatos] = useState<ReferidosPanel | null>(null);
  const [diasRef, setDiasRef] = useState("30");
  const [diasNuevo, setDiasNuevo] = useState("15");
  const [guardando, setGuardando] = useState(false);
  const cargar = useCallback(async () => {
    try {
      const { data } = await api.get<ReferidosPanel>("/admin/referidos");
      setDatos(data);
      setDiasRef(String(data.diasReferente));
      setDiasNuevo(String(data.diasReferido));
    } catch (err) {
      setError(mensajeError(err, "No se pudo cargar el programa de referidos"));
    }
  }, [setError]);
  useEffect(() => {
    cargar();
  }, [cargar]);

  async function guardar(activo: boolean) {
    setGuardando(true);
    try {
      await api.put("/admin/referidos", { activo, diasReferente: Number(diasRef) || 30, diasReferido: Number(diasNuevo) || 0 });
      ok(activo ? "Programa de referidos guardado" : "Programa de referidos apagado");
      cargar();
    } catch (err) {
      setError(mensajeError(err, "No se pudo guardar"));
    } finally {
      setGuardando(false);
    }
  }

  if (!datos) return <div className="card"><h3 style={{ marginTop: 0 }}>Invita y gana</h3><p className="ap-nota">Cargando…</p></div>;
  const r = datos.resumen;
  const etiqueta = { display: "flex", flexDirection: "column" as const, gap: 4, fontSize: 13, fontWeight: 600, color: "#334155" };
  return (
    <div className="card">
      <div className="ap-fila-titulo">
        <h3 style={{ margin: 0 }}>🤝 Invita y gana (referidos)</h3>
        <span style={{ padding: "4px 12px", borderRadius: 999, fontWeight: 700, fontSize: 13, background: datos.activo ? "#dcfce7" : "#f1f5f9", color: datos.activo ? "#15803d" : "#475569" }}>
          {datos.activo ? "Activo" : "Apagado"}
        </span>
      </div>
      <p className="ap-nota">
        Cada negocio tiene su enlace en el menú <strong>Invita y gana</strong>. Cuando un negocio invitado paga su primer plan, CENTRALA le suma los días a los dos automáticamente. Las pruebas gratis no cuentan: solo el pago.
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end", marginBottom: 14 }}>
        <label style={etiqueta}>
          Días para quien invita
          <input className="ap-num" inputMode="numeric" value={diasRef} onChange={(e) => setDiasRef(e.target.value.replace(/\D/g, "").slice(0, 3))} />
        </label>
        <label style={etiqueta}>
          Días para el invitado
          <input className="ap-num" inputMode="numeric" value={diasNuevo} onChange={(e) => setDiasNuevo(e.target.value.replace(/\D/g, "").slice(0, 3))} />
        </label>
        {datos.activo ? (
          <>
            <button disabled={guardando} onClick={() => guardar(true)}>Guardar días</button>
            <button className="secondary" disabled={guardando} onClick={() => guardar(false)}>Apagar referidos</button>
          </>
        ) : (
          <button disabled={guardando} onClick={() => guardar(true)}>Activar referidos</button>
        )}
      </div>
      <div className="fc-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", marginBottom: 14 }}>
        <div className="fc-dato"><div className="fc-dato-titulo">Negocios invitados</div><div className="fc-dato-valor">{r.total}</div></div>
        <div className="fc-dato"><div className="fc-dato-titulo">Ya pagaron</div><div className="fc-dato-valor">{r.pagaron}</div></div>
        <div className="fc-dato"><div className="fc-dato-titulo">Conversión</div><div className="fc-dato-valor">{r.total ? `${Math.round((r.pagaron / r.total) * 100)}%` : "—"}</div></div>
      </div>
      {r.ranking.length > 0 && (
        <>
          <div style={{ fontWeight: 700, margin: "4px 0 8px" }}>Los que más traen</div>
          <div className="ap-tabla-scroll" style={{ marginBottom: 14 }}>
            <table className="ap-tabla">
              <thead><tr><th>Negocio</th><th>Invitó</th><th>Pagaron</th></tr></thead>
              <tbody>
                {r.ranking.map((x) => (
                  <tr key={x.negocio}><td><strong>{x.negocio}</strong></td><td>{x.invitados}</td><td>{x.pagaron}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {r.recientes.length > 0 && (
        <div className="ap-tabla-scroll">
          <table className="ap-tabla">
            <thead><tr><th>Invitó</th><th>Negocio nuevo</th><th>Fecha</th><th>Estado</th></tr></thead>
            <tbody>
              {r.recientes.map((x) => (
                <tr key={x.id}>
                  <td>{x.referente}</td>
                  <td><strong>{x.referido}</strong></td>
                  <td>{fechaCorta(x.fecha)}</td>
                  <td>
                    <span style={{ background: x.estado === "PAGO" ? "#dcfce7" : "#fef9c3", color: x.estado === "PAGO" ? "#15803d" : "#854d0e", padding: "2px 10px", borderRadius: 999, fontWeight: 600, fontSize: 12 }}>
                      {x.estado === "PAGO" ? "Pagó · días entregados" : "Registrado"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {r.total === 0 && <p className="ap-nota" style={{ marginBottom: 0 }}>Todavía nadie ha invitado a otro negocio. Anúncialo desde <strong>Anuncios</strong> para que tus clientes lo vean.</p>}
    </div>
  );
}

export default function AdminPlanes() {
  const [planes, setPlanes] = useState<Plan[] | null>(null);
  const [cupones, setCupones] = useState<Cupon[] | null>(null);
  const [editando, setEditando] = useState<Record<string, { precio: string; descuento: string; porUsuario: string }>>({});
  const [form, setForm] = useState<typeof CUPON_VACIO | null>(null);
  const [formId, setFormId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    try {
      const [p, c] = await Promise.all([api.get<Plan[]>("/admin/planes"), api.get<Cupon[]>("/admin/cupones")]);
      setPlanes(p.data);
      setCupones(c.data);
    } catch (err) {
      setError(mensajeError(err, "No se pudo cargar"));
    }
  }, []);
  useEffect(() => {
    cargar();
  }, [cargar]);

  function ok(texto: string) {
    setAviso(texto);
    setError(null);
    setTimeout(() => setAviso(null), 3500);
  }

  async function guardarPlan(p: Plan) {
    const e = editando[p.tipoPlan];
    try {
      await api.put(`/admin/planes/${p.tipoPlan}`, {
        precio: Number(e.precio),
        descuento: Number(e.descuento || 0),
        precioXUsuarioAdicional: Number(e.porUsuario || 0),
      });
      setEditando((x) => {
        const { [p.tipoPlan]: _, ...resto } = x;
        return resto;
      });
      ok(`Precio del plan ${p.nombre} actualizado`);
      cargar();
    } catch (err) {
      setError(mensajeError(err, "No se pudo guardar"));
    }
  }

  async function guardarCupon() {
    if (!form) return;
    const cuerpo = {
      ...form,
      valor: Number(form.valor),
      usosMaximos: form.usosMaximos === "" ? null : Number(form.usosMaximos),
      vence: form.vence || null,
    };
    try {
      if (formId) await api.put(`/admin/cupones/${formId}`, cuerpo);
      else await api.post("/admin/cupones", cuerpo);
      setForm(null);
      setFormId(null);
      ok("Cupón guardado");
      cargar();
    } catch (err) {
      setError(mensajeError(err, "No se pudo guardar el cupón"));
    }
  }

  return (
    <AdminPagina titulo="Planes y cupones" descripcion="Prueba gratis, precios de los planes y cupones de descuento para tus clientes.">
      {error && <p className="error-text">{error}</p>}
      {aviso && <p className="fc-aviso" style={{ margin: "0 0 12px" }}>{aviso}</p>}

      <TarjetaPruebaGratis ok={ok} setError={setError} />
      <TarjetaReferidos ok={ok} setError={setError} />

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Precios de los planes</h3>
        <p className="ap-nota">El cambio aplica a los pagos nuevos. Quien ya pagó conserva su periodo.</p>
        <div className="ap-tabla-scroll">
          <table className="ap-tabla">
            <thead>
              <tr>
                <th>Plan</th>
                <th>Duración</th>
                <th>Precio</th>
                <th>Descuento</th>
                <th>Precio final</th>
                <th>Usuario adicional</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {(planes ?? []).map((p) => {
                const e = editando[p.tipoPlan];
                return (
                  <tr key={p.tipoPlan}>
                    <td>
                      <strong>{p.nombre}</strong>
                    </td>
                    <td>{p.diasDuracion} días</td>
                    {e ? (
                      <>
                        <td>
                          <input className="ap-num" inputMode="numeric" value={e.precio} onChange={(x) => setEditando({ ...editando, [p.tipoPlan]: { ...e, precio: x.target.value.replace(/\D/g, "") } })} />
                        </td>
                        <td>
                          <input className="ap-num" inputMode="numeric" value={e.descuento} onChange={(x) => setEditando({ ...editando, [p.tipoPlan]: { ...e, descuento: x.target.value.replace(/\D/g, "") } })} />
                        </td>
                        <td>{pesos(Number(e.precio || 0) - Number(e.descuento || 0))}</td>
                        <td>
                          <input className="ap-num" inputMode="numeric" value={e.porUsuario} onChange={(x) => setEditando({ ...editando, [p.tipoPlan]: { ...e, porUsuario: x.target.value.replace(/\D/g, "") } })} />
                        </td>
                        <td className="ap-celda-acciones">
                          <button onClick={() => guardarPlan(p)}>Guardar</button>
                          <button
                            className="secondary"
                            onClick={() =>
                              setEditando((x) => {
                                const { [p.tipoPlan]: _, ...resto } = x;
                                return resto;
                              })
                            }
                          >
                            Cancelar
                          </button>
                        </td>
                      </>
                    ) : (
                      <>
                        <td>{pesos(p.precio)}</td>
                        <td>{p.descuento ? pesos(p.descuento) : "—"}</td>
                        <td>
                          <strong>{pesos(p.precioFinal)}</strong>
                        </td>
                        <td>{p.tipoPlan === "TRIAL_5D" ? "—" : pesos(p.precioXUsuarioAdicional)}</td>
                        <td>
                          <button
                            className="secondary"
                            onClick={() =>
                              setEditando({
                                ...editando,
                                [p.tipoPlan]: { precio: String(p.precio), descuento: String(p.descuento), porUsuario: String(p.precioXUsuarioAdicional) },
                              })
                            }
                          >
                            Editar
                          </button>
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="ap-fila-titulo">
          <h3 style={{ margin: 0 }}>Cupones de descuento</h3>
          <button
            onClick={() => {
              setForm({ ...CUPON_VACIO });
              setFormId(null);
            }}
          >
            + Nuevo cupón
          </button>
        </div>
        <p className="ap-nota">El cliente escribe el código al pagar. El descuento aplica al valor del plan.</p>

        {form && (
          <div className="fc-form" style={{ marginBottom: 16 }}>
            <div className="fc-fila">
              <label>
                Código
                <input className="form-input" value={form.codigo} placeholder="NAVIDAD20" onChange={(e) => setForm({ ...form, codigo: e.target.value.toUpperCase().replace(/\s/g, "") })} />
              </label>
              <label>
                Descripción (opcional)
                <input className="form-input" value={form.descripcion} onChange={(e) => setForm({ ...form, descripcion: e.target.value })} />
              </label>
            </div>
            <div className="fc-fila">
              <label>
                Tipo
                <select className="form-select" value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })}>
                  <option value="PORCENTAJE">Porcentaje (%)</option>
                  <option value="VALOR">Valor fijo ($)</option>
                </select>
              </label>
              <label>
                {form.tipo === "PORCENTAJE" ? "Porcentaje (máx. 90)" : "Valor en pesos"}
                <input className="form-input" inputMode="numeric" value={form.valor} onChange={(e) => setForm({ ...form, valor: e.target.value.replace(/[^\d.]/g, "") })} />
              </label>
            </div>
            <div className="fc-fila">
              <label>
                Usos máximos (vacío = sin límite)
                <input className="form-input" inputMode="numeric" value={form.usosMaximos} onChange={(e) => setForm({ ...form, usosMaximos: e.target.value.replace(/\D/g, "") })} />
              </label>
              <label>
                Vence (opcional)
                <input className="form-input" type="date" value={form.vence} onChange={(e) => setForm({ ...form, vence: e.target.value })} />
              </label>
            </div>
            <div>
              <span className="ap-nota">Planes (ninguno marcado = todos):</span>
              <div className="fc-chips" style={{ marginTop: 6 }}>
                {PLANES_PAGOS.map(([k, n]) => (
                  <button
                    key={k}
                    type="button"
                    className={`fc-chip ${form.planes.includes(k) ? "on" : ""}`}
                    onClick={() => setForm({ ...form, planes: form.planes.includes(k) ? form.planes.filter((x) => x !== k) : [...form.planes, k] })}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <label className="ap-check">
              <input type="checkbox" checked={form.soloPrimerPago} onChange={(e) => setForm({ ...form, soloPrimerPago: e.target.checked })} /> Solo para el primer pago del cliente
            </label>
            <label className="ap-check">
              <input type="checkbox" checked={form.activo} onChange={(e) => setForm({ ...form, activo: e.target.checked })} /> Activo
            </label>
            <div className="ap-acciones">
              <button onClick={guardarCupon} disabled={!form.codigo || !form.valor}>
                Guardar cupón
              </button>
              <button className="secondary" onClick={() => setForm(null)}>
                Cancelar
              </button>
            </div>
          </div>
        )}

        {cupones && cupones.length === 0 && !form && <p className="ap-vacio">Aún no tienes cupones.</p>}
        {cupones && cupones.length > 0 && (
          <div className="ap-tabla-scroll">
            <table className="ap-tabla">
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Descuento</th>
                  <th>Planes</th>
                  <th>Usos</th>
                  <th>Vence</th>
                  <th>Estado</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {cupones.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <strong>{c.codigo}</strong>
                      {c.descripcion && <div className="celda-sub">{c.descripcion}</div>}
                      {c.soloPrimerPago && <div className="celda-sub">Solo primer pago</div>}
                    </td>
                    <td>{c.tipo === "PORCENTAJE" ? `${c.valor}%` : pesos(c.valor)}</td>
                    <td>{c.planes.length ? c.planes.map((p) => PLANES_PAGOS.find(([k]) => k === p)?.[1] ?? p).join(", ") : "Todos"}</td>
                    <td>
                      {c.usos}
                      {c.usosMaximos ? ` / ${c.usosMaximos}` : ""}
                    </td>
                    <td>{c.vence ? fechaCorta(c.vence) : "—"}</td>
                    <td>{c.activo ? "Activo" : "Inactivo"}</td>
                    <td className="ap-celda-acciones">
                      <button
                        className="secondary"
                        onClick={() => {
                          setFormId(c.id);
                          setForm({
                            codigo: c.codigo,
                            descripcion: c.descripcion ?? "",
                            tipo: c.tipo,
                            valor: String(c.valor),
                            planes: c.planes,
                            soloPrimerPago: c.soloPrimerPago,
                            usosMaximos: c.usosMaximos ? String(c.usosMaximos) : "",
                            vence: c.vence ? c.vence.slice(0, 10) : "",
                            activo: c.activo,
                          });
                        }}
                      >
                        Editar
                      </button>
                      <button
                        className="secondary"
                        onClick={async () => {
                          if (!(await confirmar(c.usos > 0 ? `El cupón ${c.codigo} ya se usó: se desactivará.` : `¿Eliminar el cupón ${c.codigo}?`))) return;
                          await api.delete(`/admin/cupones/${c.id}`);
                          cargar();
                        }}
                      >
                        {c.usos > 0 ? "Desactivar" : "Eliminar"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AdminPagina>
  );
}
