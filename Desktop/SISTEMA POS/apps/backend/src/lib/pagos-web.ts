import { randomBytes, randomInt } from "node:crypto";
import { recompensarReferido } from "./referidos.js";
import { prisma } from "./prisma.js";
import { hashPassword } from "./password.js";
import { validarCorreoNuevo } from "./correos.js";
import { calcularNuevoVencimiento, NOMBRE_PLAN } from "./suscripcion.js";
import { enviarCorreo } from "../utils/mailer.js";
import { URL_PLATAFORMA } from "./email-bienvenida.js";
import { avisarDueno } from "./plataforma.js";
import { facturarCobroEnSegundoPlano } from "./facturacion-centrala.js";

// Pagos hechos fuera de CENTRALA (botones o links de pago de Wompi en www.centrala.com.co).
// Wompi avisa a CENTRALA de TODAS las transacciones aprobadas de la cuenta. Si la referencia no es
// una de las que crea CENTRALA, se reconoce el plan por el valor pagado y:
// - si el correo ya es de un cliente, se le renueva el plan;
// - si es nuevo, se crea el negocio con su usuario administrador y una contraseña temporal,
//   y se le envía un correo con sus datos de acceso (y un enlace para poner su propia contraseña).

const PREFIJOS_PROPIOS = ["POS-", "USU-", "FE-", "MANUAL-", "WEB-"];
const PLANES_WEB = ["TRIAL_5D", "MENSUAL", "TRIMESTRAL", "SEMESTRAL", "ANUAL"] as const;

export function esPagoExterno(referencia: string) {
  return !!referencia && !PREFIJOS_PROPIOS.some((p) => referencia.toUpperCase().startsWith(p));
}

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const pesos = (n: number) => "$" + Math.round(n).toLocaleString("es-CO");

/** Contraseña temporal fácil de copiar (sin letras que se confunden). */
function contrasenaTemporal() {
  const letras = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  let s = "";
  for (let i = 0; i < 8; i++) s += letras[randomInt(letras.length)];
  return `Centrala-${s}`;
}

async function nombreLibre(base: string) {
  const limpio = base.replace(/\s+/g, " ").trim().slice(0, 60) || "Mi negocio";
  for (let i = 0; i < 50; i++) {
    const nombre = i === 0 ? limpio : `${limpio} ${i + 1}`;
    if (!(await prisma.empresa.findFirst({ where: { nombre }, select: { id: true } }))) return nombre;
  }
  return `${limpio} ${Date.now().toString(36)}`;
}

