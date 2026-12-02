import { PrismaClient } from "@prisma/client";

// UNA sola conexión compartida a la base de datos para todo el servidor.
// Antes varios archivos creaban la suya (cada una abre su propio grupo de conexiones) y se llegaba
// al límite de PostgreSQL: "too many clients already". Además se fija un tope de conexiones por si
// DATABASE_URL no lo trae (variable DB_CONNECTION_LIMIT, por defecto 10).
function urlConTope(): string | undefined {
  const url = process.env.DATABASE_URL;
  if (!url || /[?&]connection_limit=/.test(url)) return url;
  const tope = Number(process.env.DB_CONNECTION_LIMIT) || 10;
  return `${url}${url.includes("?") ? "&" : "?"}connection_limit=${tope}&pool_timeout=20`;
}

const url = urlConTope();
export const prisma = new PrismaClient(url ? { datasources: { db: { url } } } : undefined);
