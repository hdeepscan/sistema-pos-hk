import { create } from "zustand";
import { v4 as uuidv4 } from "uuid";

export type NotificationType = "success" | "error" | "info" | "warning";

export interface Notificacion {
  id: string;
  /** Título corto (negrita). */
  mensaje: string;
  /** Línea secundaria opcional (más suave). */
  detalle?: string;
  tipo: NotificationType;
  duracion?: number; // ms, 0 = manual
  timestamp: number;
  /** Cuántas veces llegó el mismo aviso seguido (se muestra "×3" en vez de repetirlo). */
  veces: number;
}

interface NotificacionState {
  notificaciones: Notificacion[];
  agregar: (mensaje: string, tipo: NotificationType, duracion?: number, detalle?: string) => string;
  remover: (id: string) => void;
  limpiar: () => void;
}

const MAXIMO_EN_PANTALLA = 3;

/** Quita el emoji del comienzo ("📊 Nueva venta") y separa "Título: detalle" o "Título - detalle". */
function separar(mensaje: string, detalle?: string): { mensaje: string; detalle?: string } {
  const limpio = mensaje.replace(/^[\p{Extended_Pictographic}️‍\s]+/u, "").trim();
  if (detalle) return { mensaje: limpio, detalle };
  const m = limpio.match(/^([^:]{3,40}):\s+(.+)$/) ?? limpio.match(/^(.{3,40}?)\s+[-–]\s+(.+)$/);
  return m ? { mensaje: m[1].trim(), detalle: m[2].trim() } : { mensaje: limpio };
}

export const useNotificacionStore = create<NotificacionState>((set, get) => ({
  notificaciones: [],
  agregar: (mensajeOriginal: string, tipo: NotificationType, duracion = 5000, detalleOriginal?: string) => {
    const { mensaje, detalle } = separar(mensajeOriginal, detalleOriginal);
    // Mismo aviso todavía en pantalla: se suma en vez de apilar otro igual.
    const igual = get().notificaciones.find((n) => n.mensaje === mensaje && n.detalle === detalle && n.tipo === tipo);
    if (igual) {
      set((state) => ({
        notificaciones: state.notificaciones.map((n) => (n.id === igual.id ? { ...n, veces: n.veces + 1, timestamp: Date.now() } : n)),
      }));
      return igual.id;
    }
    const id = uuidv4();
    const notif: Notificacion = { id, mensaje, detalle, tipo, duracion, timestamp: Date.now(), veces: 1 };
    set((state) => ({ notificaciones: [...state.notificaciones, notif].slice(-MAXIMO_EN_PANTALLA) }));
    return id;
  },
  remover: (id: string) => {
    set((state) => ({ notificaciones: state.notificaciones.filter((n) => n.id !== id) }));
  },
  limpiar: () => {
    set({ notificaciones: [] });
  },
}));

// Funciones de conveniencia (el tiempo en pantalla lo maneja ToastContainer: se pausa con el mouse encima).
const agregar = (tipo: NotificationType) => (mensaje: string, duracion?: number, detalle?: string) =>
  useNotificacionStore.getState().agregar(mensaje, tipo, duracion, detalle);

export const notif = {
  exito: agregar("success"),
  // Alias en inglés para compatibilidad
  success: agregar("success"),
  error: agregar("error"),
  info: agregar("info"),
  warning: agregar("warning"),
};
