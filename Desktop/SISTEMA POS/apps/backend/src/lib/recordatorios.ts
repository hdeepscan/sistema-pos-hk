import { prisma } from "./prisma.js";
import { diasRestantes } from "./suscripcion.js";
import { enviarCorreo } from "../utils/mailer.js";
import { leerAjuste, limpiarErroresViejos, registrarErrorPlataforma } from "./plataforma.js";
import { CORREO_DUENO } from "./super-admin.js";
import { enviarPush } from "./plataforma.js";

import { armarCorreoCobro, calcularEstadoCobro, leerDiasGracia, linkPago, planARenovar, precioDePlan } from "./cobranza.js";

// Cobranza automática: el correo (y aviso push) que le llega al administrador de cada negocio,
// con el link directo de Wompi. Se envían solos 3 días antes, el día del vencimiento, y 2 y 5 días
// después; cada uno una sola vez por vencimiento.

export const UMBRALES = [3, 0, -2, -5];

/** Arma y envía el correo de cobro a los administradores activos de un negocio. */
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
  const estado = calcularEstadoCobro(e.fechaVencimiento, e.planSuscripcion, await leerDiasGracia());
  const monto = await precioDePlan(planARenovar(e.planSuscripcion));
  const link = linkPago(empresaId);
  const enviados: string[] = [];
  let asuntoPush = "";
  for (const u of e.usuarios) {
    const { asunto, html } = armarCorreoCobro({ nombre: u.nombre, negocio: e.nombre, plan: e.planSuscripcion, fechaVencimiento: e.fechaVencimiento, estado, monto, link });
    asuntoPush = asunto;
    await enviarCorreo(u.email, asunto, html);
    enviados.push(`${e.nombre} (${u.email})`);
  }
  await enviarPush(
    e.usuarios.map((u) => u.id),
    {
      titulo: asuntoPush.replace(`${e.nombre}: `, ""),
      cuerpo: estado.fase === "solo_lectura" ? "Renueva para volver a vender." : "Toca para renovar en 1 minuto.",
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
      fechaVencimiento: { gte: new Date(ahora - 8 * 86400000), lte: new Date(ahora + 4 * 86400000) },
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
    // (3 días antes: 3..1 · el día: 0..-1 · +2: -2..-4 · +5: -5..-7)
    const umbral = UMBRALES.find((u, i) => dias <= u && dias > (UMBRALES[i + 1] ?? u - 3));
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
