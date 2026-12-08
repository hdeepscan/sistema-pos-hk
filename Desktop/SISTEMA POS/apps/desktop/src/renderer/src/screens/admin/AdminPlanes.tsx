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
    <AdminPagina titulo="Planes y cupones" descripcion="Cambia los precios de los planes y crea cupones de descuento para tus clientes.">
      {error && <p className="error-text">{error}</p>}
      {aviso && <p className="fc-aviso" style={{ margin: "0 0 12px" }}>{aviso}</p>}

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
