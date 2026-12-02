import { prisma } from "./prisma.js";
import { diasRestantes, NOMBRE_PLAN } from "./suscripcion.js";
import { enviarCorreo } from "../utils/mailer.js";
import { URL_PLATAFORMA } from "./email-bienvenida.js";
import { leerAjuste, limpiarErroresViejos, registrarErrorPlataforma } from "./plataforma.js";
import { CORREO_DUENO } from "./super-admin.js";
import { enviarPush } from "./plataforma.js";

// Recordatorios de renovación: el correo (y aviso push) que le llega al administrador de cada
// negocio cuando su plan está por vencer o ya venció. Se envían solos a los 7 y 3 días antes, el
// día del vencimiento y 2 días después; cada uno una sola vez por vencimiento.

export const UMBRALES = [7, 3, 0, -2];

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Arma y envía el recordatorio a los administradores activos de un negocio. */
export async function enviarRecordatorio(empresaId: string): Promise<{ enviados: string[]; motivo?: string }> {
  const e = await prisma.empresa.findUnique({
    where: { id: empresaId },
    select: {
      nombre: true,
      planSuscripcion: true,
      fechaVencimiento: true,
      usuarios: { where: { rol: "ADMIN", activo: true }, select: { id: true, nombre: true, email: true } },
    },
  });
  if (!e) return { enviados: [], motivo: "Negocio no encontrado" };
  if (e.usuarios.length === 0) return { enviados: [], motivo: "No tiene administrador activo" };
  const dias = diasRestantes(e.fechaVencimiento);
  const fecha = e.fechaVencimiento?.toLocaleDateString("es-CO", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Bogota" });
  const frase =
    dias === null
      ? "Queremos recordarte que puedes renovar tu plan de CENTRALA en cualquier momento."
      : dias <= 0
        ? `Tu plan de CENTRALA venció el <strong>${fecha}</strong>. Tu cuenta quedó en modo solo consulta: puedes ver tu información, pero para seguir vendiendo debes renovar.`
        : `Tu plan de CENTRALA vence el <strong>${fecha}</strong> (${dias === 1 ? "mañana" : `en ${dias} días`}). Renueva a tiempo para no interrumpir tus ventas; los días que te quedan se suman al nuevo periodo.`;
  const asunto = dias !== null && dias <= 0 ? "Tu plan de CENTRALA venció" : "Tu plan de CENTRALA está por vencer";
  const enviados: string[] = [];
  for (const u of e.usuarios) {
    const html = `<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;background:#f8fafc;padding:24px;color:#0f172a">
<div style="max-width:520px;margin:auto;background:#fff;border-radius:12px;padding:28px;border:1px solid #e2e8f0">
<img src="${URL_PLATAFORMA}/email/centrala-logo.png" alt="CENTRALA" style="height:36px;margin-bottom:16px">
<h2 style="margin:0 0 12px">Hola ${esc(u.nombre)},</h2>
<p style="line-height:1.6">${frase}</p>
<p style="line-height:1.6">Negocio: <strong>${esc(e.nombre)}</strong><br>Plan actual: ${NOMBRE_PLAN[e.planSuscripcion] ?? e.planSuscripcion}</p>
<p style="text-align:center;margin:28px 0"><a href="${URL_PLATAFORMA}/#/suscripcion" style="background:#2563eb;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:bold">Renovar mi plan</a></p>
<p style="font-size:13px;color:#64748b">Si ya pagaste, ignora este mensaje. ¿Dudas? Escríbenos desde el chat de soporte dentro de CENTRALA.</p>
</div></body></html>`;
    await enviarCorreo(u.email, asunto, html);
    enviados.push(`${e.nombre} (${u.email})`);
  }
  await enviarPush(
    e.usuarios.map((u) => u.id),
    {
      titulo: asunto,
      cuerpo: dias !== null && dias > 0 ? `Tu plan vence en ${dias} día(s). Renueva para no interrumpir tus ventas.` : "Renueva para seguir vendiendo.",
      url: "#/suscripcion",
      etiqueta: "renovacion",
    }
  );
  return { enviados };
}

/** Revisa todos los negocios y envía los recordatorios que tocan hoy. */
export async function revisarRecordatorios(): Promise<number> {
  if ((await leerAjuste("recordatorios_auto")) === "off") return 0;
  const ahora = Date.now();
  const empresas = await prisma.empresa.findMany({
    where: {
      activo: true,
      bloqueada_por_admin: false,
      fechaVencimiento: { gte: new Date(ahora - 3 * 86400000), lte: new Date(ahora + 8 * 86400000) },
    },
    select: { id: true, fechaVencimiento: true },
  });
  const duenos = await prisma.usuario.findMany({ where: { email: CORREO_DUENO }, select: { empresaId: true } });
  const propias = new Set(duenos.map((d) => d.empresaId));
  let enviados = 0;
  for (const e of empresas) {
    if (propias.has(e.id) || !e.fechaVencimiento) continue;
    const dias = diasRestantes(e.fechaVencimiento)!;
    // El umbral más reciente que ya se alcanzó (p. ej. con 5 días, el de 7).
    const umbral = UMBRALES.find((u) => dias <= u && dias > u - (u === 7 ? 4 : u === 3 ? 3 : 2));
    if (umbral === undefined) continue;
    const clave = `${e.fechaVencimiento.toISOString().slice(0, 10)}:${umbral}`;
    try {
      // Se reserva primero: si dos servidores corren a la vez, solo uno lo envía.
      await prisma.recordatorioRenovacion.create({ data: { empresaId: e.id, clave } });
    } catch {
      continue; // ya enviado
    }
    try {
      await enviarRecordatorio(e.id);
      enviados++;
    } catch (err) {
      registrarErrorPlataforma({ origen: "TAREA", mensaje: `Recordatorio de renovación: ${err instanceof Error ? err.message : err}`, empresaId: e.id });
    }
  }
  return enviados;
}

let timer: ReturnType<typeof setInterval> | undefined;

/** Revisa cada hora (y una vez al arrancar, al minuto). */
export function iniciarRecordatorios() {
  if (timer) return;
  const correr = () => {
    revisarRecordatorios()
      .then((n) => n > 0 && console.log(`[recordatorios] ${n} recordatorio(s) de renovación enviados`))
      .catch((err) => console.error("[recordatorios] Error:", err instanceof Error ? err.message : err));
    void limpiarErroresViejos();
  };
  setTimeout(correr, 60_000).unref();
  timer = setInterval(correr, 60 * 60_000);
  timer.unref();
}
