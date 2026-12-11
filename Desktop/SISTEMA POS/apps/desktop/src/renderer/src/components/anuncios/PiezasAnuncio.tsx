import { Fragment } from "react";
import { ExternalLink, X } from "lucide-react";
import { useSesionStore } from "../../lib/store";

// Piezas para dibujar los anuncios de CENTRALA (avisos, banners y ventanas emergentes).
// Las usan los clientes y también la vista previa del panel del dueño.

// Enlace a una pantalla de CENTRALA (ej. "/referidos"): se abre dentro de la app, en la misma pestaña.
export const esEnlaceInterno = (url: string | null | undefined) => !!url && url.startsWith("/");
function propsEnlace(url: string) {
  return esEnlaceInterno(url) ? { href: `#${url}` } : { href: url, target: "_blank", rel: "noopener noreferrer" };
}

export interface AnuncioVista {
  id: string;
  titulo: string;
  mensaje: string;
  tipo: string;
  formato: "AVISO" | "BANNER" | "POPUP";
  mediaTipo: "IMAGEN" | "VIDEO" | "YOUTUBE" | "VIMEO" | null;
  mediaUrl: string | null;
  mediaEnlace: string | null;
  botonTexto: string | null;
  botonUrl: string | null;
  frecuencia: "UNA_VEZ" | "DIARIA" | "SIEMPRE";
}

export const ICONO_TIPO: Record<string, string> = { INFO: "ℹ️", NOVEDAD: "✨", MANTENIMIENTO: "🛠️", PROMO: "🎁", SORTEO: "🎉" };

/** Dirección completa de un archivo subido (en la app de escritorio el servidor está en otro dominio). */
export function urlMedia(ruta: string | null) {
  if (!ruta) return "";
  if (/^(https?:|blob:|data:)/.test(ruta)) return ruta;
  // En la web la app y el servidor están en el mismo dominio: basta la ruta.
  const esWeb = typeof window !== "undefined" && window.location.protocol.startsWith("http") && !(window as any).pos;
  if (esWeb) return ruta;
  const base = useSesionStore.getState().apiBaseUrl || "";
  return `${base.replace(/\/$/, "")}${ruta}`;
}

function idYoutube(enlace: string) {
  return enlace.match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([\w-]{11})/)?.[1] ?? null;
}
function idVimeo(enlace: string) {
  return enlace.match(/vimeo\.com\/(?:video\/)?(\d+)/)?.[1] ?? null;
}

