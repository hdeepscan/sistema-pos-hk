import { prisma } from "./prisma.js";
import { CORREO_DUENO } from "./super-admin.js";

// Los correos se guardan siempre en minúscula y sin espacios, y no puede haber dos iguales aunque
// cambien las mayúsculas. Antes la base aceptaba "HNieto@…" como un correo distinto de "hnieto@…",
// y con eso cualquier usuario podía hacerse pasar por el dueño de la plataforma.

export function normalizarCorreo(email: unknown): string {
  return String(email ?? "").trim().toLowerCase();
}

const FORMATO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Revisa si un correo se puede usar para un usuario (nuevo, o el usuario `excluirId` que lo cambia).
 * Devuelve el correo normalizado o el motivo por el que no se puede usar.
 */
export async function validarCorreoNuevo(
  email: unknown,
  excluirId?: string
): Promise<{ ok: boolean; email: string; codigo: number; error: string }> {
  const correo = normalizarCorreo(email);
  if (!FORMATO.test(correo) || correo.length > 255) {
    return { ok: false, email: correo, codigo: 400, error: "El correo no es válido" };
  }
  const existente = await prisma.usuario.findFirst({
    where: { email: { equals: correo, mode: "insensitive" }, ...(excluirId ? { NOT: { id: excluirId } } : {}) },
    select: { id: true },
  });
  if (existente) return { ok: false, email: correo, codigo: 409, error: "Ya existe un usuario con ese correo" };
  if (correo === CORREO_DUENO) {
    // El correo del dueño de la plataforma queda reservado aunque su usuario aún no exista.
    return { ok: false, email: correo, codigo: 409, error: "Ya existe un usuario con ese correo" };
  }
  return { ok: true, email: correo, codigo: 200, error: "" };
}

/**
 * Al arrancar: si el usuario del dueño quedó guardado con mayúsculas, se pasa a minúscula (solo si es
 * el único que coincide), y se avisa en los registros si hay otros correos que se le parecen.
 */
export async function revisarCorreoDueno(): Promise<void> {
  try {
    const parecidos = await prisma.usuario.findMany({
      where: { email: { equals: CORREO_DUENO, mode: "insensitive" } },
      select: { id: true, email: true },
    });
    const otros = await prisma.usuario.findMany({
      where: { email: { contains: CORREO_DUENO, mode: "insensitive" }, NOT: { id: { in: parecidos.map((p) => p.id) } } },
      select: { id: true, email: true },
    });
    if (parecidos.length === 1 && parecidos[0].email !== CORREO_DUENO) {
      await prisma.usuario.update({ where: { id: parecidos[0].id }, data: { email: CORREO_DUENO } });
      console.log("[seguridad] Correo del dueño normalizado a minúscula");
    } else if (parecidos.length > 1) {
      console.warn(
        "[seguridad] ⚠️ Hay varios usuarios con el correo del dueño escrito distinto:",
        parecidos.map((p) => `${p.id} <${p.email}>`).join(", ")
      );
    }
    if (otros.length) {
      console.warn("[seguridad] ⚠️ Usuarios con correos que imitan al del dueño:", otros.map((p) => `${p.id} <${p.email}>`).join(", "));
    }
  } catch (err) {
    console.error("[seguridad] No se pudo revisar el correo del dueño:", err instanceof Error ? err.message : err);
  }
}
