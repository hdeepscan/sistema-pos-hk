import { prisma } from "./prisma.js";
import { registrarReferido } from "./referidos.js";
import { leerAjuste, guardarAjuste, avisarDueno } from "./plataforma.js";
import { validarCorreoNuevo } from "./correos.js";
import { hashPassword } from "./password.js";
import { enviarCorreo } from "../utils/mailer.js";
import { URL_PLATAFORMA } from "./email-bienvenida.js";

// Prueba gratis para negocios nuevos: se activa o desactiva desde el panel de CENTRALA (Planes).
// Crea la cuenta sin pago y con vencimiento en N días; al vencer, el negocio paga como cualquier otro.

const DIA_MS = 24 * 60 * 60 * 1000;

export async function configPruebaGratis(): Promise<{ activa: boolean; dias: number }> {
  const [a, d] = await Promise.all([leerAjuste("prueba_gratis_activa"), leerAjuste("prueba_gratis_dias")]);
  const dias = Math.min(30, Math.max(1, Number(d) || 7));
  return { activa: a === null ? true : a === "1", dias };
}

export async function guardarConfigPruebaGratis(activa: boolean, dias: number) {
  const d = Math.min(30, Math.max(1, Math.floor(dias) || 7));
  await guardarAjuste("prueba_gratis_activa", activa ? "1" : "0");
  await guardarAjuste("prueba_gratis_dias", String(d));
  return { activa, dias: d };
}

// Límite simple por IP para que nadie cree pruebas en serie.
const intentosPorIp = new Map<string, number[]>();
function demasiadosIntentos(ip: string) {
  const ahora = Date.now();
  const lista = (intentosPorIp.get(ip) ?? []).filter((t) => ahora - t < DIA_MS);
  if (lista.length >= 3) return true;
  lista.push(ahora);
  intentosPorIp.set(ip, lista);
  return false;
}

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export async function crearPruebaGratis(
  datos: { email?: unknown; nombre?: unknown; empresaNombre?: unknown; password?: unknown; celular?: unknown; ref?: unknown },
  ip: string
): Promise<{ ok: true; email: string; dias: number } | { ok: false; codigo: number; error: string }> {
  const cfg = await configPruebaGratis();
  if (!cfg.activa) return { ok: false, codigo: 403, error: "La prueba gratis no está disponible en este momento. Elige un plan para continuar." };

  const nombre = typeof datos.nombre === "string" ? datos.nombre.trim().slice(0, 120) : "";
  const empresaNombre = typeof datos.empresaNombre === "string" ? datos.empresaNombre.trim().slice(0, 120) : "";
  const password = typeof datos.password === "string" ? datos.password : "";
  const celular = String(datos.celular ?? "").replace(/\D/g, "").replace(/^57(?=\d{10}$)/, "");
  if (!nombre || !empresaNombre) return { ok: false, codigo: 400, error: "Escribe tu nombre y el de tu negocio" };
  if (password.length < 8) return { ok: false, codigo: 400, error: "La contraseña debe tener al menos 8 caracteres" };
  if (!/^3\d{9}$/.test(celular)) return { ok: false, codigo: 400, error: "Escribe un celular de 10 dígitos (ej. 300 123 4567)" };

  const correo = await validarCorreoNuevo(datos.email);
  if (!correo.ok) {
    return correo.codigo === 409
      ? { ok: false, codigo: 409, error: "Ese correo ya tiene una cuenta en CENTRALA. Inicia sesión o elige un plan para renovar." }
      : { ok: false, codigo: correo.codigo, error: correo.error };
  }
  // Solo negocios nuevos: el celular no puede estar en otra cuenta.
  if (await prisma.empresa.findFirst({ where: { celular: { endsWith: celular } }, select: { id: true } })) {
    return { ok: false, codigo: 409, error: "Ese celular ya tiene una cuenta en CENTRALA. La prueba gratis es solo para negocios nuevos." };
  }
  if (await prisma.empresa.findFirst({ where: { nombre: { equals: empresaNombre, mode: "insensitive" } }, select: { id: true } })) {
    return { ok: false, codigo: 409, error: "Ya hay un negocio registrado con ese nombre. Usa otro nombre." };
  }
  if (demasiadosIntentos(ip)) {
    return { ok: false, codigo: 429, error: "Se crearon varias pruebas desde esta conexión hoy. Intenta mañana o escríbenos." };
  }

  const ahora = new Date();
  const hasta = new Date(ahora.getTime() + cfg.dias * DIA_MS);
  const passwordHash = await hashPassword(password);
  const empresa = await prisma.$transaction(async (tx) => {
    const e = await tx.empresa.create({
      data: {
        nombre: empresaNombre,
        plan: "TRIAL_5D",
        planSuscripcion: "TRIAL_5D",
        tipo_licencia: "TRIAL",
        estado: "prueba",
        fechaVencimiento: hasta,
        celular,
        pruebaGratisInicio: ahora,
        activo: true,
      },
    });
    await tx.usuario.create({
      data: { empresaId: e.id, nombre, email: correo.email, passwordHash, rol: "ADMIN", activo: true, permisos: [] },
    });
    await tx.sucursal.create({ data: { empresaId: e.id, nombre: "Sucursal Principal", tipo: "FISICA", activo: true } });
    return e;
  });

  await registrarReferido(empresa.id, datos.ref);

  const fechaFin = hasta.toLocaleDateString("es-CO", { day: "numeric", month: "long", timeZone: "America/Bogota" });
  enviarCorreo(
    correo.email,
    `Tu prueba gratis de CENTRALA ya está activa`,
    `<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;background:#f8fafc;padding:24px;color:#0f172a">
<div style="max-width:520px;margin:auto;background:#fff;border-radius:12px;padding:28px;border:1px solid #e2e8f0">
<h2 style="margin:0 0 12px">¡Hola, ${esc(nombre.split(" ")[0])}! 🎉</h2>
<p style="line-height:1.6">Tu negocio <strong>${esc(empresaNombre)}</strong> ya está en CENTRALA. Tienes <strong>${cfg.dias} días gratis</strong> para probar todo, hasta el <strong>${fechaFin}</strong>. No te cobramos nada.</p>
<p style="line-height:1.6">Tu usuario es <strong>${esc(correo.email)}</strong> con la contraseña que creaste.</p>
<p style="margin:24px 0"><a href="${URL_PLATAFORMA}/#/login" style="background:#2563eb;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:bold">Entrar a CENTRALA</a></p>
<p style="line-height:1.6;color:#475569;font-size:14px">Para empezar: crea tus productos, abre la caja y haz tu primera venta. Si te gusta, elige tu plan antes de que termine la prueba y no pierdes nada de lo que cargaste.</p>
</div></body></html>`
  ).catch((err) => console.error("[prueba-gratis] No se pudo enviar el correo:", err?.message ?? err));

  avisarDueno({
    tipo: "prueba_gratis",
    titulo: `Nueva prueba gratis: ${empresaNombre}`,
    cuerpo: `${nombre} · ${correo.email} · celular ${celular}\nPrueba de ${cfg.dias} días, hasta el ${fechaFin}.`,
    url: `#/centrala-admin`,
    correo: true,
  });

  console.log(`[prueba-gratis] Nueva prueba: ${empresa.id} (${cfg.dias} días)`);
  return { ok: true, email: correo.email, dias: cfg.dias };
}

