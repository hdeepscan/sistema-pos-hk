import webpush from "web-push";
import { prisma } from "./prisma.js";
import { CORREO_DUENO } from "./super-admin.js";
import { enviarCorreo } from "../utils/mailer.js";
import { URL_PLATAFORMA } from "./email-bienvenida.js";
import { emitAlDueno } from "./ws.js";

// Utilidades del panel de CENTRALA: ajustes guardados, notificaciones push, avisos al dueño
// (correo + push + aviso en pantalla) y registro de errores para el centro de alertas.

// ---------- Ajustes ----------

export async function leerAjuste(clave: string): Promise<string | null> {
  return (await prisma.configPlataforma.findUnique({ where: { clave } }))?.valor ?? null;
}

export async function guardarAjuste(clave: string, valor: string) {
  await prisma.configPlataforma.upsert({ where: { clave }, create: { clave, valor }, update: { valor } });
}

// ---------- Notificaciones push (Web Push) ----------
// Las llaves VAPID se crean solas la primera vez y se guardan en la base: no hay que configurar nada.

let vapid: { publica: string; privada: string } | null = null;

async function llavesVapid() {
  if (vapid) return vapid;
  const [pub, priv] = await Promise.all([leerAjuste("vapid_publica"), leerAjuste("vapid_privada")]);
  if (pub && priv) {
    vapid = { publica: pub, privada: priv };
  } else {
    const nuevas = webpush.generateVAPIDKeys();
    await guardarAjuste("vapid_publica", nuevas.publicKey);
    await guardarAjuste("vapid_privada", nuevas.privateKey);
    // Si dos procesos las crearon a la vez, gana la que quedó guardada.
    const [p2, k2] = await Promise.all([leerAjuste("vapid_publica"), leerAjuste("vapid_privada")]);
    vapid = { publica: p2!, privada: k2! };
  }
  const contacto = URL_PLATAFORMA.startsWith("https://") ? URL_PLATAFORMA : "https://centrala.up.railway.app";
  webpush.setVapidDetails(contacto, vapid.publica, vapid.privada);
  return vapid;
}

export async function clavePublicaPush() {
  return (await llavesVapid()).publica;
}

export interface AvisoPush {
  titulo: string;
  cuerpo: string;
  url?: string; // ruta dentro de CENTRALA, p. ej. "#/centrala-admin/soporte"
  etiqueta?: string; // agrupa avisos (uno por conversación)
}

/** Envía una notificación push a todos los dispositivos de esos usuarios. Nunca lanza error. */
export async function enviarPush(usuarioIds: string[], aviso: AvisoPush) {
  if (usuarioIds.length === 0) return;
  try {
    await llavesVapid();
    const subs = await prisma.suscripcionPush.findMany({ where: { usuarioId: { in: usuarioIds } } });
    const cuerpo = JSON.stringify(aviso);
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, cuerpo, { TTL: 24 * 3600 });
        } catch (err: any) {
          // 404/410 = el navegador ya no acepta esta suscripción: se borra.
          if (err?.statusCode === 404 || err?.statusCode === 410) {
            await prisma.suscripcionPush.delete({ where: { id: s.id } }).catch(() => {});
          } else {
            console.error("[push] No se pudo enviar:", err?.statusCode ?? "", err?.body ?? err?.message ?? err);
          }
        }
      })
    );
  } catch (err) {
    console.error("[push] Error enviando avisos:", err instanceof Error ? err.message : err);
  }
}

// ---------- Avisos al dueño de la plataforma ----------

async function idDueno(): Promise<string | null> {
  return (await prisma.usuario.findUnique({ where: { email: CORREO_DUENO }, select: { id: true } }))?.id ?? null;
}

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * Avisa al dueño por notificación push, en pantalla (si tiene CENTRALA abierto) y, si se pide,
 * por correo. Nunca lanza error.
 */
export async function avisarDueno(aviso: AvisoPush & { tipo: string; correo?: boolean }) {
  try {
    emitAlDueno("plataforma:aviso", { tipo: aviso.tipo, titulo: aviso.titulo, cuerpo: aviso.cuerpo, url: aviso.url ?? null });
    const id = await idDueno();
    if (id) await enviarPush([id], aviso);
    if (aviso.correo) {
      // Correo de avisos configurable en el panel (Alertas → Ajustes); si no hay, el del dueño.
      const destino = (await leerAjuste("correo_avisos")) || CORREO_DUENO;
      const enlace = `${URL_PLATAFORMA}/${aviso.url ?? "#/centrala-admin"}`;
      await enviarCorreo(
        destino,
        aviso.titulo,
        `<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;background:#f8fafc;padding:24px;color:#0f172a">
<div style="max-width:520px;margin:auto;background:#fff;border-radius:12px;padding:24px;border:1px solid #e2e8f0">
<h2 style="margin:0 0 12px">${esc(aviso.titulo)}</h2>
<p style="line-height:1.6;white-space:pre-wrap">${esc(aviso.cuerpo)}</p>
<p style="margin:24px 0 0"><a href="${enlace}" style="background:#2563eb;color:#fff;padding:10px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Abrir en CENTRALA</a></p>
</div></body></html>`
      );
    }
  } catch (err) {
    console.error("[plataforma] No se pudo avisar al dueño:", err instanceof Error ? err.message : err);
  }
}

// ---------- Errores para el centro de alertas ----------

let ultimoAvisoError = 0;
const ESPERA_AVISO_ERROR_MS = 30 * 60_000;

/** Guarda un error del servidor y, como máximo cada 30 minutos, le avisa al dueño. Nunca lanza error. */
export function registrarErrorPlataforma(e: { origen: string; mensaje: string; detalle?: string; ruta?: string; empresaId?: string | null }) {
  void prisma.errorPlataforma
    .create({
      data: {
        origen: e.origen,
        mensaje: e.mensaje.slice(0, 500),
        detalle: e.detalle?.slice(0, 4000) ?? null,
        ruta: e.ruta?.slice(0, 300) ?? null,
        empresaId: e.empresaId ?? null,
      },
    })
    .catch(() => {});
  if (Date.now() - ultimoAvisoError > ESPERA_AVISO_ERROR_MS) {
    ultimoAvisoError = Date.now();
    void avisarDueno({
      tipo: "ERROR",
      titulo: "⚠️ Error en CENTRALA",
      cuerpo: `${e.mensaje.slice(0, 140)}${e.ruta ? ` (${e.ruta})` : ""}`,
      url: "#/centrala-admin/alertas",
      etiqueta: "errores",
    });
  }
}

/** Borra errores de más de 30 días (se llama de vez en cuando). */
export async function limpiarErroresViejos() {
  await prisma.errorPlataforma.deleteMany({ where: { creadoEn: { lt: new Date(Date.now() - 30 * 86400000) } } }).catch(() => {});
}
