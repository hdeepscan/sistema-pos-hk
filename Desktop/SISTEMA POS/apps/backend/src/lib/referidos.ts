import { randomBytes } from "node:crypto";
import { prisma } from "./prisma.js";
import { leerAjuste, guardarAjuste, avisarDueno } from "./plataforma.js";
import { sumarDias } from "./suscripcion.js";
import { enviarCorreo } from "../utils/mailer.js";
import { URL_PLATAFORMA } from "./email-bienvenida.js";

// Programa de referidos: cada negocio tiene un enlace para invitar a otros. Cuando el invitado
// paga su primer plan, quien lo invitó gana días gratis (por defecto 30) y el invitado también
// recibe días extra (por defecto 15). Se activa y se ajusta desde el panel de CENTRALA.

export interface ConfigReferidos {
  activo: boolean;
  diasReferente: number;
  diasReferido: number;
}

const acotar = (n: unknown, def: number) => Math.min(365, Math.max(0, Math.floor(Number(n)) || def));

export async function configReferidos(): Promise<ConfigReferidos> {
  const [a, r, d] = await Promise.all([
    leerAjuste("referidos_activo"),
    leerAjuste("referidos_dias_referente"),
    leerAjuste("referidos_dias_referido"),
  ]);
  return {
    activo: a === null ? true : a === "1",
    diasReferente: r === null ? 30 : acotar(r, 30),
    diasReferido: d === null ? 15 : acotar(d, 15),
  };
}

export async function guardarConfigReferidos(c: Partial<ConfigReferidos>): Promise<ConfigReferidos> {
  const actual = await configReferidos();
  const nuevo = {
    activo: typeof c.activo === "boolean" ? c.activo : actual.activo,
    diasReferente: c.diasReferente === undefined ? actual.diasReferente : acotar(c.diasReferente, 30),
    diasReferido: c.diasReferido === undefined ? actual.diasReferido : acotar(c.diasReferido, 15),
  };
  await guardarAjuste("referidos_activo", nuevo.activo ? "1" : "0");
  await guardarAjuste("referidos_dias_referente", String(nuevo.diasReferente));
  await guardarAjuste("referidos_dias_referido", String(nuevo.diasReferido));
  return nuevo;
}

export const enlaceReferido = (codigo: string) => `${URL_PLATAFORMA}/#/registro?plan=GRATIS&ref=${codigo}`;

