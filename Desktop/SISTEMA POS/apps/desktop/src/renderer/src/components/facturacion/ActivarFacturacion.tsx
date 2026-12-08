import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { mensajeError } from "../../lib/errores";
import { Esqueleto } from "../Estados";

// Solicitud de activación de la facturación electrónica: el cliente llena los datos legales de su
// negocio, sube el RUT y autoriza. CENTRALA prepara y conecta la cuenta de TFactura; la habilitación
// ante la DIAN la hace el cliente desde su propia cuenta de la DIAN (TFactura lo confirmó: nadie más puede entrar).

interface Solicitud {
  estado: string;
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
  aceptaAutorizacion: boolean;
  tieneRut: boolean;
  rutNombre?: string | null;
  notaAdmin?: string | null;
}

const RESPONSABILIDADES = [
  { v: "47", t: "Régimen simple de tributación (RST)" },
  { v: "99", t: "Régimen ordinario – No aplica / Otros" },
  { v: "13", t: "Gran contribuyente" },
  { v: "15", t: "Autorretenedor" },
  { v: "23", t: "Agente de retención de IVA" },
];

/** Dígito de verificación del NIT (algoritmo DIAN). */
function digitoVerificacion(nit: string): string {
  const pesos = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];
  const d = nit.replace(/\D/g, "").split("").reverse();
  if (!d.length) return "";
  const suma = d.reduce((acc, n, i) => acc + Number(n) * pesos[i], 0) % 11;
  return String(suma > 1 ? 11 - suma : suma);
}

function aBase64(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });
}

