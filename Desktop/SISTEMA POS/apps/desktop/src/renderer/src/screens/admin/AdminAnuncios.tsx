import { useCallback, useEffect, useRef, useState } from "react";
import { Copy, Eye, Film, Image as ImageIcon, Link2, Megaphone, MousePointerClick, PanelTop, Trash2, Upload, X } from "lucide-react";
import { api } from "../../lib/api";
import { mensajeError } from "../../lib/errores";
import { AdminPagina, fechaHora } from "./AdminNav";
import { AnuncioVista, AvisoAnuncio, BannerAnuncio, PopupAnuncio, urlMedia } from "../../components/anuncios/PiezasAnuncio";
import { confirmar } from "../../lib/dialogo";
import { Esqueleto } from "../../components/Estados";

// Anuncios para los clientes de CENTRALA: avisos, banners con imagen/GIF/video y ventanas
// emergentes con videos (YouTube, Vimeo o subidos), botones con enlace, a quién y cada cuánto.

interface Anuncio {
  id: string;
  titulo: string;
  mensaje: string;
  tipo: string;
  formato: "AVISO" | "BANNER" | "POPUP";
  mediaTipo: AnuncioVista["mediaTipo"];
  mediaId: string | null;
  mediaEnlace: string | null;
  botonTexto: string | null;
  botonUrl: string | null;
  frecuencia: "UNA_VEZ" | "DIARIA" | "SIEMPRE";
  dirigidoA: string;
  empresaIds: string[];
  desde: string;
  hasta: string | null;
  activo: boolean;
  vistas: number;
  clics: number;
}

const FORMATOS = [
  { k: "POPUP", nombre: "Ventana emergente", desc: "Aparece en el centro al entrar: ideal para videos, sorteos y lanzamientos.", icono: <Megaphone size={22} /> },
  { k: "BANNER", nombre: "Banner", desc: "Imagen, GIF o video a lo ancho arriba de la pantalla. Rotan si hay varios.", icono: <PanelTop size={22} /> },
  { k: "AVISO", nombre: "Aviso", desc: "Franja de texto: mantenimientos, recordatorios, novedades rápidas.", icono: <ImageIcon size={22} /> },
] as const;

const TIPOS = [
  ["INFO", "ℹ️ Información"],
  ["NOVEDAD", "✨ Novedad"],
  ["PROMO", "🎁 Promoción"],
  ["SORTEO", "🎉 Sorteo"],
  ["MANTENIMIENTO", "🛠️ Mantenimiento"],
];
const DESTINOS = [
  ["TODOS", "Todos los clientes"],
  ["PAGANDO", "Clientes que pagan"],
  ["PRUEBA", "Clientes en prueba"],
  ["VENCIDOS", "Clientes vencidos"],
  ["ELEGIDOS", "Negocios que yo elija"],
];
const FRECUENCIAS = [
  ["UNA_VEZ", "Una sola vez"],
  ["DIARIA", "Una vez al día"],
  ["SIEMPRE", "Cada vez que entren"],
];
const NOMBRE_FORMATO: Record<string, string> = { POPUP: "Ventana emergente", BANNER: "Banner", AVISO: "Aviso" };
const ACEPTA = "image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm";

