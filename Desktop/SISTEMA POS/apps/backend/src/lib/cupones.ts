import { prisma } from "./prisma.js";

// Cupones de descuento para los planes de CENTRALA. El descuento aplica al valor del plan (no a
// los usuarios adicionales). El uso se cuenta cuando el pago queda aprobado.

const MINIMO_WOMPI = 1500;

export interface ResultadoCupon {
  ok: boolean;
  error?: string;
  codigo?: string;
  descuento?: number;
  descripcion?: string;
}

export async function validarCupon(
  codigoCrudo: unknown,
  tipoPlan: string,
  valorPlan: number,
  empresaId: string | null
): Promise<ResultadoCupon> {
  const codigo = String(codigoCrudo ?? "").trim().toUpperCase().replace(/\s+/g, "");
  if (!codigo) return { ok: false, error: "Escribe el código del cupón" };
  const c = await prisma.cupon.findUnique({ where: { codigo } });
  if (!c || !c.activo) return { ok: false, error: "Ese cupón no existe o ya no está activo" };
  if (c.vence && c.vence < new Date()) return { ok: false, error: "Ese cupón ya venció" };
  if (c.usosMaximos !== null && c.usos >= c.usosMaximos) return { ok: false, error: "Ese cupón ya se usó el máximo de veces" };
  if (c.planes.length > 0 && !c.planes.includes(tipoPlan)) return { ok: false, error: "Ese cupón no aplica para este plan" };
  if (tipoPlan === "TRIAL_5D") return { ok: false, error: "Los cupones no aplican al plan de prueba" };
  if (c.soloPrimerPago && empresaId && !empresaId.startsWith("temp-")) {
    const previo = await prisma.pago.count({
      where: { empresaId, estado: "COMPLETADO", tipoPlan: { in: ["MENSUAL", "TRIMESTRAL", "SEMESTRAL", "ANUAL"] } },
    });
    if (previo > 0) return { ok: false, error: "Ese cupón es solo para el primer pago" };
  }
  const valor = Number(c.valor);
  let descuento = c.tipo === "VALOR" ? valor : Math.round((valorPlan * valor) / 100);
  descuento = Math.max(0, Math.min(descuento, valorPlan - MINIMO_WOMPI));
  if (descuento <= 0) return { ok: false, error: "Ese cupón no aplica a este valor" };
  const descripcion = c.tipo === "VALOR" ? `$${Math.round(valor).toLocaleString("es-CO")} de descuento` : `${valor}% de descuento`;
  return { ok: true, codigo, descuento, descripcion };
}

/** Cuenta el uso del cupón de un pago aprobado. */
export async function registrarUsoCupon(codigo: string | null | undefined) {
  if (!codigo) return;
  await prisma.cupon.updateMany({ where: { codigo }, data: { usos: { increment: 1 } } }).catch(() => {});
}
