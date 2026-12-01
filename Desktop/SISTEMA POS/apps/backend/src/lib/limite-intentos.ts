import type { FastifyRequest } from "fastify";

// Límite de intentos en memoria (iniciar sesión, recuperar contraseña). Evita que alguien pruebe
// contraseñas sin parar o llene de correos a un usuario. Si el servidor se reinicia, se reinicia.

type Registro = { cuenta: number; hasta: number };
const registros = new Map<string, Registro>();

setInterval(() => {
  const ahora = Date.now();
  for (const [clave, r] of registros) if (r.hasta <= ahora) registros.delete(clave);
}, 60_000).unref();

/** IP del cliente. Railway agrega la IP real al final de X-Forwarded-For (las primeras las puede inventar el cliente). */
export function ipCliente(request: FastifyRequest): string {
  const xff = String(request.headers["x-forwarded-for"] ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  return xff[xff.length - 1] || request.ip;
}

/** Minutos que faltan si la clave ya superó el máximo; null si todavía puede intentar. */
export function bloqueadoPor(clave: string, maximo: number): number | null {
  const r = registros.get(clave);
  if (!r || r.hasta <= Date.now() || r.cuenta < maximo) return null;
  return Math.max(1, Math.ceil((r.hasta - Date.now()) / 60_000));
}

export function sumarIntento(clave: string, ventanaMs: number): void {
  const ahora = Date.now();
  const r = registros.get(clave);
  if (!r || r.hasta <= ahora) registros.set(clave, { cuenta: 1, hasta: ahora + ventanaMs });
  else r.cuenta += 1;
}

export function limpiarIntentos(clave: string): void {
  registros.delete(clave);
}
