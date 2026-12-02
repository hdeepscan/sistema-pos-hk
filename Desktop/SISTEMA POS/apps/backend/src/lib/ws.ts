import type { Server as HttpServer } from "node:http";
import { Server as SocketIOServer } from "socket.io";
import jwt from "jsonwebtoken";
import type { InventarioActualizadoEvent, VentaCreadaEvent, PedidoShopifyEvent } from "@sistema-pos/shared";
import type { JwtPayload } from "./jwt.js";
import { prisma } from "./prisma.js";
import { esSuperAdmin } from "./super-admin.js";

// Sala del dueño de la plataforma: recibe los avisos del panel (soporte, errores) esté donde esté.
const SALA_DUENO = "plataforma:dueno";

let io: SocketIOServer | undefined;

function empresaRoom(empresaId: string) {
  return `empresa:${empresaId}`;
}

export function initWebSocket(server: HttpServer) {
  io = new SocketIOServer(server, {
    cors: { origin: process.env.CORS_ORIGIN ?? "*" },
  });

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token as string | undefined;
    if (!token) return next(new Error("Falta token"));
    try {
      const payload = jwt.verify(token, process.env.JWT_SECRET ?? "dev-secret-change-me") as JwtPayload;
      socket.data.empresaId = payload.empresaId;
      socket.data.usuarioId = payload.usuarioId;
      next();
    } catch {
      next(new Error("Token invalido"));
    }
  });

  io.on("connection", (socket) => {
    const empresaId = socket.data.empresaId as string;
    socket.join(empresaRoom(empresaId));
    const usuarioId = socket.data.usuarioId as string | undefined;
    if (usuarioId) {
      prisma.usuario
        .findUnique({ where: { id: usuarioId }, select: { email: true } })
        .then((u) => {
          if (u && esSuperAdmin(u)) socket.join(SALA_DUENO);
        })
        .catch(() => {});
    }
  });

  return io;
}

export function emitInventarioActualizado(empresaId: string, payload: InventarioActualizadoEvent) {
  io?.to(empresaRoom(empresaId)).emit("inventario:actualizado", payload);
}

export function emitVentaCreada(empresaId: string, payload: VentaCreadaEvent) {
  io?.to(empresaRoom(empresaId)).emit("venta:creada", payload);
}

export function emitPedidoShopify(empresaId: string, payload: PedidoShopifyEvent) {
  io?.to(empresaRoom(empresaId)).emit("shopify:pedido-nuevo", payload);
}

// Mensajería: llegó o se envió un mensaje en una conversación de la empresa.
export function emitMensajeNuevo(
  empresaId: string,
  payload: {
    conversacionId: string;
    mensajeId: string;
    tipoCanal: string;
    // Para el aviso emergente: quién escribió y qué dijo (solo en mensajes que llegan).
    direccion?: "ENTRANTE" | "SALIENTE";
    contacto?: string | null;
    foto?: string | null;
    resumen?: string | null;
  }
) {
  io?.to(empresaRoom(empresaId)).emit("mensajeria:mensaje", payload);
}

/** Aviso en vivo al dueño de la plataforma (si tiene CENTRALA abierto). */
export function emitAlDueno(evento: string, payload: unknown) {
  io?.to(SALA_DUENO).emit(evento, payload);
}

/** Aviso en vivo a todos los usuarios conectados de un negocio. */
export function emitAEmpresa(empresaId: string, evento: string, payload: unknown) {
  io?.to(empresaRoom(empresaId)).emit(evento, payload);
}
