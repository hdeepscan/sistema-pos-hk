// Cálculos de la suscripción de cada negocio, en un solo lugar.
// La fuente de verdad es Empresa.fechaVencimiento (null = nunca vence) y Empresa.planSuscripcion.
// Los campos viejos dias_restantes y tipo_licencia no se actualizaban (siempre decían "30 días").

const DIA_MS = 24 * 60 * 60 * 1000;

export const PLANES = ["TRIAL_5D", "MENSUAL", "TRIMESTRAL", "SEMESTRAL", "ANUAL"] as const;
export type PlanSuscripcion = (typeof PLANES)[number];

export const NOMBRE_PLAN: Record<string, string> = {
  TRIAL_5D: "Prueba",
  TRIAL: "Prueba",
  MENSUAL: "Mensual",
  TRIMESTRAL: "Trimestral",
  SEMESTRAL: "Semestral",
  ANUAL: "Anual",
};

export const DIAS_AVISO_VENCIMIENTO = 7;

/** Suma la duración del plan. Si todavía le quedan días, se suman desde el vencimiento actual (no se pierden). */
export function calcularNuevoVencimiento(plan: string, vencimientoActual: Date | null | undefined, ahora = new Date()): Date {
  const base = new Date(Math.max(ahora.getTime(), vencimientoActual?.getTime() ?? 0));
  if (plan === "ANUAL") base.setFullYear(base.getFullYear() + 1);
  else if (plan === "TRIMESTRAL") base.setDate(base.getDate() + 90);
  else if (plan === "SEMESTRAL") base.setDate(base.getDate() + 180);
  else if (plan === "TRIAL_5D") base.setDate(base.getDate() + 5);
  else base.setDate(base.getDate() + 30);
  return base;
}

/** Suma (o resta) días al vencimiento. Si ya estaba vencido, cuenta desde hoy. */
export function sumarDias(vencimientoActual: Date | null | undefined, dias: number, ahora = new Date()): Date {
  const base = dias > 0 ? Math.max(ahora.getTime(), vencimientoActual?.getTime() ?? 0) : (vencimientoActual?.getTime() ?? ahora.getTime());
  return new Date(base + dias * DIA_MS);
}

export function diasRestantes(fechaVencimiento: Date | null | undefined, ahora = new Date()): number | null {
  if (!fechaVencimiento) return null;
  return Math.ceil((fechaVencimiento.getTime() - ahora.getTime()) / DIA_MS);
}

export function estaVencida(fechaVencimiento: Date | null | undefined, ahora = new Date()): boolean {
  return !!fechaVencimiento && fechaVencimiento.getTime() < ahora.getTime();
}

export type EstadoSuscripcion = "bloqueada" | "vencida" | "por_vencer" | "prueba" | "activa" | "sin_vencimiento";

export function estadoSuscripcion(e: {
  fechaVencimiento: Date | null;
  planSuscripcion: string;
  bloqueada_por_admin: boolean;
  activo?: boolean;
}): EstadoSuscripcion {
  if (e.bloqueada_por_admin || e.activo === false) return "bloqueada";
  const dias = diasRestantes(e.fechaVencimiento);
  if (dias === null) return "sin_vencimiento";
  if (dias <= 0 && estaVencida(e.fechaVencimiento)) return "vencida";
  if (e.planSuscripcion?.startsWith("TRIAL")) return "prueba";
  if (dias <= DIAS_AVISO_VENCIMIENTO) return "por_vencer";
  return "activa";
}
