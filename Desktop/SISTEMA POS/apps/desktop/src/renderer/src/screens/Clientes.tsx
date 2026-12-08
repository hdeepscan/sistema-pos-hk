import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { reproducir } from "../lib/sonidos";
import { BotonesExportar } from "../lib/BotonesExportar";
import type { ColumnaExport } from "../lib/export";
import { mensajeError } from "../lib/errores";
import { DetalleCreditoModal } from "../components/DetalleCreditoModal";
import { Esqueleto, Vacio } from "../components/Estados";

interface Cliente {
  id: string;
  nombre: string;
  telefono: string | null;
  email: string | null;
  direccion: string | null;
  cedula: string | null;
  ciudad: string | null;
  tipoDocumento?: number | null;
  tipoPersona?: number | null;
  categoriaImpositiva?: string | null;
  saldoPendiente: number;
}

// Datos para la factura electrónica (códigos de TFactura / DIAN).
const TIPOS_DOCUMENTO = [
  { v: 3, t: "Cédula de ciudadanía" },
  { v: 6, t: "NIT" },
  { v: 5, t: "Cédula de extranjería" },
  { v: 7, t: "Pasaporte" },
  { v: 11, t: "PPT (Permiso de protección temporal)" },
  { v: 9, t: "PEP" },
  { v: 4, t: "Tarjeta de extranjería" },
  { v: 2, t: "Tarjeta de identidad" },
  { v: 1, t: "Registro civil" },
  { v: 8, t: "Documento extranjero" },
  { v: 10, t: "NIT de otro país" },
];
const RESPONSABILIDADES = [
  { v: "ZZ", t: "No responsable de IVA (persona natural)" },
  { v: "99", t: "No aplica - Otros" },
  { v: "47", t: "Régimen simple de tributación" },
  { v: "13", t: "Gran contribuyente" },
  { v: "15", t: "Autorretenedor" },
  { v: "23", t: "Agente de retención IVA" },
];

interface CreditoCliente {
  ventaId: string;
  consecutivo: number;
  total: number;
  pendiente: number;
  fechaVencimiento: string;
  estado: "VIGENTE" | "PROXIMO_A_VENCER" | "VENCIDO" | "PAGADO";
}

const COLUMNAS_CLIENTES: ColumnaExport<Cliente>[] = [
  { encabezado: "Nombre", clave: "nombre" },
  { encabezado: "Telefono", clave: "telefono", formato: (v) => v ?? "" },
  { encabezado: "Email", clave: "email", formato: (v) => v ?? "" },
  { encabezado: "Cedula", clave: "cedula", formato: (v) => v ?? "" },
  { encabezado: "Ciudad", clave: "ciudad", formato: (v) => v ?? "" },
  { encabezado: "Saldo pendiente", clave: "saldoPendiente", formato: (v) => String(v) },
];