export function ActivarFacturacion({ onCerrar, onEnviada }: { onCerrar: () => void; onEnviada: () => void }) {
  const [s, setS] = useState<Solicitud | null>(null);
  const [rut, setRut] = useState<File | null>(null);
  const [guardando, setGuardando] = useState<"borrador" | "enviar" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<Solicitud>("/facturacion/solicitud")
      .then(({ data }) => setS(data))
      .catch((err) => setError(mensajeError(err)));
  }, []);

  if (!s) {
    return (
      <div className="modal-backdrop">
        <div className="card fe-activar">{error ? <span className="error-text">{error}</span> : <Esqueleto filas={3} />}</div>
      </div>
    );
  }

  const esNit = s.tipoDocumento === 6;
  const juridica = s.tipoPersona === 1;
  const campo = (k: keyof Solicitud) => ({
    value: (s[k] as string | null) ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setS({ ...s, [k]: e.target.value }),
  });

  async function guardar(enviar: boolean) {
    if (!s) return;
    setGuardando(enviar ? "enviar" : "borrador");
    setError(null);
    setAviso(null);
    try {
      const { data } = await api.put<Solicitud>("/facturacion/solicitud", {
        tipoPersona: s.tipoPersona,
        razonSocial: s.razonSocial || null,
        nombreComercial: s.nombreComercial || null,
        tipoDocumento: s.tipoDocumento,
        numeroDocumento: s.numeroDocumento?.replace(/[^\dA-Za-z]/g, "") || null,
        digitoVerificacion: esNit ? s.digitoVerificacion || null : null,
        responsabilidad: s.responsabilidad || null,
        direccion: s.direccion || null,
        ciudad: s.ciudad || null,
        departamento: s.departamento || null,
        telefono: s.telefono || null,
        emailFacturacion: s.emailFacturacion || null,
        representanteNombre: juridica ? s.representanteNombre || null : null,
        representanteDocumento: juridica ? s.representanteDocumento || null : null,
        aceptaAutorizacion: s.aceptaAutorizacion,
        rut: rut ? { nombre: rut.name, datos: await aBase64(rut) } : undefined,
        enviar,
      });
      setS(data);
      setRut(null);
      if (enviar) onEnviada();
      else setAviso("Guardado. Puedes terminar después.");
    } catch (err) {
      setError(mensajeError(err, "No se pudo guardar la solicitud"));
    } finally {
      setGuardando(null);
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="card fe-activar">
        <div className="fe-activar-cabecera">
          <h4>Activar facturación electrónica</h4>
          <button type="button" className="secondary" onClick={onCerrar}>
            Cerrar
          </button>
        </div>
        <p className="fe-nota">
          Con estos datos preparamos tu cuenta de facturación con nuestro proveedor tecnológico (TFactura, aliado de CADENA
          S.A.). Tus facturas salen con <b>el NIT de tu negocio</b>, así que los datos deben coincidir con tu RUT.
        </p>
        <div className="fe-nota">
          <b>Ten a la mano:</b>
          <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
            <li>Tu RUT actualizado (en PDF).</li>
            <li>Tu usuario y contraseña de la DIAN: la habilitación como facturador la haces tú desde tu cuenta de la DIAN (por seguridad, nadie más puede entrar). Te guiamos paso a paso.</li>
            <li>Tu numeración de facturación, si ya la solicitaste. Si no la tienes, te ayudamos a pedirla.</li>
          </ul>
        </div>
        {s.notaAdmin && <p className="fe-nota-admin">💬 {s.notaAdmin}</p>}

        <div className="fe-activar-seccion">
          <h5>1. Tu negocio</h5>
          <div className="fe-activar-grid">
            <label>
              Tipo de persona
              <select
                value={s.tipoPersona}
                onChange={(e) => {
                  const tp = Number(e.target.value);
                  setS({ ...s, tipoPersona: tp, tipoDocumento: tp === 1 ? 6 : s.tipoDocumento === 6 ? 3 : s.tipoDocumento });
                }}
              >
                <option value={1}>Persona jurídica (empresa, SAS…)</option>
                <option value={2}>Persona natural (comerciante)</option>
              </select>
            </label>
            <label>
              Documento
              <select value={s.tipoDocumento} onChange={(e) => setS({ ...s, tipoDocumento: Number(e.target.value) })}>
                <option value={6}>NIT</option>
                {!juridica && <option value={3}>Cédula de ciudadanía</option>}
                {!juridica && <option value={5}>Cédula de extranjería</option>}
              </select>
            </label>
            <label className="fe-activar-ancho">
              {juridica ? "Razón social (como aparece en el RUT)" : "Nombre completo (como aparece en el RUT)"}
              <input {...campo("razonSocial")} />
            </label>
            <label>
              {esNit ? "NIT (sin dígito de verificación)" : "Número de documento"}
              <input
                {...campo("numeroDocumento")}
                inputMode="numeric"
                onChange={(e) => {
                  const v = e.target.value.replace(/[^\d]/g, "");
                  setS({ ...s, numeroDocumento: v, ...(esNit ? { digitoVerificacion: digitoVerificacion(v) } : {}) });
                }}
              />
            </label>
            {esNit && (
              <label>
                Dígito de verificación
                <input {...campo("digitoVerificacion")} maxLength={1} inputMode="numeric" />
              </label>
            )}
            <label>
              Nombre comercial (opcional)
              <input {...campo("nombreComercial")} />
            </label>
            <label className="fe-activar-ancho">
              Régimen / responsabilidad fiscal
              <select value={s.responsabilidad ?? ""} onChange={(e) => setS({ ...s, responsabilidad: e.target.value || null })}>
                <option value="">Elige el que aparece en tu RUT…</option>
                {RESPONSABILIDADES.map((r) => (
                  <option key={r.v} value={r.v}>
                    {r.t}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <div className="fe-activar-seccion">
          <h5>2. Contacto y dirección fiscal</h5>
          <div className="fe-activar-grid">
            <label className="fe-activar-ancho">
              Dirección
              <input {...campo("direccion")} />
            </label>
            <label>
              Ciudad / municipio
              <input {...campo("ciudad")} />
            </label>
            <label>
              Departamento
              <input {...campo("departamento")} />
            </label>
            <label>
              Teléfono
              <input {...campo("telefono")} inputMode="tel" />
            </label>
            <label>
              Correo para facturación
              <input {...campo("emailFacturacion")} type="email" />
            </label>
            {juridica && (
              <>
                <label>
                  Representante legal
                  <input {...campo("representanteNombre")} />
                </label>
                <label>
                  Cédula del representante
                  <input {...campo("representanteDocumento")} inputMode="numeric" />
                </label>
              </>
            )}
          </div>
        </div>

        <div className="fe-activar-seccion">
          <h5>3. RUT</h5>
          <label className="fe-activar-archivo">
            <input type="file" accept="application/pdf" onChange={(e) => setRut(e.target.files?.[0] ?? null)} />
            <span>
              {rut
                ? `📄 ${rut.name}`
                : s.tieneRut
                  ? `📄 ${s.rutNombre ?? "RUT"} (ya cargado · toca para cambiarlo)`
                  : "Sube tu RUT actualizado en PDF (máx. 8 MB)"}
            </span>
          </label>
        </div>

        <label className="fe-activar-autoriza">
          <input type="checkbox" checked={s.aceptaAutorizacion} onChange={(e) => setS({ ...s, aceptaAutorizacion: e.target.checked })} />
          <span>
            Autorizo a CENTRALA S.A.S. y a su proveedor tecnológico (TFactura / CADENA S.A.) a usar estos datos para crear y
            conectar mi cuenta de facturación electrónica, y a emitir, a nombre de mi negocio, las facturas electrónicas y
            notas crédito que yo genere desde CENTRALA. Entiendo que la habilitación como facturador la hago yo desde mi
            cuenta de la DIAN. Declaro que los datos son correctos.
          </span>
        </label>

        {error && <p className="error-text">{error}</p>}
        {aviso && <p className="fe-aviso">{aviso}</p>}

        <div className="fe-activar-acciones">
          <button type="button" className="secondary" disabled={!!guardando} onClick={() => void guardar(false)}>
            {guardando === "borrador" ? "Guardando..." : "Guardar y seguir después"}
          </button>
          <button type="button" disabled={!!guardando} onClick={() => void guardar(true)}>
            {guardando === "enviar" ? "Enviando..." : "Enviar solicitud"}
          </button>
        </div>
      </div>
    </div>
  );
}