/** Números para el panel: cuántas pruebas empezaron, cuántas siguen y cuántas ya pagaron. */
export async function resumenPruebasGratis() {
  const ahora = new Date();
  const hace30 = new Date(ahora.getTime() - 30 * DIA_MS);
  const empresas = await prisma.empresa.findMany({
    where: { pruebaGratisInicio: { not: null } },
    select: { id: true, nombre: true, celular: true, pruebaGratisInicio: true, fechaVencimiento: true, planSuscripcion: true },
    orderBy: { pruebaGratisInicio: "desc" },
  });
  const pagaron = new Set(
    (
      await prisma.pago.findMany({
        where: { empresaId: { in: empresas.map((e) => e.id) }, estado: "COMPLETADO" },
        select: { empresaId: true },
      })
    ).map((p) => p.empresaId)
  );
  const lista = empresas.map((e) => {
    const pago = pagaron.has(e.id) || e.planSuscripcion !== "TRIAL_5D";
    const vencida = !!e.fechaVencimiento && e.fechaVencimiento < ahora;
    return {
      id: e.id,
      nombre: e.nombre,
      celular: e.celular,
      inicio: e.pruebaGratisInicio,
      vence: e.fechaVencimiento,
      estado: pago ? "pago" : vencida ? "vencida" : "en_prueba",
    };
  });
  const terminadas = lista.filter((x) => x.estado !== "en_prueba").length;
  const pagadas = lista.filter((x) => x.estado === "pago").length;
  return {
    total: lista.length,
    ultimos30: lista.filter((x) => x.inicio && x.inicio >= hace30).length,
    enPrueba: lista.filter((x) => x.estado === "en_prueba").length,
    pagaron: pagadas,
    conversion: terminadas > 0 ? Math.round((pagadas / terminadas) * 100) : null,
    recientes: lista.slice(0, 15),
  };
}