/** El código del negocio (se crea la primera vez): parte del nombre + 4 caracteres, p. ej. MISTIK7Q2K. */
export async function codigoDe(empresaId: string): Promise<string> {
  const existente = await prisma.codigoReferido.findUnique({ where: { empresaId } });
  if (existente) return existente.codigo;
  const empresa = await prisma.empresa.findUnique({ where: { id: empresaId }, select: { nombre: true } });
  const base =
    (empresa?.nombre ?? "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 8) || "CENTRALA";
  const letras = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (let i = 0; i < 6; i++) {
    const extra = Array.from(randomBytes(4), (b) => letras[b % letras.length]).join("");
    try {
      const c = await prisma.codigoReferido.create({ data: { empresaId, codigo: `${base}${extra}` } });
      return c.codigo;
    } catch {
      const otro = await prisma.codigoReferido.findUnique({ where: { empresaId } });
      if (otro) return otro.codigo; // se creó en paralelo
    }
  }
  throw new Error("No se pudo crear el código de referido");
}

const limpiarCodigo = (c: unknown) => String(c ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 20);

/** Nombre del negocio que invita (para mostrarlo en el registro). */
export async function quienInvita(codigo: unknown): Promise<{ negocio: string; diasReferido: number } | null> {
  const cfg = await configReferidos();
  const c = limpiarCodigo(codigo);
  if (!cfg.activo || !c) return null;
  const fila = await prisma.codigoReferido.findUnique({ where: { codigo: c } });
  if (!fila) return null;
  const empresa = await prisma.empresa.findUnique({ where: { id: fila.empresaId }, select: { nombre: true, activo: true } });
  if (!empresa?.activo) return null;
  return { negocio: empresa.nombre, diasReferido: cfg.diasReferido };
}

/** Al crear un negocio nuevo con un código: queda anotado quién lo invitó. Nunca lanza error. */
export async function registrarReferido(empresaNuevaId: string, codigo: unknown): Promise<void> {
  try {
    const cfg = await configReferidos();
    const c = limpiarCodigo(codigo);
    if (!cfg.activo || !c) return;
    const fila = await prisma.codigoReferido.findUnique({ where: { codigo: c } });
    if (!fila || fila.empresaId === empresaNuevaId) return;
    await prisma.referido.create({
      data: { referenteEmpresaId: fila.empresaId, referidoEmpresaId: empresaNuevaId, codigo: c },
    });
    const [referente, nuevo] = await Promise.all([
      prisma.empresa.findUnique({ where: { id: fila.empresaId }, select: { nombre: true } }),
      prisma.empresa.findUnique({ where: { id: empresaNuevaId }, select: { nombre: true } }),
    ]);
    void avisarDueno({
      tipo: "referido",
      titulo: `Nuevo referido: ${nuevo?.nombre ?? "negocio"}`,
      cuerpo: `Llegó invitado por ${referente?.nombre ?? "otro negocio"}. Ganan sus días cuando pague su primer plan.`,
      url: "#/centrala-admin/planes",
    });
  } catch (err) {
    console.error("[referidos] No se pudo registrar el referido:", err instanceof Error ? err.message : err);
  }
}

/**
 * Cuando un negocio paga un plan: si llegó invitado y es su primer pago, los dos ganan sus días.
 * Se llama después de extender su plan. Nunca lanza error y solo premia una vez.
 */
export async function recompensarReferido(empresaId: string | null | undefined, plan: string): Promise<void> {
  if (!empresaId || plan === "TRIAL_5D" || plan === "TRIAL") return;
  try {
    const cfg = await configReferidos();
    const ref = await prisma.referido.findUnique({ where: { referidoEmpresaId: empresaId } });
    if (!ref || ref.estado !== "REGISTRADO") return;
    // Marca primero: si llegan dos avisos de pago a la vez, solo uno premia.
    const marcado = await prisma.referido.updateMany({
      where: { id: ref.id, estado: "REGISTRADO" },
      data: { estado: "PAGO", recompensadoEn: new Date(), diasReferente: cfg.diasReferente, diasReferido: cfg.diasReferido },
    });
    if (marcado.count !== 1) return;

    const [referente, referido] = await Promise.all([
      prisma.empresa.findUnique({ where: { id: ref.referenteEmpresaId }, select: { id: true, nombre: true, fechaVencimiento: true } }),
      prisma.empresa.findUnique({ where: { id: empresaId }, select: { id: true, nombre: true, fechaVencimiento: true } }),
    ]);
    // Un negocio sin vencimiento (plan ilimitado) no necesita días.
    if (referente?.fechaVencimiento && cfg.diasReferente > 0) {
      await prisma.empresa.update({ where: { id: referente.id }, data: { fechaVencimiento: sumarDias(referente.fechaVencimiento, cfg.diasReferente) } });
    }
    if (referido?.fechaVencimiento && cfg.diasReferido > 0) {
      await prisma.empresa.update({ where: { id: referido.id }, data: { fechaVencimiento: sumarDias(referido.fechaVencimiento, cfg.diasReferido) } });
    }

    if (referente) {
      const admins = await prisma.usuario.findMany({ where: { empresaId: referente.id, rol: "ADMIN", activo: true }, select: { email: true, nombre: true } });
      for (const a of admins) {
        enviarCorreo(
          a.email,
          `🎁 Ganaste ${cfg.diasReferente} días gratis en CENTRALA`,
          `<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;background:#f8fafc;padding:24px;color:#0f172a">
<div style="max-width:520px;margin:auto;background:#fff;border-radius:12px;padding:28px;border:1px solid #e2e8f0">
<h2 style="margin:0 0 12px">¡Gracias por recomendarnos, ${(a.nombre ?? "").split(" ")[0]}! 🎉</h2>
<p style="line-height:1.6"><strong>${referido?.nombre ?? "Un negocio que invitaste"}</strong> ya pagó su plan de CENTRALA. Como lo invitaste tú, le sumamos <strong>${cfg.diasReferente} días gratis</strong> a tu plan.</p>
<p style="line-height:1.6">Sigue invitando: por cada negocio que llegue con tu enlace y pague, ganas otro mes.</p>
<p style="margin:24px 0"><a href="${URL_PLATAFORMA}/#/referidos" style="background:#2563eb;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:bold">Ver mis invitados</a></p>
</div></body></html>`
        ).catch(() => {});
      }
    }
    void avisarDueno({
      tipo: "referido",
      titulo: `Referido pagó: ${referido?.nombre ?? "negocio"}`,
      cuerpo: `${referente?.nombre ?? "El negocio que lo invitó"} ganó ${cfg.diasReferente} días y ${referido?.nombre ?? "el invitado"} ${cfg.diasReferido} días extra.`,
      url: "#/centrala-admin/planes",
    });
  } catch (err) {
    console.error("[referidos] No se pudo dar la recompensa:", err instanceof Error ? err.message : err);
  }
}

/** Lo que ve el negocio en "Invita y gana". */
export async function resumenDelNegocio(empresaId: string) {
  const cfg = await configReferidos();
  const codigo = await codigoDe(empresaId);
  const filas = await prisma.referido.findMany({ where: { referenteEmpresaId: empresaId }, orderBy: { creadoEn: "desc" } });
  const empresas = await prisma.empresa.findMany({
    where: { id: { in: filas.map((f) => f.referidoEmpresaId) } },
    select: { id: true, nombre: true },
  });
  const nombre = new Map(empresas.map((e) => [e.id, e.nombre]));
  return {
    ...cfg,
    codigo,
    enlace: enlaceReferido(codigo),
    invitados: filas.map((f) => ({
      negocio: nombre.get(f.referidoEmpresaId) ?? "Negocio",
      fecha: f.creadoEn,
      estado: f.estado,
      diasGanados: f.estado === "PAGO" ? f.diasReferente ?? 0 : 0,
    })),
    diasGanados: filas.reduce((s, f) => s + (f.estado === "PAGO" ? f.diasReferente ?? 0 : 0), 0),
  };
}

/** Para el panel de CENTRALA: todos los referidos con sus nombres. */
export async function resumenPanel() {
  const filas = await prisma.referido.findMany({ orderBy: { creadoEn: "desc" }, take: 200 });
  const ids = [...new Set(filas.flatMap((f) => [f.referenteEmpresaId, f.referidoEmpresaId]))];
  const empresas = await prisma.empresa.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true } });
  const nombre = new Map(empresas.map((e) => [e.id, e.nombre]));
  const porReferente = new Map<string, { negocio: string; invitados: number; pagaron: number }>();
  for (const f of filas) {
    const r = porReferente.get(f.referenteEmpresaId) ?? { negocio: nombre.get(f.referenteEmpresaId) ?? "Negocio", invitados: 0, pagaron: 0 };
    r.invitados++;
    if (f.estado === "PAGO") r.pagaron++;
    porReferente.set(f.referenteEmpresaId, r);
  }
  return {
    total: filas.length,
    pagaron: filas.filter((f) => f.estado === "PAGO").length,
    ranking: [...porReferente.values()].sort((a, b) => b.pagaron - a.pagaron || b.invitados - a.invitados).slice(0, 10),
    recientes: filas.slice(0, 20).map((f) => ({
      id: f.id,
      referente: nombre.get(f.referenteEmpresaId) ?? "—",
      referido: nombre.get(f.referidoEmpresaId) ?? "—",
      fecha: f.creadoEn,
      estado: f.estado,
    })),
  };
}