export function correoBienvenida(d: { nombre: string; negocio: string; email: string; clave: string; plan: string; hasta: Date; enlaceClave: string }) {
  const hasta = d.hasta.toLocaleDateString("es-CO", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Bogota" });
  return `<!DOCTYPE html><html><body style="margin:0;background:#F2F6FD;font-family:'Plus Jakarta Sans',Arial,sans-serif;color:#0F172A">
<div style="max-width:540px;margin:0 auto;padding:28px 16px">
  <div style="text-align:center;margin-bottom:18px"><img src="${URL_PLATAFORMA}/email/centrala-logo.png" alt="CENTRALA" style="height:38px"></div>
  <div style="background:#fff;border-radius:20px;overflow:hidden;box-shadow:0 12px 30px -14px rgba(8,20,51,.22)">
    <div style="height:6px;background:linear-gradient(120deg,#1F5BFF 0%,#2F8CFF 45%,#2FE3FF 100%);background-color:#1F5BFF"></div>
    <div style="padding:30px 28px">
      <h1 style="margin:0 0 10px;font-size:24px;color:#081433">¡Bienvenido a CENTRALA, ${esc(d.nombre)}! 🎉</h1>
      <p style="margin:0 0 20px;font-size:15.5px;line-height:1.6;color:#3D4B66">Recibimos tu pago y ya creamos tu cuenta. Tu plan <strong>${esc(d.plan)}</strong> está activo hasta el <strong>${hasta}</strong>.</p>
      <table role="presentation" style="width:100%;border-collapse:collapse;background:#F5F8FD;border-radius:14px;margin-bottom:22px">
        <tr><td style="padding:14px 16px 6px;color:#5B6B85;font-size:14px">Tu usuario</td><td style="padding:14px 16px 6px;text-align:right;font-weight:700;font-size:14px">${esc(d.email)}</td></tr>
        <tr><td style="padding:6px 16px 14px;color:#5B6B85;font-size:14px">Contraseña temporal</td><td style="padding:6px 16px 14px;text-align:right;font-weight:800;font-size:16px;font-family:Consolas,monospace;color:#081433">${esc(d.clave)}</td></tr>
      </table>
      <div style="text-align:center"><a href="${URL_PLATAFORMA}/#/login" style="display:inline-block;background:linear-gradient(120deg,#1F5BFF 0%,#2F8CFF 45%,#2FE3FF 100%);background-color:#1F5BFF;color:#fff;text-decoration:none;font-weight:800;font-size:16px;padding:15px 34px;border-radius:999px">Entrar a CENTRALA</a></div>
      <p style="margin:22px 0 0;font-size:14px;line-height:1.6;color:#3D4B66;text-align:center">Por seguridad, <a href="${d.enlaceClave}" style="color:#1F5BFF;font-weight:700">crea tu propia contraseña aquí</a> (el enlace sirve 7 días).</p>
      <p style="margin:10px 0 0;font-size:13px;color:#8A97AD;text-align:center">Tu negocio quedó como “${esc(d.negocio)}”; puedes cambiar el nombre en Configuración.</p>
    </div>
  </div>
  <p style="text-align:center;font-size:12.5px;color:#8A97AD;margin:18px 0 0">¿Dudas? Escríbenos desde el chat de soporte dentro de CENTRALA.</p>
</div></body></html>`;
}

export type ResultadoPagoWeb = { accion: "creado" | "renovado" | "ignorado" | "repetido"; detalle: string; empresaId?: string };

export async function procesarPagoExterno(t: any): Promise<ResultadoPagoWeb> {
  const centavos = Number(t?.amount_in_cents);
  const email = String(t?.customer_email ?? "").trim().toLowerCase();
  const datos = t?.customer_data ?? {};
  const nombrePersona = String(datos.full_name ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  const celular = String(datos.phone_number ?? "").replace(/\D/g, "").replace(/^57(?=\d{10}$)/, "");
  if (t?.currency && t.currency !== "COP") return { accion: "ignorado", detalle: "Moneda distinta a COP" };

  // ¿A qué plan corresponde el valor pagado?
  const planes = await prisma.precioPlan.findMany({ where: { activo: true, tipoPlan: { in: [...PLANES_WEB] as any } } });
  const plan = planes.find((p) => Math.round(Number(p.precioFinal) * 100) === centavos);
  const monto = centavos / 100;

  if (!plan || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    await avisarDueno({
      tipo: "PAGO_WEB",
      titulo: "Pago de Wompi que no pude asignar",
      cuerpo: `Llegó un pago aprobado de ${pesos(monto)}${email ? ` de ${email}` : ""} (referencia ${t?.reference}) que no corresponde al precio de ningún plan${!email ? " y no trae correo" : ""}. Revísalo y actívalo a mano desde Clientes.`,
      url: "#/centrala-admin/clientes",
      correo: true,
    });
    return { accion: "ignorado", detalle: "Valor que no coincide con ningún plan" };
  }

  // Una sola vez por transacción (Wompi reintenta los avisos).
  const referenciaPago = `WEB-${String(t.id ?? t.reference).slice(0, 80)}`;
  let pagoId: string;
  try {
    const pago = await prisma.pago.create({
      data: { referenciaPago, estado: "COMPLETADO", monto, tipoPlan: plan.tipoPlan, transaccionId: t.id ?? null, fechaPago: new Date(), usuariosAdicionales: 0 },
    });
    pagoId = pago.id;
  } catch {
    return { accion: "repetido", detalle: "Pago ya procesado" };
  }

  try {
    const existente = await prisma.usuario.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { empresaId: true, empresa: { select: { nombre: true, fechaVencimiento: true } } },
    });

    if (existente) {
      const hasta = calcularNuevoVencimiento(plan.tipoPlan, existente.empresa.fechaVencimiento);
      await prisma.empresa.update({
        where: { id: existente.empresaId },
        data: { planSuscripcion: plan.tipoPlan, plan: plan.tipoPlan, tipo_licencia: plan.tipoPlan, fechaVencimiento: hasta, estado: "activa" },
      });
      await prisma.pago.update({ where: { id: pagoId }, data: { empresaId: existente.empresaId } });
      await recompensarReferido(existente.empresaId, plan.tipoPlan);
      facturarCobroEnSegundoPlano(pagoId);
      await avisarDueno({
        tipo: "PAGO_WEB",
        titulo: `Renovación desde la web: ${existente.empresa.nombre}`,
        cuerpo: `${email} pagó ${pesos(monto)} (plan ${NOMBRE_PLAN[plan.tipoPlan]}) desde la página web. Su plan quedó hasta el ${hasta.toLocaleDateString("es-CO", { timeZone: "America/Bogota" })}.`,
        url: "#/centrala-admin/clientes",
      });
      return { accion: "renovado", detalle: existente.empresa.nombre, empresaId: existente.empresaId };
    }

    const correo = await validarCorreoNuevo(email);
    if (!correo.ok) throw new Error(`El correo ${email} no se puede usar: ${correo.error}`);
    const nombreAdmin = nombrePersona || email.split("@")[0];
    const negocio = await nombreLibre(`Negocio de ${nombreAdmin}`);
    const clave = contrasenaTemporal();
    const tokenClave = randomBytes(32).toString("hex");
    const hasta = calcularNuevoVencimiento(plan.tipoPlan, null);

    const empresa = await prisma.$transaction(async (tx) => {
      const e = await tx.empresa.create({
        data: {
          nombre: negocio,
          plan: plan.tipoPlan,
          planSuscripcion: plan.tipoPlan,
          fechaVencimiento: hasta,
          celular: /^3\d{9}$/.test(celular) ? celular : null,
          activo: true,
        },
      });
      await tx.usuario.create({
        data: {
          empresaId: e.id,
          nombre: nombreAdmin,
          email: correo.email,
          passwordHash: await hashPassword(clave),
          rol: "ADMIN",
          activo: true,
          permisos: [],
          resetPasswordToken: tokenClave,
          resetPasswordExpires: new Date(Date.now() + 7 * 86_400_000),
        },
      });
      await tx.sucursal.create({ data: { empresaId: e.id, nombre: "Sucursal Principal", tipo: "FISICA", activo: true } });
      return e;
    });
    await prisma.pago.update({ where: { id: pagoId }, data: { empresaId: empresa.id } });

    try {
      await enviarCorreo(
        correo.email,
        "¡Tu cuenta de CENTRALA está lista! Estos son tus datos de acceso",
        correoBienvenida({
          nombre: nombreAdmin,
          negocio,
          email: correo.email,
          clave,
          plan: NOMBRE_PLAN[plan.tipoPlan] ?? plan.tipoPlan,
          hasta,
          enlaceClave: `${URL_PLATAFORMA}/#/reset-password?token=${tokenClave}`,
        })
      );
    } catch (err) {
      await avisarDueno({
        tipo: "PAGO_WEB",
        titulo: "Cuenta creada pero no salió el correo de acceso",
        cuerpo: `Se creó la cuenta de ${correo.email} (${negocio}) pero falló el correo con la contraseña temporal. Ábrela en Clientes y envíale acceso.`,
        url: "#/centrala-admin/clientes",
        correo: true,
      });
    }
    facturarCobroEnSegundoPlano(pagoId);
    await avisarDueno({
      tipo: "PAGO_WEB",
      titulo: `Nuevo cliente desde la web: ${negocio}`,
      cuerpo: `${nombreAdmin} (${correo.email}) pagó ${pesos(monto)} por el plan ${NOMBRE_PLAN[plan.tipoPlan]}. La cuenta se creó sola y le llegó su contraseña temporal.`,
      url: "#/centrala-admin/clientes",
    });
    return { accion: "creado", detalle: negocio, empresaId: empresa.id };
  } catch (err) {
    // Se deja el pago registrado (sin negocio) y se avisa para activarlo a mano.
    await avisarDueno({
      tipo: "PAGO_WEB",
      titulo: "Pago de la web que no pude activar",
      cuerpo: `Pago de ${pesos(monto)} de ${email} (plan ${NOMBRE_PLAN[plan.tipoPlan]}): ${err instanceof Error ? err.message : err}. Actívalo a mano.`,
      url: "#/centrala-admin/clientes",
      correo: true,
    });
    return { accion: "ignorado", detalle: err instanceof Error ? err.message : "Error" };
  }
}