/** Texto con los enlaces (https://… o www.…) convertidos en vínculos que abren en otra pestaña. */
export function TextoConEnlaces({ texto, onClic }: { texto: string; onClic?: () => void }) {
  const partes = texto.split(/((?:https?:\/\/|www\.)[^\s<]+[^\s<.,;:!?)"'])/gi);
  return (
    <>
      {partes.map((p, i) =>
        /^(https?:\/\/|www\.)/i.test(p) ? (
          <a key={i} href={p.startsWith("www.") ? `https://${p}` : p} target="_blank" rel="noopener noreferrer" onClick={onClic} className="anu-enlace">
            {p.replace(/^https?:\/\//, "").replace(/\/$/, "")}
          </a>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        )
      )}
    </>
  );
}

/** Imagen, GIF, video subido o video de YouTube/Vimeo. */
export function MedioAnuncio({ a, enBanner = false, autoplay = false }: { a: AnuncioVista; enBanner?: boolean; autoplay?: boolean }) {
  if (!a.mediaTipo) return null;
  if (a.mediaTipo === "IMAGEN") return <img className="anu-medio" src={urlMedia(a.mediaUrl)} alt={a.titulo || "Anuncio"} loading="lazy" />;
  if (a.mediaTipo === "VIDEO")
    return (
      <video
        className="anu-medio"
        src={urlMedia(a.mediaUrl)}
        controls={!enBanner}
        autoPlay={enBanner || autoplay}
        muted={enBanner || autoplay}
        loop={enBanner}
        playsInline
        preload="metadata"
      />
    );
  const yt = a.mediaTipo === "YOUTUBE" && a.mediaEnlace ? idYoutube(a.mediaEnlace) : null;
  const vi = a.mediaTipo === "VIMEO" && a.mediaEnlace ? idVimeo(a.mediaEnlace) : null;
  const src = yt
    ? `https://www.youtube-nocookie.com/embed/${yt}?rel=0&modestbranding=1${autoplay ? "&autoplay=1&mute=1" : ""}`
    : vi
    ? `https://player.vimeo.com/video/${vi}${autoplay ? "?autoplay=1&muted=1" : ""}`
    : null;
  if (!src) return null;
  return (
    <div className="anu-video-externo">
      <iframe src={src} title={a.titulo || "Video"} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
    </div>
  );
}

export function BotonAnuncio({ a, onClic }: { a: AnuncioVista; onClic?: () => void }) {
  if (!a.botonUrl) return null;
  return (
    <a className="anu-boton" {...propsEnlace(a.botonUrl)} onClick={onClic}>
      {a.botonTexto || "Ver más"} {!esEnlaceInterno(a.botonUrl) && <ExternalLink size={15} />}
    </a>
  );
}

/** Franja de aviso (con miniatura y botón si los tiene). */
export function AvisoAnuncio({ a, onCerrar, onClic }: { a: AnuncioVista; onCerrar?: () => void; onClic?: () => void }) {
  return (
    <div className={`anuncio anuncio-${a.tipo.toLowerCase()}`}>
      {a.mediaTipo === "IMAGEN" ? <img className="anu-miniatura" src={urlMedia(a.mediaUrl)} alt="" /> : <span className="anuncio-icono">{ICONO_TIPO[a.tipo] ?? "ℹ️"}</span>}
      <div className="anuncio-texto">
        <strong>{a.titulo}</strong>
        <span>
          <TextoConEnlaces texto={a.mensaje} onClic={onClic} />
        </span>
        {a.botonUrl && (
          <div>
            <BotonAnuncio a={a} onClic={onClic} />
          </div>
        )}
      </div>
      {onCerrar && (
        <button type="button" className="anuncio-cerrar" onClick={onCerrar} aria-label="Cerrar aviso">
          <X size={16} />
        </button>
      )}
    </div>
  );
}

/** Banner grande: imagen/GIF/video a lo ancho; si tiene enlace, toda la pieza es cliqueable. */
export function BannerAnuncio({ a, onCerrar, onClic }: { a: AnuncioVista; onCerrar?: () => void; onClic?: () => void }) {
  const cuerpo = (
    <>
      <MedioAnuncio a={a} enBanner />
      {(a.titulo || a.mensaje || a.botonUrl) && (
        <div className="anu-banner-texto">
          {a.titulo && <strong>{a.titulo}</strong>}
          {a.mensaje && <span>{a.mensaje}</span>}
          {a.botonUrl && (
            <span className="anu-boton">
              {a.botonTexto || "Ver más"} <ExternalLink size={15} />
            </span>
          )}
        </div>
      )}
    </>
  );
  const esVideoExterno = a.mediaTipo === "YOUTUBE" || a.mediaTipo === "VIMEO";
  return (
    <div className={`anu-banner ${a.titulo || a.mensaje ? "con-texto" : ""} ${esVideoExterno ? "externo" : ""}`}>
      {a.botonUrl && !esVideoExterno ? (
        <a {...propsEnlace(a.botonUrl)} onClick={onClic} className="anu-banner-enlace">
          {cuerpo}
        </a>
      ) : (
        <div className="anu-banner-enlace">{cuerpo}</div>
      )}
      {onCerrar && (
        <button type="button" className="anu-cerrar-flotante" onClick={onCerrar} aria-label="Cerrar banner">
          <X size={16} />
        </button>
      )}
    </div>
  );
}

/** Contenido de la ventana emergente (el fondo oscuro lo pone quien la muestra). */
export function PopupAnuncio({ a, onCerrar, onClic }: { a: AnuncioVista; onCerrar: () => void; onClic?: () => void }) {
  return (
    <div className="anu-popup" role="dialog" aria-modal="true" aria-label={a.titulo || "Anuncio"} onClick={(e) => e.stopPropagation()}>
      <button type="button" className="anu-cerrar-flotante" onClick={onCerrar} aria-label="Cerrar">
        <X size={18} />
      </button>
      {a.mediaTipo && (
        <div className="anu-popup-medio">
          <MedioAnuncio a={a} autoplay={a.mediaTipo === "VIDEO"} />
        </div>
      )}
      <div className="anu-popup-cuerpo">
        {a.tipo && a.tipo !== "INFO" && (
          <span className={`anu-chip anu-chip-${a.tipo.toLowerCase()}`}>
            {ICONO_TIPO[a.tipo]} {{ NOVEDAD: "Novedad", MANTENIMIENTO: "Mantenimiento", PROMO: "Promoción", SORTEO: "Sorteo" }[a.tipo] ?? ""}
          </span>
        )}
        {a.titulo && <h2>{a.titulo}</h2>}
        {a.mensaje && (
          <p>
            <TextoConEnlaces texto={a.mensaje} onClic={onClic} />
          </p>
        )}
        <div className="anu-popup-acciones">
          <BotonAnuncio
            a={a}
            onClic={() => {
              onClic?.();
              if (esEnlaceInterno(a.botonUrl)) onCerrar?.();
            }}
          />
          <button type="button" className="anu-popup-cerrar" onClick={onCerrar}>
            {a.botonUrl ? "Ahora no" : "Entendido"}
          </button>
        </div>
      </div>
    </div>
  );
}
