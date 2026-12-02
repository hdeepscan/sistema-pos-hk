import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";
import { mensajeError } from "../../lib/errores";
import { AdminPagina, fechaHora } from "./AdminNav";

// Anuncios dentro de CENTRALA: aparecen arriba de la pantalla de los clientes elegidos.

interface Anuncio {
  id: string;
  titulo: string;
  mensaje: string;
  tipo: "INFO" | "NOVEDAD" | "MANTENIMIENTO";
  dirigidoA: string;
  empresaIds: string[];
  desde: string;
  hasta: string | null;
  activo: boolean;
}

const TIPOS = [
  ["INFO", "ℹ️ Información"],
  ["NOVEDAD", "✨ Novedad"],
  ["MANTENIMIENTO", "🛠️ Mantenimiento"],
];
const DESTINOS = [
  ["TODOS", "Todos los clientes"],
  ["PAGANDO", "Clientes que pagan"],
  ["PRUEBA", "Clientes en prueba"],
  ["VENCIDOS", "Clientes vencidos"],
  ["ELEGIDOS", "Negocios que yo elija"],
];

/** Fecha local para un <input type="datetime-local">. */
function aLocal(f?: string | null) {
  if (!f) return "";
  const d = new Date(f);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

const VACIO = { titulo: "", mensaje: "", tipo: "INFO", dirigidoA: "TODOS", empresaIds: [] as string[], desde: "", hasta: "", activo: true };

export default function AdminAnuncios() {
  const [lista, setLista] = useState<Anuncio[] | null>(null);
  const [clientes, setClientes] = useState<{ id: string; nombre: string }[]>([]);
  const [form, setForm] = useState<typeof VACIO | null>(null);
  const [formId, setFormId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(() => {
    api
      .get<Anuncio[]>("/admin/anuncios")
      .then(({ data }) => setLista(data))
      .catch((err) => setError(mensajeError(err, "No se pudieron cargar los anuncios")));
  }, []);
  useEffect(() => {
    cargar();
    api.get("/admin/clientes").then(({ data }) => setClientes(data.map((c: any) => ({ id: c.id, nombre: c.nombre })))).catch(() => {});
  }, [cargar]);

  async function guardar() {
    if (!form) return;
    const cuerpo = {
      ...form,
      desde: form.desde ? new Date(form.desde).toISOString() : null,
      hasta: form.hasta ? new Date(form.hasta).toISOString() : null,
    };
    try {
      if (formId) await api.put(`/admin/anuncios/${formId}`, cuerpo);
      else await api.post("/admin/anuncios", cuerpo);
      setForm(null);
      setFormId(null);
      cargar();
    } catch (err) {
      setError(mensajeError(err, "No se pudo guardar"));
    }
  }

  const ahora = Date.now();
  const vigente = (a: Anuncio) => a.activo && +new Date(a.desde) <= ahora && (!a.hasta || +new Date(a.hasta) > ahora);

  return (
    <AdminPagina
      titulo="Anuncios"
      descripcion="Avisos que aparecen arriba de la pantalla de tus clientes: mantenimientos, novedades, promociones."
      acciones={
        <button
          onClick={() => {
            setForm({ ...VACIO });
            setFormId(null);
          }}
        >
          + Nuevo anuncio
        </button>
      }
    >
      {error && <p className="error-text">{error}</p>}

      {form && (
        <div className="card fc-form">
          <label>
            Título
            <input className="form-input" value={form.titulo} maxLength={120} placeholder="Mantenimiento programado" onChange={(e) => setForm({ ...form, titulo: e.target.value })} />
          </label>
          <label>
            Mensaje
            <textarea className="form-input" rows={3} maxLength={1000} value={form.mensaje} placeholder="El domingo de 2 a 4 a. m. CENTRALA estará en mantenimiento." onChange={(e) => setForm({ ...form, mensaje: e.target.value })} />
          </label>
          <div className="fc-fila">
            <label>
              Tipo
              <select className="form-select" value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })}>
                {TIPOS.map(([k, n]) => (
                  <option key={k} value={k}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Para quién
              <select className="form-select" value={form.dirigidoA} onChange={(e) => setForm({ ...form, dirigidoA: e.target.value })}>
                {DESTINOS.map(([k, n]) => (
                  <option key={k} value={k}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {form.dirigidoA === "ELEGIDOS" && (
            <div className="ap-elegir">
              {clientes.map((c) => (
                <label key={c.id} className="ap-check">
                  <input
                    type="checkbox"
                    checked={form.empresaIds.includes(c.id)}
                    onChange={(e) =>
                      setForm({ ...form, empresaIds: e.target.checked ? [...form.empresaIds, c.id] : form.empresaIds.filter((x) => x !== c.id) })
                    }
                  />
                  {c.nombre}
                </label>
              ))}
            </div>
          )}
          <div className="fc-fila">
            <label>
              Desde (vacío = ya)
              <input className="form-input" type="datetime-local" value={form.desde} onChange={(e) => setForm({ ...form, desde: e.target.value })} />
            </label>
            <label>
              Hasta (vacío = sin fin)
              <input className="form-input" type="datetime-local" value={form.hasta} onChange={(e) => setForm({ ...form, hasta: e.target.value })} />
            </label>
          </div>
          <label className="ap-check">
            <input type="checkbox" checked={form.activo} onChange={(e) => setForm({ ...form, activo: e.target.checked })} /> Activo
          </label>
          {form.titulo && form.mensaje && (
            <div className={`anuncio anuncio-${form.tipo.toLowerCase()}`}>
              <span className="anuncio-icono">{form.tipo === "MANTENIMIENTO" ? "🛠️" : form.tipo === "NOVEDAD" ? "✨" : "ℹ️"}</span>
              <div className="anuncio-texto">
                <strong>{form.titulo}</strong>
                <span>{form.mensaje}</span>
              </div>
            </div>
          )}
          <div className="ap-acciones">
            <button onClick={guardar} disabled={!form.titulo.trim() || !form.mensaje.trim()}>
              {formId ? "Guardar cambios" : "Publicar anuncio"}
            </button>
            <button className="secondary" onClick={() => setForm(null)}>
              Cancelar
            </button>
          </div>
        </div>
      )}

      {lista === null ? (
        <p className="ap-vacio">Cargando…</p>
      ) : lista.length === 0 ? (
        <div className="card ap-vacio">Aún no has publicado anuncios.</div>
      ) : (
        <div className="ap-lista">
          {lista.map((a) => (
            <div key={a.id} className="card ap-anuncio">
              <div className="ap-alerta-cab">
                <span className={`ap-nivel ${vigente(a) ? "nivel-ok" : "nivel-baja"}`}>{vigente(a) ? "Visible ahora" : a.activo ? "Programado / terminado" : "Inactivo"}</span>
                <span className="ap-tipo">{TIPOS.find(([k]) => k === a.tipo)?.[1]}</span>
                <span className="ap-tipo">{DESTINOS.find(([k]) => k === a.dirigidoA)?.[1]}{a.dirigidoA === "ELEGIDOS" ? ` (${a.empresaIds.length})` : ""}</span>
              </div>
              <strong>{a.titulo}</strong>
              <p>{a.mensaje}</p>
              <small className="celda-sub">
                Desde {fechaHora(a.desde)}
                {a.hasta ? ` hasta ${fechaHora(a.hasta)}` : " · sin fecha de fin"}
              </small>
              <div className="ap-acciones">
                <button
                  className="secondary"
                  onClick={() => {
                    setFormId(a.id);
                    setForm({ titulo: a.titulo, mensaje: a.mensaje, tipo: a.tipo, dirigidoA: a.dirigidoA, empresaIds: a.empresaIds, desde: aLocal(a.desde), hasta: aLocal(a.hasta), activo: a.activo });
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                >
                  Editar
                </button>
                <button
                  className="secondary"
                  onClick={async () => {
                    await api.put(`/admin/anuncios/${a.id}`, { ...a, activo: !a.activo });
                    cargar();
                  }}
                >
                  {a.activo ? "Desactivar" : "Activar"}
                </button>
                <button
                  className="secondary"
                  onClick={async () => {
                    if (!window.confirm("¿Eliminar este anuncio?")) return;
                    await api.delete(`/admin/anuncios/${a.id}`);
                    cargar();
                  }}
                >
                  Eliminar
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </AdminPagina>
  );
}
