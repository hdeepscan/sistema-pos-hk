import { createHmac, timingSafeEqual } from "node:crypto";
import { prisma } from "./prisma.js";
import { leerAjuste } from "./plataforma.js";
import { diasRestantes, NOMBRE_PLAN } from "./suscripcion.js";
import { URL_PLATAFORMA } from "./email-bienvenida.js";

// Cobranza automática de CENTRALA:
// - Días de gracia: después de vencer, el negocio sigue funcionando normal unos días (por defecto 3).
//   Pasados esos días queda en "solo lectura": ve su información pero no puede vender ni cambiar nada.
//   Las pruebas gratis no tienen gracia.
// - Link de pago directo: va a Wompi sin iniciar sesión (firmado, sirve 20 días).

const DIA_MS = 86_400_000;
export const DIAS_GRACIA_POR_DEFECTO = 3;

let graciaCache: { valor: number; en: number } | null = null;

/** Días de gracia configurados en el panel (se guarda 1 minuto en memoria). */
export async function leerDiasGracia(): Promise<number> {
  if (graciaCache && Date.now() - graciaCache.en < 60_000) return graciaCache.valor;
  const guardado = await leerAjuste("dias_gracia");
  const v = guardado === null || guardado === "" ? NaN : Number(guardado);
  const valor = Number.isFinite(v) && v >= 0 && v <= 15 ? Math.floor(v) : DIAS_GRACIA_POR_DEFECTO;
  graciaCache = { valor, en: Date.now() };
  return valor;
}
export function olvidarDiasGracia() {
  graciaCache = null;
}

export type FaseCobro = "sin_vencimiento" | "al_dia" | "por_vencer" | "gracia" | "solo_lectura";

export interface EstadoCobro {
  fase: FaseCobro;
  diasRestantes: number | null;
  diasGracia: number;
  /** Cuándo pasa a solo lectura (vencimiento + días de gracia). */
  finGracia: Date | null;
  diasParaSoloLectura: number | null;
}

export function calcularEstadoCobro(fechaVencimiento: Date | null, plan: string, diasGraciaConfig: number, ahora = new Date()): EstadoCobro {
  const diasGracia = plan?.startsWith("TRIAL") ? 0 : diasGraciaConfig;
  if (!fechaVencimiento) return { fase: "sin_vencimiento", diasRestantes: null, diasGracia, finGracia: null, diasParaSoloLectura: null };
  const dias = diasRestantes(fechaVencimiento, ahora)!;
  const finGracia = new Date(fechaVencimiento.getTime() + diasGracia * DIA_MS);
  const diasParaSoloLectura = Math.ceil((finGracia.getTime() - ahora.getTime()) / DIA_MS);
  let fase: FaseCobro;
  if (fechaVencimiento.getTime() > ahora.getTime()) fase = dias <= 7 ? "por_vencer" : "al_dia";
  else if (finGracia.getTime() > ahora.getTime()) fase = "gracia";
  else fase = "solo_lectura";
  return { fase, diasRestantes: dias, diasGracia, finGracia, diasParaSoloLectura };
}

/** ¿Ya pasó la gracia? (entonces el negocio solo puede consultar). */
export async function enSoloLectura(fechaVencimiento: Date | null, plan: string): Promise<boolean> {
  if (!fechaVencimiento || fechaVencimiento.getTime() > Date.now()) return false;
  return calcularEstadoCobro(fechaVencimiento, plan, await leerDiasGracia()).fase === "solo_lectura";
}

// ---------- Link de pago firmado ----------

function secreto() {
  // Misma llave que firma las sesiones (con el mismo respaldo), para que nunca falle el envío.
  return `cobro:${process.env.JWT_SECRET || process.env.ENCRYPTION_KEY || "dev-secret-change-me"}`;
}
// Corto a propósito (las rutas aceptan hasta 100 caracteres): negocio.vence(base36).firma
const firma = (datos: string) => createHmac("sha256", secreto()).update(datos).digest().subarray(0, 16).toString("base64url");

export function crearTokenPago(empresaId: string, diasValidez = 20): string {
  const datos = `${empresaId}.${(Date.now() + diasValidez * DIA_MS).toString(36)}`;
  return `${datos}.${firma(datos)}`;
}

export function leerTokenPago(token: string): string | null {
  try {
    return leerTokenPagoSeguro(token);
  } catch {
    return null;
  }
}

function leerTokenPagoSeguro(token: string): string | null {
  const partes = String(token).split(".");
  if (partes.length !== 3 || token.length > 100) return null;
  const [empresaId, vence, f] = partes;
  const esperada = Buffer.from(firma(`${empresaId}.${vence}`));
  const recibida = Buffer.from(f);
  if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) return null;
  if (!(parseInt(vence, 36) > Date.now())) return null;
  return empresaId;
}

export function linkPago(empresaId: string) {
  return `${URL_PLATAFORMA}/pagar/${crearTokenPago(empresaId)}`;
}

/** Plan que se renueva: el mismo que tiene (la prueba pasa a Mensual). */
export function planARenovar(plan: string) {
  return ["MENSUAL", "TRIMESTRAL", "SEMESTRAL", "ANUAL"].includes(plan) ? plan : "MENSUAL";
}

export async function precioDePlan(plan: string): Promise<number | null> {
  const p = await prisma.precioPlan.findUnique({ where: { tipoPlan: plan as any } });
  return p && p.activo ? Number(p.precioFinal) : null;
}

