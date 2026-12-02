import { io, type Socket } from "socket.io-client";
import { useEffect } from "react";
import { useSesionStore } from "./store";
import type { InventarioActualizadoEvent, VentaCreadaEvent, PedidoShopifyEvent } from "@sistema-pos/shared";

let socket: Socket | undefined;

// Escuchas registradas antes de que exista la conexión: se conectan apenas se abre.
const escuchas = new Set<{ evento: string; handler: (...args: any[]) => void }>();

export function connectSocket(): Socket | undefined {
  const { apiBaseUrl, token } = useSesionStore.getState();
  if (!token) return undefined;
  if (socket) socket.disconnect();
  socket = io(apiBaseUrl, { auth: { token } });
  for (const e of escuchas) socket.on(e.evento, e.handler);
  return socket;
}

/** Escucha un evento en vivo aunque la conexión todavía no esté abierta. */
export function useEventoSocket<T = any>(evento: string, handler: (data: T) => void) {
  useEffect(() => {
    const entrada = { evento, handler };
    escuchas.add(entrada);
    socket?.on(evento, handler);
    return () => {
      escuchas.delete(entrada);
      socket?.off(evento, handler);
    };
  }, [evento, handler]);
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = undefined;
}

export function useInventarioActualizado(handler: (event: InventarioActualizadoEvent) => void) {
  useEffect(() => {
    const s = socket;
    if (!s) return;
    s.on("inventario:actualizado", handler);
    return () => {
      s.off("inventario:actualizado", handler);
    };
  }, [handler]);
}

export function useVentaCreada(handler: (event: VentaCreadaEvent) => void) {
  useEffect(() => {
    const s = socket;
    if (!s) return;
    s.on("venta:creada", handler);
    return () => {
      s.off("venta:creada", handler);
    };
  }, [handler]);
}

export function usePedidoShopify(handler: (event: PedidoShopifyEvent) => void) {
  useEffect(() => {
    const s = socket;
    if (!s) return;
    s.on("shopify:pedido-nuevo", handler);
    return () => {
      s.off("shopify:pedido-nuevo", handler);
    };
  }, [handler]);
}

export interface EventoMensaje {
  conversacionId: string;
  mensajeId: string;
  tipoCanal: string;
  direccion?: "ENTRANTE" | "SALIENTE";
  contacto?: string | null;
  foto?: string | null;
  resumen?: string | null;
}

export function useMensajeNuevo(handler: (event: EventoMensaje) => void) {
  useEffect(() => {
    const s = socket;
    if (!s) return;
    s.on("mensajeria:mensaje", handler);
    return () => {
      s.off("mensajeria:mensaje", handler);
    };
  }, [handler]);
}
