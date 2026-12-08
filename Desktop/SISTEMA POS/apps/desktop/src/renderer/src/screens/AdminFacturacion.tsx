import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { mensajeError } from "../lib/errores";
import { confirmar } from "../lib/dialogo";

// Panel del dueño de CENTRALA: solicitudes de facturación electrónica de todas las empresas,
// conexión de cada una con TFactura y facturas de cortesía.

type EstadoSolicitud = "BORRADOR" | "ENVIADA" | "EN_HABILITACION" | "LISTA" | "RECHAZADA";

interface Solicitud {
  estado: EstadoSolicitud;
  tipoPersona: number;
  razonSocial: string | null;
  nombreComercial: string | null;
  tipoDocumento: number;
  numeroDocumento: string | null;
  digitoVerificacion: string | null;
  responsabilidad: string | null;
  direccion: string | null;
  ciudad: string | null;
  departamento: string | null;
  telefono: string | null;
  emailFacturacion: string | null;
  representanteNombre: string | null;
  representanteDocumento: string | null;
  rutNombre: string | null;
  tieneRut: boolean;
  aceptaAutorizacion: boolean;
  aceptadoEn: string | null;
  enviadaEn: string | null;
  notaAdmin: string | null;
}

interface Fila {
  empresaId: string;
  empresa: string;
  solicitud: Solicitud | null;
  conectada: boolean;
  conexion: { ok: boolean | null; mensaje: string | null } | null;
  disponibles: number;
  emitidas: number;
}

const ETIQUETA: Record<string, { t: string; c: string }> = {
  BORRADOR: { t: "Borrador", c: "neutral" },
  ENVIADA: { t: "Nueva solicitud", c: "warning" },
  EN_HABILITACION: { t: "En habilitación", c: "warning" },
  LISTA: { t: "Activa", c: "success" },
  RECHAZADA: { t: "Por corregir", c: "danger" },
};

const RESP: Record<string, string> = {
  "13": "Gran contribuyente",
  "15": "Autorretenedor",
  "23": "Agente de retención IVA",
  "47": "Régimen simple (RST)",
  "99": "Ordinario – No aplica",
};

const fecha = (s: string | null) => (s ? new Date(s).toLocaleString("es-CO", { dateStyle: "medium", timeStyle: "short" }) : "-");

