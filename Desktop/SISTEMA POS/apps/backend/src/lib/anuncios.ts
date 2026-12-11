// Utilidades de los anuncios multimedia (banners, ventanas emergentes, videos).

export const MIME_PERMITIDOS: Record<string, { tipo: "IMAGEN" | "VIDEO"; maxMB: number }> = {
  "image/png": { tipo: "IMAGEN", maxMB: 8 },
  "image/jpeg": { tipo: "IMAGEN", maxMB: 8 },
  "image/webp": { tipo: "IMAGEN", maxMB: 8 },
  "image/gif": { tipo: "IMAGEN", maxMB: 12 },
  "video/mp4": { tipo: "VIDEO", maxMB: 40 },
  "video/webm": { tipo: "VIDEO", maxMB: 40 },
};

/** Solo enlaces http(s) (nada de javascript: ni data:). Devuelve null si no sirve. */
/**
 * Pantalla de CENTRALA para el botón de un anuncio: "/referidos", "#/referidos" o el enlace completo
 * de la app (https://centrala.up.railway.app/#/referidos) quedan como "/referidos".
 */
export function enlaceInterno(valor: unknown): string | null {
  let t = String(valor ?? "").trim();
  const m = t.match(/^https?:\/\/centrala\.up\.railway\.app\/?#(\/.*)$/i);
  if (m) t = m[1];
  if (t.startsWith("#/")) t = t.slice(1);
  return /^\/[a-z0-9][a-z0-9\-/]{0,60}(\?[\w=&-]{0,100})?$/i.test(t) ? t : null;
}

export function enlaceSeguro(valor: unknown): string | null {
  const texto = String(valor ?? "").trim();
  if (!texto) return null;
  const conEsquema = /^https?:\/\//i.test(texto) ? texto : /^[\w-]+(\.[\w-]+)+([/?#].*)?$/.test(texto) ? `https://${texto}` : "";
  try {
    const u = new URL(conEsquema);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.toString().slice(0, 1000);
  } catch {
    return null;
  }
}

/** Reconoce enlaces de YouTube y Vimeo. */
export function videoExterno(valor: unknown): { tipo: "YOUTUBE" | "VIMEO"; enlace: string } | null {
  const url = enlaceSeguro(valor);
  if (!url) return null;
  const yt = url.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/i);
  if (yt) return { tipo: "YOUTUBE", enlace: `https://www.youtube.com/watch?v=${yt[1]}` };
  const vi = url.match(/vimeo\.com\/(?:video\/)?(\d{6,12})/i);
  if (vi) return { tipo: "VIMEO", enlace: `https://vimeo.com/${vi[1]}` };
  return null;
}