export default function Clientes() {
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [busqueda, setBusqueda] = useState("");
  const [cargado, setCargado] = useState(false);
  const [mostrarForm, setMostrarForm] = useState(false);
  const [clienteAbono, setClienteAbono] = useState<Cliente | null>(null);
  const [clienteEditar, setClienteEditar] = useState<Cliente | null>(null);
  const [clienteCreditos, setClienteCreditos] = useState<{ cliente: Cliente; creditos: CreditoCliente[] } | null>(null);
  const [creditoDetalle, setCreditoDetalle] = useState<CreditoCliente | null>(null);

  const cargar = useCallback(async () => {
    const { data } = await api.get<Cliente[]>("/clientes", { params: busqueda ? { q: busqueda } : undefined });
    setClientes(data);
    setCargado(true);
  }, [busqueda]);

  async function verCreditosCliente(c: Cliente) {
    const { data } = await api.get<CreditoCliente[]>("/creditos", { params: { clienteId: c.id } });
    setClienteCreditos({ cliente: c, creditos: data });
  }

  useEffect(() => {
    cargar();
  }, [cargar]);

  const totalCartera = clientes.reduce((acc, c) => acc + c.saldoPendiente, 0);

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>Clientes</h2>
          <p>Contactos, segmentacion y cobranza de cartera</p>
        </div>
        <div className="toolbar">
          <BotonesExportar nombreArchivo="clientes" titulo="Clientes" columnas={COLUMNAS_CLIENTES} filas={clientes} />
          <button onClick={() => setMostrarForm(true)} type="button">
            Nuevo cliente
          </button>
        </div>
      </div>

      <div className="stat-grid">
        <div className="stat-card">
          <div className="label">Clientes</div>
          <div className="value">{clientes.length}</div>
        </div>
        <div className="stat-card">
          <div className="label">Cartera pendiente</div>
          <div className={`value ${totalCartera > 0 ? "negative" : ""}`}>
            ${totalCartera.toLocaleString("es-CO")}
          </div>
        </div>
      </div>

      <div className="card">
        <input
          placeholder="Buscar por nombre, telefono, cedula o ciudad"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          style={{ width: "100%", marginBottom: 12 }}
        />
        {!cargado ? (
          <Esqueleto filas={6} />
        ) : clientes.length === 0 && busqueda.trim() ? (
          <Vacio icono="buscar" titulo="Sin resultados" texto={`Ningún cliente coincide con “${busqueda.trim()}”.`} />
        ) : clientes.length === 0 ? (
          <Vacio
            icono="clientes"
            titulo="Aún no tienes clientes"
            texto="Guarda a tus clientes para venderles a crédito, enviarles su factura y ver su historial."
            acciones={[{ texto: "Nuevo cliente", icono: "nuevo", onClick: () => setMostrarForm(true) }]}
          />
        ) : (
          <table>
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Telefono</th>
                <th>Ciudad</th>
                <th>Cedula</th>
                <th>Saldo pendiente</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {clientes.map((c) => (
                <tr key={c.id}>
                  <td>{c.nombre}</td>
                  <td>{c.telefono ?? "-"}</td>
                  <td>{c.ciudad ?? "-"}</td>
                  <td>{c.cedula ?? "-"}</td>
                  <td>
                    {c.saldoPendiente > 0 ? (
                      <span className="badge danger">${c.saldoPendiente.toLocaleString("es-CO")}</span>
                    ) : (
                      <span className="badge success">Al dia</span>
                    )}
                  </td>
                  <td>
                    <div className="toolbar">
                      <button className="secondary" onClick={() => setClienteEditar(c)} type="button">
                        Editar
                      </button>
                      {c.saldoPendiente > 0 && (
                        <>
                          <button className="secondary" onClick={() => setClienteAbono(c)} type="button">
                            Abonar
                          </button>
                          <button className="secondary" onClick={() => verCreditosCliente(c)} type="button">
                            Ver créditos
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {mostrarForm && <FormularioCliente onClose={() => setMostrarForm(false)} onGuardado={cargar} />}
      {clienteEditar && (
        <FormularioCliente cliente={clienteEditar} onClose={() => setClienteEditar(null)} onGuardado={cargar} />
      )}
      {clienteAbono && (
        <RegistrarAbono cliente={clienteAbono} onClose={() => setClienteAbono(null)} onRegistrado={cargar} />
      )}

      {clienteCreditos && !creditoDetalle && (
        <div className="modal-backdrop" onClick={() => setClienteCreditos(null)}>
          <div className="card" style={{ width: 680, maxWidth: "96vw", maxHeight: "85vh", overflowY: "auto" }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <h4 style={{ margin: 0 }}>Créditos de {clienteCreditos.cliente.nombre}</h4>
              <button type="button" className="secondary" onClick={() => setClienteCreditos(null)}>✕</button>
            </div>
            {clienteCreditos.creditos.length === 0 ? (
              <p className="empty-state">Este cliente no tiene créditos activos</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Factura</th>
                    <th>Total</th>
                    <th>Pendiente</th>
                    <th>Vence</th>
                    <th>Estado</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {clienteCreditos.creditos.map((cr) => (
                    <tr key={cr.ventaId}>
                      <td>#{cr.consecutivo}</td>
                      <td>${cr.total.toLocaleString("es-CO")}</td>
                      <td><span className="badge danger">${cr.pendiente.toLocaleString("es-CO")}</span></td>
                      <td>{new Date(cr.fechaVencimiento).toLocaleDateString("es-CO")}</td>
                      <td>
                        <span className={`badge ${{ VIGENTE: "success", PROXIMO_A_VENCER: "warning", VENCIDO: "danger", PAGADO: "neutral" }[cr.estado]}`}>
                          {{ VIGENTE: "Vigente", PROXIMO_A_VENCER: "Próximo a vencer", VENCIDO: "Vencido", PAGADO: "Pagado" }[cr.estado]}
                        </span>
                      </td>
                      <td>
                        <button type="button" className="secondary" style={{ fontSize: 12 }} onClick={() => setCreditoDetalle(cr)}>
                          Ver detalles
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {creditoDetalle && clienteCreditos && (
        <DetalleCreditoModal
          mostrar={!!creditoDetalle}
          creditoId={creditoDetalle.ventaId}
          clienteNombre={clienteCreditos.cliente.nombre}
          total={creditoDetalle.total}
          pendiente={creditoDetalle.pendiente}
          estado={creditoDetalle.estado}
          onAbonar={() => { cargar(); setClienteCreditos(null); setCreditoDetalle(null); }}
          onCerrar={() => setCreditoDetalle(null)}
        />
      )}
    </div>
  );
}

function FormularioCliente({
  cliente,
  onClose,
  onGuardado,
}: {
  cliente?: Cliente;
  onClose: () => void;
  onGuardado: () => void;
}) {
  const [nombre, setNombre] = useState(cliente?.nombre ?? "");
  const [telefono, setTelefono] = useState(cliente?.telefono ?? "");
  const [email, setEmail] = useState(cliente?.email ?? "");
  const [direccion, setDireccion] = useState(cliente?.direccion ?? "");
  const [cedula, setCedula] = useState(cliente?.cedula ?? "");
  const [ciudad, setCiudad] = useState(cliente?.ciudad ?? "");
  const [tipoDocumento, setTipoDocumento] = useState<number>(cliente?.tipoDocumento ?? 3);
  const [tipoPersona, setTipoPersona] = useState<number>(cliente?.tipoPersona ?? (cliente?.tipoDocumento === 6 ? 1 : 2));
  const [categoriaImpositiva, setCategoriaImpositiva] = useState<string>(
    cliente?.categoriaImpositiva ?? (cliente?.tipoDocumento === 6 ? "99" : "ZZ")
  );
  const esEmpresa = tipoDocumento === 6 || tipoDocumento === 10;
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    setGuardando(true);
    setError(null);
    const datos = {
      nombre,
      telefono: telefono || undefined,
      email: email || undefined,
      direccion: direccion || undefined,
      cedula: cedula || undefined,
      ciudad: ciudad || undefined,
      // Solo se guardan si hay número de documento (sin él se factura a "Consumidor final").
      ...(cedula.trim()
        ? { tipoDocumento, tipoPersona: esEmpresa ? tipoPersona : 2, categoriaImpositiva }
        : { tipoDocumento: null, tipoPersona: null, categoriaImpositiva: null }),
    };
    try {
      if (cliente) await api.patch(`/clientes/${cliente.id}`, datos);
      else {
        await api.post("/clientes", datos);
        void reproducir("cliente_registrado");
      }
      onGuardado();
      onClose();
    } catch (err: any) {
      void reproducir("error");
      setError(mensajeError(err, "No se pudo guardar el cliente"));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="card" style={{ maxHeight: "92vh", overflowY: "auto" }}>
        <h4 style={{ marginBottom: 12 }}>{cliente ? "Editar cliente" : "Nuevo cliente"}</h4>
        <form style={{ display: "flex", flexDirection: "column", gap: 12 }} onSubmit={guardar}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
              Nombre
            </label>
            <input value={nombre} onChange={(e) => setNombre(e.target.value)} required style={{ width: "100%", height: 42, padding: "8px 12px", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 14 }} />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
              Telefono / celular
            </label>
            <input value={telefono} onChange={(e) => setTelefono(e.target.value)} style={{ width: "100%", height: 42, padding: "8px 12px", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 14 }} />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
              Correo electronico
            </label>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} style={{ width: "100%", height: 42, padding: "8px 12px", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 14 }} />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
              Tipo de documento
            </label>
            <select
              value={tipoDocumento}
              onChange={(e) => {
                const v = Number(e.target.value);
                setTipoDocumento(v);
                const empresa = v === 6 || v === 10;
                setTipoPersona(empresa ? 1 : 2);
                setCategoriaImpositiva(empresa ? "99" : "ZZ");
              }}
              style={{ width: "100%", height: 42, padding: "8px 12px", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 14 }}
            >
              {TIPOS_DOCUMENTO.map((t) => (
                <option key={t.v} value={t.v}>
                  {t.t}
                </option>
              ))}
            </select>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
              {esEmpresa ? "NIT (con dígito de verificación, ej. 900123456-7)" : "Número de documento"}
            </label>
            <input value={cedula} onChange={(e) => setCedula(e.target.value)} style={{ width: "100%", height: 42, padding: "8px 12px", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 14 }} />
          </div>
          {esEmpresa && (
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
                Tipo de persona
              </label>
              <select
                value={tipoPersona}
                onChange={(e) => setTipoPersona(Number(e.target.value))}
                style={{ width: "100%", height: 42, padding: "8px 12px", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 14 }}
              >
                <option value={1}>Persona jurídica (empresa)</option>
                <option value={2}>Persona natural</option>
              </select>
            </div>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
              Responsabilidad fiscal (factura electrónica)
            </label>
            <select
              value={categoriaImpositiva}
              onChange={(e) => setCategoriaImpositiva(e.target.value)}
              style={{ width: "100%", height: 42, padding: "8px 12px", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 14 }}
            >
              {RESPONSABILIDADES.map((r) => (
                <option key={r.v} value={r.v}>
                  {r.t}
                </option>
              ))}
            </select>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
              Ciudad
            </label>
            <input value={ciudad} onChange={(e) => setCiudad(e.target.value)} style={{ width: "100%", height: 42, padding: "8px 12px", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 14 }} />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
              Direccion
            </label>
            <input value={direccion} onChange={(e) => setDireccion(e.target.value)} style={{ width: "100%", height: 42, padding: "8px 12px", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 14 }} />
          </div>
          <p style={{ fontSize: 12, color: "var(--text-muted)", margin: 0 }}>
            Todos estos campos son opcionales excepto el nombre. Para la factura electrónica usa el documento y el
            correo (ahí le llega la factura); si no hay documento, se factura a "Consumidor final".
          </p>
          {error && <span className="error-text">{error}</span>}
          <div style={{ display: "flex", gap: 8 }}>
            <button type="submit" disabled={guardando}>
              {guardando ? "Guardando..." : "Guardar"}
            </button>
            <button className="secondary" type="button" onClick={onClose}>
              Cancelar
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function RegistrarAbono({
  cliente,
  onClose,
  onRegistrado,
}: {
  cliente: Cliente;
  onClose: () => void;
  onRegistrado: () => void;
}) {
  const [monto, setMonto] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    setGuardando(true);
    setError(null);
    try {
      await api.post(`/clientes/${cliente.id}/abonos`, { monto: Number(monto), metodoPago: "EFECTIVO" });
      onRegistrado();
      onClose();
    } catch (err: any) {
      setError(mensajeError(err, "No se pudo registrar el abono"));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="card">
        <h4 style={{ marginBottom: 4 }}>Abono de {cliente.nombre}</h4>
        <p style={{ color: "var(--text-muted)", marginTop: 0, marginBottom: 12 }}>
          Saldo pendiente actual: ${cliente.saldoPendiente.toLocaleString("es-CO")}
        </p>
        <form style={{ display: "flex", flexDirection: "column", gap: 12 }} onSubmit={guardar}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 12, textTransform: "uppercase", color: "#64748b", fontWeight: 600 }}>
              Monto a abonar
            </label>
            <input
              type="number"
              min={1}
              step="0.01"
              value={monto}
              onChange={(e) => setMonto(e.target.value)}
              required
              style={{ width: "100%", height: 42, padding: "8px 12px", border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 14 }}
            />
          </div>
          {error && <span className="error-text">{error}</span>}
          <div style={{ display: "flex", gap: 8 }}>
            <button type="submit" disabled={guardando}>
              {guardando ? "Guardando..." : "Registrar abono"}
            </button>
            <button className="secondary" type="button" onClick={onClose}>
              Cancelar
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