// ---------- Correo de cobro ----------

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const pesos = (n: number) => "$" + Math.round(n).toLocaleString("es-CO");
const fechaLarga = (d: Date) => d.toLocaleDateString("es-CO", { day: "numeric", month: "long", timeZone: "America/Bogota" });

export interface DatosCorreoCobro {
  nombre: string;
  negocio: string;
  plan: string;
  fechaVencimiento: Date | null;
  estado: EstadoCobro;
  monto: number | null;
  link: string;
}

export function armarCorreoCobro(d: DatosCorreoCobro): { asunto: string; html: string } {
  const { estado } = d;
  const dias = estado.diasRestantes;
  const venc = d.fechaVencimiento ? fechaLarga(d.fechaVencimiento) : "";
  const planNombre = NOMBRE_PLAN[d.plan] ?? d.plan;
  const planRenueva = NOMBRE_PLAN[planARenovar(d.plan)] ?? "Mensual";
  let asunto: string;
  let titulo: string;
  let texto: string;
  let color = "#1F5BFF";
  if (estado.fase === "solo_lectura") {
    asunto = `${d.negocio}: tu CENTRALA está en solo lectura`;
    titulo = "Tu cuenta quedó en solo lectura";
    texto = `Tu plan venció el <strong>${venc}</strong> y terminaron los días de gracia. Puedes ver tu información, pero <strong>no puedes vender</strong> hasta renovar. Al pagar, todo vuelve a funcionar al instante.`;
    color = "#DC2626";
  } else if (estado.fase === "gracia") {
    const quedan = Math.max(1, estado.diasParaSoloLectura ?? 1);
    asunto = `${d.negocio}: tu plan venció, te ${quedan === 1 ? "queda 1 día" : `quedan ${quedan} días`} para renovar`;
    titulo = "Tu plan de CENTRALA venció";
    texto = `Venció el <strong>${venc}</strong>. Por ahora sigues vendiendo normal, pero en <strong>${quedan === 1 ? "1 día" : `${quedan} días`}</strong> tu cuenta pasa a solo lectura y no podrás vender. Renueva en 1 minuto con el botón.`;
    color = "#EA580C";
  } else if (dias !== null && dias <= 0) {
    asunto = `${d.negocio}: tu plan de CENTRALA vence hoy`;
    titulo = "Tu plan vence hoy";
    texto = `Renueva hoy para no interrumpir tus ventas.`;
    color = "#EA580C";
  } else {
    asunto = `${d.negocio}: tu plan de CENTRALA vence ${dias === 1 ? "mañana" : `en ${dias} días`}`;
    titulo = dias === 1 ? "Tu plan vence mañana" : `Tu plan vence en ${dias} días`;
    texto = `Vence el <strong>${venc}</strong>. Renueva desde ya: los días que te quedan <strong>no se pierden</strong>, se suman al nuevo periodo.`;
  }
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#F2F6FD;font-family:'Plus Jakarta Sans',Arial,sans-serif;color:#0F172A">
<div style="max-width:540px;margin:0 auto;padding:28px 16px">
  <div style="text-align:center;margin-bottom:18px"><img src="${URL_PLATAFORMA}/email/centrala-logo.png" alt="CENTRALA" style="height:38px"></div>
  <div style="background:#fff;border-radius:20px;overflow:hidden;box-shadow:0 12px 30px -14px rgba(8,20,51,.22)">
    <div style="height:6px;background:${color}"></div>
    <div style="padding:30px 28px">
      <p style="margin:0 0 6px;color:#5B6B85;font-size:14px">Hola ${esc(d.nombre)},</p>
      <h1 style="margin:0 0 14px;font-size:24px;line-height:1.25;color:#081433">${titulo}</h1>
      <p style="margin:0 0 20px;font-size:15.5px;line-height:1.6;color:#3D4B66">${texto}</p>
      <table role="presentation" style="width:100%;border-collapse:collapse;background:#F5F8FD;border-radius:14px;margin-bottom:24px">
        <tr><td style="padding:12px 16px;color:#5B6B85;font-size:14px">Negocio</td><td style="padding:12px 16px;text-align:right;font-weight:700;font-size:14px">${esc(d.negocio)}</td></tr>
        <tr><td style="padding:0 16px 12px;color:#5B6B85;font-size:14px">Plan</td><td style="padding:0 16px 12px;text-align:right;font-weight:700;font-size:14px">${planNombre}${planNombre !== planRenueva ? ` → ${planRenueva}` : ""}</td></tr>
        ${d.monto !== null ? `<tr><td style="padding:0 16px 12px;color:#5B6B85;font-size:14px">Valor a pagar</td><td style="padding:0 16px 12px;text-align:right;font-weight:800;font-size:16px;color:#081433">${pesos(d.monto)}</td></tr>` : ""}
      </table>
      <div style="text-align:center"><a href="${d.link}" style="display:inline-block;background:linear-gradient(120deg,#1F5BFF 0%,#2F8CFF 45%,#2FE3FF 100%);background-color:#1F5BFF;color:#fff;text-decoration:none;font-weight:800;font-size:16px;padding:15px 34px;border-radius:999px">Pagar ahora con Wompi</a></div>
      <p style="text-align:center;margin:12px 0 0;font-size:12.5px;color:#8A97AD">Tarjeta, PSE, Nequi o Bancolombia · no necesitas iniciar sesión</p>
    </div>
  </div>
  <p style="text-align:center;font-size:12.5px;color:#8A97AD;margin:18px 0 0;line-height:1.5">Si ya pagaste, ignora este mensaje. ¿Dudas? Escríbenos desde el chat de soporte dentro de CENTRALA.</p>
</div></body></html>`;
  return { asunto, html };
}