export default function AdminFacturacion() {
  const navigate = useNavigate();
  const [filas, setFilas] = useState<Fila[]>([]);
  const [appGlobal, setAppGlobal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [abierta, setAbierta] = useState<Fila | null>(null);
  const [buscar, setBuscar] = useState("");
  const [encontradas, setEncontradas] = useState<{ id: string; nombre: string }[]>([]);

  const cargar = useCallback(async () => {
    try {
      const { data } = await api.get<{ appGlobal: boolean; empresas: Fila[] }>("/facturacion/admin/solicitudes");
      setFilas(data.empresas);
      setAppGlobal(data.appGlobal);
      setAbierta((a) => (a ? data.empresas.find((f) => f.empresaId === a.empresaId) ?? a : a));
    } catch (err) {
      setError(mensajeError(err, "No se pudieron cargar las solicitudes"));
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  useEffect(() => {
    if (buscar.trim().length < 2) return setEncontradas([]);
    const t = setTimeout(() => {
      api
        .get<{ id: string; nombre: string }[]>("/facturacion/admin/empresas", { params: { q: buscar.trim() } })
        .then(({ data }) => setEncontradas(data))
        .catch(() => setEncontradas([]));
    }, 300);
    return () => clearTimeout(t);
  }, [buscar]);

  const nuevas = filas.filter((f) => f.solicitud?.estado === "ENVIADA").length;

  return (
    <div className="adm-fe">
      <div className="page-header">
        <div>
          <h2>Facturación electrónica · Todas las empresas</h2>
          <p>Solicitudes de activación, conexión con TFactura y facturas de cortesía.</p>
        </div>
        <button type="button" className="secondary" onClick={() => navigate("/centrala-admin")}>
          ← Volver al panel
        </button>
      </div>

      {error && <p className="error-text">{error}</p>}
      <p className="fe-aviso">
        Cada empresa se conecta con las 4 claves de <b>su propia</b> cuenta de TFactura (son distintas en cada cuenta). En
        TFactura se sacan en <b>Aplicaciones → API</b>, creando una aplicación.{" "}
        <a href="https://youtu.be/CpO7MfVU78s" target="_blank" rel="noreferrer">
          Ver el video de TFactura ↗
        </a>
      </p>

      <div className="card">
        <div className="adm-fe-cabecera">
          <strong>
            Empresas {nuevas > 0 && <span className="badge warning">{nuevas} nueva(s)</span>}
          </strong>
          <div className="adm-fe-buscar">
            <input placeholder="Buscar otra empresa para conectar o regalar facturas…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
            {encontradas.length > 0 && (
              <div className="adm-fe-resultados">
                {encontradas.map((e) => (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => {
                      setBuscar("");
                      setEncontradas([]);
                      setAbierta(
                        filas.find((f) => f.empresaId === e.id) ?? {
                          empresaId: e.id,
                          empresa: e.nombre,
                          solicitud: null,
                          conectada: false,
                          conexion: null,
                          disponibles: 0,
                          emitidas: 0,
                        }
                      );
                    }}
                  >
                    {e.nombre}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        {filas.length === 0 ? (
          <p className="empty-state">Todavía no hay solicitudes de facturación electrónica.</p>
        ) : (
          <div className="fe-tabla">
            <table>
              <thead>
                <tr>
                  <th>Empresa</th>
                  <th>Razón social / NIT</th>
                  <th>Solicitud</th>
                  <th>TFactura</th>
                  <th>Disponibles</th>
                  <th>Emitidas</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => (
                  <tr key={f.empresaId}>
                    <td style={{ fontWeight: 600 }}>{f.empresa}</td>
                    <td>
                      {f.solicitud?.razonSocial ?? "-"}
                      {f.solicitud?.numeroDocumento && (
                        <div className="fe-nota">
                          {f.solicitud.tipoDocumento === 6 ? "NIT" : "CC"} {f.solicitud.numeroDocumento}
                          {f.solicitud.digitoVerificacion ? `-${f.solicitud.digitoVerificacion}` : ""}
                        </div>
                      )}
                    </td>
                    <td>
                      {f.solicitud ? (
                        <span className={`badge ${ETIQUETA[f.solicitud.estado]?.c}`}>{ETIQUETA[f.solicitud.estado]?.t}</span>
                      ) : (
                        <span className="fe-nota">Sin solicitud</span>
                      )}
                    </td>
                    <td>
                      {f.conectada ? (
                        <span className={`badge ${f.conexion?.ok === false ? "danger" : "success"}`}>
                          {f.conexion?.ok === false ? "Con error" : "Conectada"}
                        </span>
                      ) : (
                        <span className="badge neutral">Sin conectar</span>
                      )}
                    </td>
                    <td>{f.disponibles}</td>
                    <td>{f.emitidas}</td>
                    <td>
                      <button type="button" className="secondary" onClick={() => setAbierta(f)}>
                        Abrir
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {abierta && <DetalleEmpresa fila={abierta} appGlobal={false} onCerrar={() => setAbierta(null)} onCambio={() => void cargar()} />}
    </div>
  );
}

function DetalleEmpresa({
  fila,
  appGlobal,
  onCerrar,
  onCambio,
}: {
  fila: Fila;
  appGlobal: boolean;
  onCerrar: () => void;
  onCambio: () => void;
}) {
  const s = fila.solicitud;
  const [nota, setNota] = useState(s?.notaAdmin ?? "");
  const [claves, setClaves] = useState({ identificador: "", usuario: "", password: "", clavePublica: "" });
  const [cortesia, setCortesia] = useState("10");
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  useEffect(() => setNota(fila.solicitud?.notaAdmin ?? ""), [fila.empresaId, fila.solicitud?.notaAdmin]);

  async function hacer(clave: string, accion: () => Promise<string>) {
    setOcupado(clave);
    setError(null);
    setAviso(null);
    try {
      setAviso(await accion());
      onCambio();
    } catch (err) {
      setError(mensajeError(err));
    } finally {
      setOcupado(null);
    }
  }

  const cambiarEstado = (estado: EstadoSolicitud) =>
    hacer(estado, async () => {
      await api.patch(`/facturacion/admin/solicitudes/${fila.empresaId}`, { estado, notaAdmin: nota.trim() || null });
      return `Solicitud marcada como "${ETIQUETA[estado].t}". El cliente lo ve en su pantalla.`;
    });

  async function verRut() {
    try {
      const { data } = await api.get(`/facturacion/admin/solicitudes/${fila.empresaId}/rut`, { responseType: "blob" });
      window.open(URL.createObjectURL(data as Blob), "_blank");
    } catch (err) {
      setError(mensajeError(err, "No se pudo abrir el RUT"));
    }
  }

  const dato = (t: string, v: string | null | undefined) => (
    <div className="adm-fe-dato">
      <span>{t}</span>
      <strong>{v || "-"}</strong>
    </div>
  );

  return (
    <div className="modal-backdrop" onClick={onCerrar}>
      <div className="card adm-fe-detalle" onClick={(e) => e.stopPropagation()}>
        <div className="fe-activar-cabecera">
          <h4>{fila.empresa}</h4>
          <button type="button" className="secondary" onClick={onCerrar}>
            Cerrar
          </button>
        </div>
        {aviso && <p className="fe-aviso">{aviso}</p>}
        {error && <p className="error-text">{error}</p>}

        <section>
          <h5>Solicitud del cliente</h5>
          {!s ? (
            <p className="fe-nota">Esta empresa no ha enviado solicitud. Igual puedes conectarla o regalarle facturas.</p>
          ) : (
            <>
              <div className="adm-fe-datos">
                {dato("Estado", ETIQUETA[s.estado]?.t)}
                {dato("Tipo de persona", s.tipoPersona === 1 ? "Jurídica" : "Natural")}
                {dato(s.tipoPersona === 1 ? "Razón social" : "Nombre", s.razonSocial)}
                {dato(
                  s.tipoDocumento === 6 ? "NIT" : "Documento",
                  s.numeroDocumento ? `${s.numeroDocumento}${s.digitoVerificacion ? "-" + s.digitoVerificacion : ""}` : null
                )}
                {dato("Nombre comercial", s.nombreComercial)}
                {dato("Régimen", s.responsabilidad ? RESP[s.responsabilidad] : null)}
                {dato("Dirección", [s.direccion, s.ciudad, s.departamento].filter(Boolean).join(", "))}
                {dato("Teléfono", s.telefono)}
                {dato("Correo de facturación", s.emailFacturacion)}
                {s.tipoPersona === 1 && dato("Representante legal", [s.representanteNombre, s.representanteDocumento && `CC ${s.representanteDocumento}`].filter(Boolean).join(" · "))}
                {dato("Autorización", s.aceptaAutorizacion ? `Aceptada ${fecha(s.aceptadoEn)}` : "No")}
                {dato("Enviada", fecha(s.enviadaEn))}
              </div>
              {s.tieneRut && (
                <button type="button" className="secondary" onClick={() => void verRut()}>
                  📄 Ver RUT
                </button>
              )}
              <label className="adm-fe-campo">
                Mensaje para el cliente (lo ve en su pantalla)
                <textarea value={nota} onChange={(e) => setNota(e.target.value)} rows={2} maxLength={1000} placeholder="Ej.: Te escribimos al correo para completar la habilitación en la DIAN." />
              </label>
              <div className="toolbar">
                <button type="button" className="secondary" disabled={!!ocupado} onClick={() => void cambiarEstado("EN_HABILITACION")}>
                  En habilitación
                </button>
                <button type="button" className="secondary" disabled={!!ocupado} onClick={() => void cambiarEstado("RECHAZADA")}>
                  Pedir corrección
                </button>
                <button type="button" className="secondary" disabled={!!ocupado} onClick={() => void cambiarEstado(s.estado)}>
                  Solo guardar mensaje
                </button>
              </div>
            </>
          )}
        </section>

        <section>
          <h5>Conexión con TFactura</h5>
          {fila.conectada ? (
            <>
              <p className="fe-nota">
                <span className={`badge ${fila.conexion?.ok === false ? "danger" : "success"}`}>{fila.conexion?.ok === false ? "Con error" : "Conectada"}</span>{" "}
                {fila.conexion?.mensaje}
              </p>
              <div className="toolbar">
                <button
                  type="button"
                  className="secondary"
                  disabled={!!ocupado}
                  onClick={() =>
                    void hacer("probar", async () => {
                      const { data } = await api.post(`/facturacion/admin/empresas/${fila.empresaId}/probar`);
                      return data.ok ? `Conexión correcta: ${data.mensaje}` : `Falló: ${data.mensaje}`;
                    })
                  }
                >
                  {ocupado === "probar" ? "Probando..." : "Probar conexión"}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={!!ocupado}
                  onClick={async () => {
                    if (!(await confirmar(`¿Desconectar a ${fila.empresa}? Dejará de poder facturar electrónicamente.`))) return;
                    void hacer("desconectar", async () => {
                      await api.delete(`/facturacion/admin/empresas/${fila.empresaId}/conexion`);
                      return "Empresa desconectada.";
                    });
                  }}
                >
                  Desconectar
                </button>
              </div>
            </>
          ) : (
            <p className="fe-nota">Cuando TFactura cree la cuenta de esta empresa, escribe aquí sus datos. Al conectarla, el cliente la ve como “Activa”.</p>
          )}
          <form
            className="adm-fe-claves"
            onSubmit={(e) => {
              e.preventDefault();
              void hacer("conectar", async () => {
                const { data } = await api.put(`/facturacion/admin/empresas/${fila.empresaId}/conexion`, claves);
                setClaves({ identificador: "", usuario: "", password: "", clavePublica: "" });
                return `¡Conectada! ${data.mensaje}`;
              });
            }}
          >
            <label className="adm-fe-campo">
              Identificador de usuario / User identifier
              <input value={claves.identificador} onChange={(e) => setClaves({ ...claves, identificador: e.target.value })} autoComplete="off" required />
            </label>
            <details open={!appGlobal}>
              <summary>{appGlobal ? "Usar claves propias de esta empresa (opcional)" : "Claves de la aplicación de esta empresa"}</summary>
              <label className="adm-fe-campo">
                Usuario / Username
                <input value={claves.usuario} onChange={(e) => setClaves({ ...claves, usuario: e.target.value })} autoComplete="off" required={!appGlobal} />
              </label>
              <label className="adm-fe-campo">
                Contraseña / Password
                <input type="password" value={claves.password} onChange={(e) => setClaves({ ...claves, password: e.target.value })} autoComplete="new-password" required={!appGlobal} />
              </label>
              <label className="adm-fe-campo">
                Clave pública / Public key
                <input value={claves.clavePublica} onChange={(e) => setClaves({ ...claves, clavePublica: e.target.value })} autoComplete="off" required={!appGlobal} />
              </label>
            </details>
            <button type="submit" disabled={!!ocupado}>
              {ocupado === "conectar" ? "Probando conexión..." : fila.conectada ? "Cambiar claves y probar" : "Conectar y probar"}
            </button>
          </form>
        </section>

        <section>
          <h5>Facturas de cortesía</h5>
          <p className="fe-nota">Disponibles ahora: {fila.disponibles}. Las de cortesía duran 30 días (+1 mes para usar lo que sobre).</p>
          <div className="toolbar">
            <input type="number" min={1} max={1000} value={cortesia} onChange={(e) => setCortesia(e.target.value)} style={{ width: 110 }} />
            <button
              type="button"
              className="secondary"
              disabled={!!ocupado || !(Number(cortesia) > 0)}
              onClick={() =>
                void hacer("cortesia", async () => {
                  await api.post("/facturacion/admin/cortesia", { empresaId: fila.empresaId, cantidad: Number(cortesia) });
                  return `Se cargaron ${cortesia} facturas de cortesía a ${fila.empresa}.`;
                })
              }
            >
              {ocupado === "cortesia" ? "Cargando..." : "Regalar facturas"}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