/** Fecha local para un <input type="datetime-local">. */
function aLocal(f?: string | null) {
  if (!f) return "";
  const d = new Date(f);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

type Form = {
  formato: "AVISO" | "BANNER" | "POPUP";
  titulo: string;
  mensaje: string;
  tipo: string;
  mediaModo: "ARCHIVO" | "ENLACE";
  mediaId: string | null;
  mediaTipo: AnuncioVista["mediaTipo"];
  mediaEnlace: string;
  botonTexto: string;
  botonUrl: string;
  frecuencia: "UNA_VEZ" | "DIARIA" | "SIEMPRE";
  dirigidoA: string;
  empresaIds: string[];
  desde: string;
  hasta: string;
  activo: boolean;
};

const nuevo = (formato: Form["formato"]): Form => ({
  formato,
  titulo: "",
  mensaje: "",
  tipo: formato === "AVISO" ? "INFO" : "NOVEDAD",
  mediaModo: "ARCHIVO",
  mediaId: null,
  mediaTipo: null,
  mediaEnlace: "",
  botonTexto: "",
  botonUrl: "",
  frecuencia: "UNA_VEZ",
  dirigidoA: "TODOS",
  empresaIds: [],
  desde: "",
  hasta: "",
  activo: true,
});

function tipoVideoExterno(enlace: string): "YOUTUBE" | "VIMEO" | null {
  if (/(youtube\.com|youtu\.be)/i.test(enlace)) return "YOUTUBE";
  if (/vimeo\.com/i.test(enlace)) return "VIMEO";
  return null;
}

/** Cómo lo verá el cliente (para la vista previa). */
function aVista(f: Form, id = "vista-previa"): AnuncioVista {
  const externo = f.mediaModo === "ENLACE" ? tipoVideoExterno(f.mediaEnlace) : null;
  return {
    id,
    titulo: f.titulo,
    mensaje: f.mensaje,
    tipo: f.tipo,
    formato: f.formato,
    mediaTipo: f.mediaModo === "ARCHIVO" ? f.mediaTipo : externo,
    mediaUrl: f.mediaModo === "ARCHIVO" && f.mediaId ? `/anuncios/media/${f.mediaId}` : null,
    mediaEnlace: externo ? f.mediaEnlace : null,
    botonTexto: f.botonTexto || null,
    botonUrl: f.botonUrl ? (/^https?:\/\//i.test(f.botonUrl) ? f.botonUrl : `https://${f.botonUrl}`) : null,
    frecuencia: f.frecuencia,
  };
}

function leerArchivo(file: File): Promise<string> {
  return new Promise((ok, mal) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => mal(new Error("No se pudo leer el archivo"));
    r.readAsDataURL(file);
  });
}

export default function AdminAnuncios() {
  const [lista, setLista] = useState<Anuncio[] | null>(null);
  const [clientes, setClientes] = useState<{ id: string; nombre: string }[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [formId, setFormId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [subiendo, setSubiendo] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [arrastrando, setArrastrando] = useState(false);
  const [vistaGrande, setVistaGrande] = useState(false);
  const entrada = useRef<HTMLInputElement>(null);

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

  function abrir(f: Form, id: string | null = null) {
    setForm(f);
    setFormId(id);
    setError(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function subir(file: File | undefined) {
    if (!file || !form) return;
    if (!ACEPTA.split(",").includes(file.type)) {
      setError("Ese archivo no sirve. Usa JPG, PNG, WEBP, GIF, MP4 o WEBM.");
      return;
    }
    const maxMB = file.type.startsWith("video/") ? 40 : file.type === "image/gif" ? 12 : 8;
    if (file.size > maxMB * 1024 * 1024) {
      setError(`El archivo pesa ${(file.size / 1048576).toFixed(1)} MB; el máximo es ${maxMB} MB.${file.type.startsWith("video/") ? " Para videos largos sube el video a YouTube y pega el enlace." : ""}`);
      return;
    }
    setSubiendo(true);
    setError(null);
    try {
      const base64 = await leerArchivo(file);
      const { data } = await api.post("/admin/anuncios/media", { mime: file.type, base64 });
      setForm((f) => (f ? { ...f, mediaModo: "ARCHIVO", mediaId: data.id, mediaTipo: data.mediaTipo } : f));
    } catch (err) {
      setError(mensajeError(err, "No se pudo subir el archivo"));
    } finally {
      setSubiendo(false);
    }
  }

  async function guardar() {
    if (!form) return;
    setGuardando(true);
    const cuerpo = {
      formato: form.formato,
      titulo: form.titulo,
      mensaje: form.mensaje,
      tipo: form.tipo,
      mediaId: form.mediaModo === "ARCHIVO" ? form.mediaId : null,
      mediaEnlace: form.mediaModo === "ENLACE" ? form.mediaEnlace : null,
      botonTexto: form.botonTexto,
      botonUrl: form.botonUrl,
      frecuencia: form.frecuencia,
      dirigidoA: form.dirigidoA,
      empresaIds: form.empresaIds,
      activo: form.activo,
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
    } finally {
      setGuardando(false);
    }
  }

  function desdeAnuncio(a: Anuncio): Form {
    return {
      formato: a.formato ?? "AVISO",
      titulo: a.titulo,
      mensaje: a.mensaje,
      tipo: a.tipo,
      mediaModo: a.mediaEnlace ? "ENLACE" : "ARCHIVO",
      mediaId: a.mediaId,
      mediaTipo: a.mediaId ? a.mediaTipo : null,
      mediaEnlace: a.mediaEnlace ?? "",
      botonTexto: a.botonTexto ?? "",
      botonUrl: a.botonUrl ?? "",
      frecuencia: a.frecuencia ?? "UNA_VEZ",
      dirigidoA: a.dirigidoA,
      empresaIds: a.empresaIds,
      desde: aLocal(a.desde),
      hasta: aLocal(a.hasta),
      activo: a.activo,
    };
  }

  const ahora = Date.now();
  const vigente = (a: Anuncio) => a.activo && +new Date(a.desde) <= ahora && (!a.hasta || +new Date(a.hasta) > ahora);
  const vista = form ? aVista(form) : null;
  const tieneMedio = !!vista?.mediaTipo;
  const puedeGuardar =
    !!form &&
    !subiendo &&
    (form.formato === "AVISO" ? !!form.titulo.trim() && !!form.mensaje.trim() : form.formato === "BANNER" ? tieneMedio : tieneMedio || !!form.mensaje.trim());

  return (
    <AdminPagina
      titulo="Anuncios"
      descripcion="Muéstrales a tus clientes videos, banners, GIFs, sorteos y novedades dentro de CENTRALA."
      acciones={
        !form && (
          <button type="button" onClick={() => abrir(nuevo("POPUP"))}>
            + Nuevo anuncio
          </button>
        )
      }
    >
      <style>{estilos}</style>
      {error && <p className="error-text">{error}</p>}

      {!form && (
        <div className="ane-formatos">
          {FORMATOS.map((f) => (
            <button key={f.k} type="button" className="ane-formato" onClick={() => abrir(nuevo(f.k))}>
              <span className="ane-formato-icono">{f.icono}</span>
              <strong>{f.nombre}</strong>
              <small>{f.desc}</small>
            </button>
          ))}
        </div>
      )}

      {form && vista && (
        <div className="ane-editor">
          <div className="card ane-campos">
            <div className="ane-tabs">
              {FORMATOS.map((f) => (
                <button key={f.k} type="button" className={`ane-tab ${form.formato === f.k ? "on" : ""}`} onClick={() => setForm({ ...form, formato: f.k })}>
                  {f.icono} {f.nombre}
                </button>
              ))}
            </div>

            {form.formato !== "AVISO" && (
              <div className="ane-bloque">
                <div className="ane-bloque-cab">
                  <strong>Imagen, GIF o video</strong>
                  <div className="ane-modo">
                    <button type="button" className={form.mediaModo === "ARCHIVO" ? "on" : ""} onClick={() => setForm({ ...form, mediaModo: "ARCHIVO" })}>
                      <Upload size={14} /> Subir archivo
                    </button>
                    <button type="button" className={form.mediaModo === "ENLACE" ? "on" : ""} onClick={() => setForm({ ...form, mediaModo: "ENLACE" })}>
                      <Film size={14} /> YouTube / Vimeo
                    </button>
                  </div>
                </div>
                {form.mediaModo === "ARCHIVO" ? (
                  <div
                    className={`ane-soltar ${arrastrando ? "arrastrando" : ""} ${form.mediaId ? "con-archivo" : ""}`}
                    onClick={() => entrada.current?.click()}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setArrastrando(true);
                    }}
                    onDragLeave={() => setArrastrando(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setArrastrando(false);
                      subir(e.dataTransfer.files?.[0]);
                    }}
                  >
                    <input ref={entrada} type="file" accept={ACEPTA} hidden onChange={(e) => subir(e.target.files?.[0])} />
                    {subiendo ? (
                      <span>⏳ Subiendo…</span>
                    ) : form.mediaId ? (
                      <>
                        {form.mediaTipo === "VIDEO" ? <video src={urlMedia(`/anuncios/media/${form.mediaId}`)} muted /> : <img src={urlMedia(`/anuncios/media/${form.mediaId}`)} alt="" />}
                        <span className="ane-soltar-cambiar">Cambiar archivo</span>
                        <button
                          type="button"
                          className="ane-quitar"
                          onClick={(e) => {
                            e.stopPropagation();
                            setForm({ ...form, mediaId: null, mediaTipo: null });
                          }}
                          aria-label="Quitar archivo"
                        >
                          <X size={14} />
                        </button>
                      </>
                    ) : (
                      <>
                        <Upload size={26} />
                        <strong>Arrastra aquí o haz clic para elegir</strong>
                        <small>JPG, PNG, WEBP o GIF (hasta 8 MB, GIF 12 MB) · Video MP4 o WEBM (hasta 40 MB)</small>
                        <small>Tamaño ideal del banner: 1600 × 400 px · ventana: 1200 × 675 px</small>
                      </>
                    )}
                  </div>
                ) : (
                  <label>
                    Enlace del video
                    <input
                      className="form-input"
                      value={form.mediaEnlace}
                      placeholder="https://www.youtube.com/watch?v=…"
                      onChange={(e) => setForm({ ...form, mediaEnlace: e.target.value })}
                    />
                    {form.mediaEnlace && !tipoVideoExterno(form.mediaEnlace) && <small className="ane-aviso">Pega un enlace de YouTube o Vimeo.</small>}
                  </label>
                )}
              </div>
            )}

            <label>
              Título {form.formato === "BANNER" && <small className="ane-opcional">(opcional)</small>}
              <input className="form-input" value={form.titulo} maxLength={120} placeholder="¡Gran sorteo de diciembre! 🎉" onChange={(e) => setForm({ ...form, titulo: e.target.value })} />
            </label>
            <label>
              Mensaje {form.formato !== "AVISO" && <small className="ane-opcional">(opcional · los enlaces que escribas se podrán cliquear)</small>}
              <textarea
                className="form-input"
                rows={3}
                maxLength={2000}
                value={form.mensaje}
                placeholder="Participa por un mes gratis de CENTRALA. Bases en https://www.centrala.com.co/sorteo"
                onChange={(e) => setForm({ ...form, mensaje: e.target.value })}
              />
            </label>

            <div className="ane-bloque">
              <div className="ane-bloque-cab">
                <strong>
                  <Link2 size={15} /> Botón con enlace <small className="ane-opcional">(opcional)</small>
                </strong>
              </div>
              <div className="fc-fila">
                <label>
                  Texto del botón
                  <input className="form-input" value={form.botonTexto} maxLength={40} placeholder="Participar" onChange={(e) => setForm({ ...form, botonTexto: e.target.value })} />
                </label>
                <label>
                  Enlace
                  <input className="form-input" value={form.botonUrl} placeholder="https://… o una pantalla: /referidos" onChange={(e) => setForm({ ...form, botonUrl: e.target.value })} />
                </label>
              </div>
            </div>

            <div className="fc-fila">
              <label>
                Etiqueta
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
              {form.formato === "POPUP" && (
                <label>
                  Cada cuánto le sale
                  <select className="form-select" value={form.frecuencia} onChange={(e) => setForm({ ...form, frecuencia: e.target.value as Form["frecuencia"] })}>
                    {FRECUENCIAS.map(([k, n]) => (
                      <option key={k} value={k}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            {form.dirigidoA === "ELEGIDOS" && (
              <div className="ap-elegir">
                {clientes.map((c) => (
                  <label key={c.id} className="ap-check">
                    <input
                      type="checkbox"
                      checked={form.empresaIds.includes(c.id)}
                      onChange={(e) => setForm({ ...form, empresaIds: e.target.checked ? [...form.empresaIds, c.id] : form.empresaIds.filter((x) => x !== c.id) })}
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
              <input type="checkbox" checked={form.activo} onChange={(e) => setForm({ ...form, activo: e.target.checked })} /> Publicado (si lo desmarcas queda guardado sin mostrarse)
            </label>

            <div className="ap-acciones">
              <button type="button" onClick={guardar} disabled={!puedeGuardar || guardando}>
                {guardando ? "Guardando…" : formId ? "Guardar cambios" : "Publicar"}
              </button>
              <button type="button" className="secondary" onClick={() => setForm(null)}>
                Cancelar
              </button>
            </div>
          </div>

          <div className="ane-previa">
            <div className="ane-previa-cab">
              <strong>
                <Eye size={16} /> Así lo verán tus clientes
              </strong>
              {form.formato === "POPUP" && (
                <button type="button" className="secondary" onClick={() => setVistaGrande(true)}>
                  Ver en grande
                </button>
              )}
            </div>
            <div className={`ane-lienzo formato-${form.formato.toLowerCase()}`}>
              {form.formato === "AVISO" && (form.titulo || form.mensaje ? <AvisoAnuncio a={vista} onCerrar={() => {}} /> : <p className="ane-vacio">Escribe el título y el mensaje.</p>)}
              {form.formato === "BANNER" && (tieneMedio ? <BannerAnuncio a={vista} onCerrar={() => {}} /> : <p className="ane-vacio">Sube una imagen, GIF o video.</p>)}
              {form.formato === "POPUP" &&
                (tieneMedio || form.titulo || form.mensaje ? (
                  <div className="ane-mini-fondo">
                    <PopupAnuncio a={vista} onCerrar={() => {}} />
                  </div>
                ) : (
                  <p className="ane-vacio">Agrega un video, una imagen o un mensaje.</p>
                ))}
            </div>
          </div>
        </div>
      )}

      {vistaGrande && form && vista && (
        <div className="anu-fondo" onClick={() => setVistaGrande(false)}>
          <PopupAnuncio a={vista} onCerrar={() => setVistaGrande(false)} />
        </div>
      )}

      <h3 className="ane-titulo-lista">Tus anuncios</h3>
      {lista === null ? (
        <Esqueleto />
      ) : lista.length === 0 ? (
        <div className="card ap-vacio">Aún no has publicado anuncios. Elige un formato arriba para empezar.</div>
      ) : (
        <div className="ane-lista">
          {lista.map((a) => {
            const v = aVista(desdeAnuncio(a), a.id);
            const ctr = a.vistas > 0 ? Math.round((a.clics / a.vistas) * 1000) / 10 : 0;
            return (
              <div key={a.id} className={`card ane-item ${vigente(a) ? "" : "apagado"}`}>
                <div className="ane-item-medio">
                  {v.mediaTipo === "IMAGEN" ? (
                    <img src={urlMedia(v.mediaUrl)} alt="" />
                  ) : v.mediaTipo === "VIDEO" ? (
                    <video src={urlMedia(v.mediaUrl)} muted preload="metadata" />
                  ) : v.mediaTipo === "YOUTUBE" && v.mediaEnlace ? (
                    <img src={`https://i.ytimg.com/vi/${v.mediaEnlace.match(/v=([\w-]{11})/)?.[1]}/hqdefault.jpg`} alt="" />
                  ) : (
                    <span className="ane-item-icono">{a.formato === "AVISO" ? "📣" : "🎬"}</span>
                  )}
                  <span className="ane-item-formato">{NOMBRE_FORMATO[a.formato] ?? "Aviso"}</span>
                </div>
                <div className="ane-item-cuerpo">
                  <div className="ap-alerta-cab">
                    <span className={`ap-nivel ${vigente(a) ? "nivel-ok" : "nivel-baja"}`}>{vigente(a) ? "Visible ahora" : a.activo ? "Programado / terminado" : "Sin publicar"}</span>
                    <span className="ap-tipo">{TIPOS.find(([k]) => k === a.tipo)?.[1]}</span>
                    <span className="ap-tipo">
                      {DESTINOS.find(([k]) => k === a.dirigidoA)?.[1]}
                      {a.dirigidoA === "ELEGIDOS" ? ` (${a.empresaIds.length})` : ""}
                    </span>
                  </div>
                  <strong>{a.titulo || "(sin título)"}</strong>
                  {a.mensaje && <p>{a.mensaje}</p>}
                  <div className="ane-metricas">
                    <span>
                      <Eye size={14} /> {a.vistas.toLocaleString("es-CO")} vistas
                    </span>
                    <span>
                      <MousePointerClick size={14} /> {a.clics.toLocaleString("es-CO")} clics
                    </span>
                    {a.vistas > 0 && a.botonUrl && <span>{ctr}% le dio clic</span>}
                  </div>
                  <small className="celda-sub">
                    Desde {fechaHora(a.desde)}
                    {a.hasta ? ` hasta ${fechaHora(a.hasta)}` : " · sin fecha de fin"}
                    {a.formato === "POPUP" ? ` · ${FRECUENCIAS.find(([k]) => k === a.frecuencia)?.[1]?.toLowerCase()}` : ""}
                  </small>
                  <div className="ap-acciones">
                    <button type="button" className="secondary" onClick={() => abrir(desdeAnuncio(a), a.id)}>
                      Editar
                    </button>
                    <button type="button" className="secondary" onClick={() => abrir({ ...desdeAnuncio(a), titulo: `${a.titulo} (copia)`.slice(0, 120), activo: false })}>
                      <Copy size={14} /> Duplicar
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={async () => {
                        try {
                          await api.put(`/admin/anuncios/${a.id}`, { ...a, activo: !a.activo });
                          cargar();
                        } catch (err) {
                          setError(mensajeError(err, "No se pudo cambiar"));
                        }
                      }}
                    >
                      {a.activo ? "Despublicar" : "Publicar"}
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={async () => {
                        if (!(await confirmar("¿Eliminar este anuncio? También se borra su imagen o video."))) return;
                        await api.delete(`/admin/anuncios/${a.id}`);
                        cargar();
                      }}
                    >
                      <Trash2 size={14} /> Eliminar
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </AdminPagina>
  );
}

const estilos = `
.ane-formatos { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; margin-bottom: 22px; }
.ap .ane-formato {
  display: flex !important; flex-direction: column; align-items: flex-start; gap: 6px; text-align: left; background: #fff !important; color: #0f172a !important;
  border: 1px solid #e3e8f2 !important; border-radius: 20px !important; padding: 18px !important; box-shadow: 0 12px 30px -18px rgba(8,20,51,.25) !important;
  cursor: pointer; font-weight: 400 !important; text-transform: none !important; min-height: 0 !important;
}
.ap .ane-formato:hover { border-color: #1f5bff !important; transform: translateY(-2px) !important; filter: none !important; }
.ane-formato strong { font-size: 16px; color: #081433; }
.ane-formato small { color: #5b6b85; font-size: 13px; line-height: 1.45; }
.ane-formato-icono { width: 42px; height: 42px; border-radius: 12px; display: grid; place-items: center; color: #fff; background: linear-gradient(120deg,#1f5bff,#2f8cff 45%,#2fe3ff); margin-bottom: 4px; }
.ane-editor { display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); gap: 18px; align-items: start; margin-bottom: 26px; }
.ane-campos { display: flex; flex-direction: column; gap: 14px; }
.ane-campos > label, .ane-bloque label { display: flex; flex-direction: column; gap: 6px; font-weight: 600; font-size: 13.5px; text-transform: none !important; letter-spacing: 0 !important; }
.ane-opcional { font-weight: 500; color: #8a97ad; }
.ane-tabs { display: flex; gap: 6px; flex-wrap: wrap; background: #f5f8fd; border-radius: 999px; padding: 4px; }
.ap .ane-tab, .ap .ane-modo button {
  display: inline-flex !important; align-items: center; gap: 6px; background: transparent !important; color: #3d4b66 !important; border: none !important;
  border-radius: 999px !important; padding: 8px 14px !important; font-weight: 600 !important; font-size: 13.5px !important; box-shadow: none !important; cursor: pointer;
  min-height: 0 !important; text-transform: none !important; transform: none !important; filter: none !important;
}
.ap .ane-tab.on, .ap .ane-modo button.on { background: #fff !important; color: #1f5bff !important; box-shadow: 0 4px 14px -6px rgba(8,20,51,.3) !important; }
.ane-bloque { border: 1px solid #e3e8f2; border-radius: 16px; padding: 14px; display: flex; flex-direction: column; gap: 10px; }
.ane-bloque-cab { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
.ane-bloque-cab strong { display: inline-flex; align-items: center; gap: 6px; font-size: 14px; }
.ane-modo { display: flex; gap: 4px; background: #f5f8fd; border-radius: 999px; padding: 3px; }
.ane-soltar { position: relative; border: 2px dashed #c9d6ef; border-radius: 14px; min-height: 150px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; text-align: center; padding: 16px; color: #5b6b85; cursor: pointer; background: #fafcff; overflow: hidden; }
.ane-soltar:hover, .ane-soltar.arrastrando { border-color: #1f5bff; background: #f0f5ff; }
.ane-soltar strong { color: #081433; }
.ane-soltar small { font-size: 12px; }
.ane-soltar.con-archivo { padding: 0; border-style: solid; }
.ane-soltar img, .ane-soltar video { width: 100%; max-height: 220px; object-fit: contain; background: #0b1530; display: block; }
.ane-soltar-cambiar { position: absolute; bottom: 8px; left: 50%; transform: translateX(-50%); background: rgba(8,20,51,.75); color: #fff; font-size: 12px; font-weight: 600; padding: 5px 12px; border-radius: 999px; }
.ap .ane-quitar { position: absolute !important; top: 8px; right: 8px; width: 28px; height: 28px; padding: 0 !important; min-height: 0 !important; border-radius: 50% !important; background: rgba(8,20,51,.75) !important; color: #fff !important; border: none !important; display: grid !important; place-items: center; box-shadow: none !important; }
.ane-aviso { color: #b45309; font-weight: 500; }
.ane-previa { position: sticky; top: 12px; display: flex; flex-direction: column; gap: 10px; }
.ane-previa-cab { display: flex; justify-content: space-between; align-items: center; }
.ane-previa-cab strong { display: inline-flex; align-items: center; gap: 6px; color: #081433; }
.ane-lienzo { border-radius: 20px; border: 1px solid #e3e8f2; padding: 16px; min-height: 220px; background: #f5f8fd linear-gradient(rgba(8,20,51,.035) 1px, transparent 1px) 0 0 / 24px 24px; display: flex; flex-direction: column; justify-content: center; }
.ane-mini-fondo { background: rgba(8,20,51,.55); border-radius: 16px; padding: 18px 12px; display: flex; justify-content: center; }
.ane-mini-fondo .anu-popup { max-height: none; animation: none; }
.ane-vacio { text-align: center; color: #8a97ad; margin: 0; }
.ane-titulo-lista { margin: 6px 0 12px; color: #081433; }
.ane-lista { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 14px; }
.ane-lista > .card { margin: 0 !important; }
.ane-item .ap-acciones button { display: inline-flex !important; align-items: center; gap: 6px; }
.ane-item { padding: 0 !important; overflow: hidden; display: flex; flex-direction: column; }
.ane-item.apagado .ane-item-medio { filter: grayscale(.7); opacity: .7; }
.ane-item-medio { position: relative; aspect-ratio: 16 / 7; background: linear-gradient(135deg,#081433,#0e2257); display: grid; place-items: center; overflow: hidden; }
.ane-item-medio img, .ane-item-medio video { width: 100%; height: 100%; object-fit: cover; }
.ane-item-icono { font-size: 40px; }
.ane-item-formato { position: absolute; top: 10px; left: 10px; background: rgba(255,255,255,.92); color: #081433; font-size: 12px; font-weight: 700; padding: 4px 10px; border-radius: 999px; }
.ane-item-cuerpo { padding: 14px 16px 16px; display: flex; flex-direction: column; gap: 6px; }
.ane-item-cuerpo p { margin: 0; color: #3d4b66; font-size: 13.5px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.ane-metricas { display: flex; gap: 14px; flex-wrap: wrap; font-size: 13px; color: #081433; font-weight: 600; }
.ane-metricas span { display: inline-flex; align-items: center; gap: 5px; }
.ane-metricas svg { color: #1f5bff; }
@media (max-width: 1000px) { .ane-editor { grid-template-columns: 1fr; } .ane-previa { position: static; } }
@media (max-width: 700px) { .ane-formatos { grid-template-columns: 1fr; } .ane-lista { grid-template-columns: 1fr; } }
`;
