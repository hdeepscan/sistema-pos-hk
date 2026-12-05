import { create } from "zustand";
import { api } from "./api";
import { electronAPI } from "./electron-api";

// Estado del plan del negocio (para el aviso de cobro y el modo solo lectura).
// Lo calcula el servidor: vencimiento, días de gracia y link de pago directo a Wompi.

export type FaseCobro = "sin_vencimiento" | "al_dia" | "por_vencer" | "gracia" | "solo_lectura";

export interface EstadoCobro {
  fase: FaseCobro;
  diasRestantes: number | null;
  diasGracia: number;
  finGracia: string | null;
  diasParaSoloLectura: number | null;
  fechaVencimiento: string | null;
  plan: string;
  planRenovar: string;
  planRenovarNombre: string;
  monto: number | null;
  linkPago: string | null;
}

interface CobroState {
  estado: EstadoCobro | null;
  cargar: () => Promise<void>;
}

let cargando = false;
export const useCobroStore = create<CobroState>((set) => ({
  estado: null,
  cargar: async () => {
    if (cargando) return;
    cargando = true;
    try {
      const { data } = await api.get<EstadoCobro>("/cobro/estado");
      set({ estado: data });
    } catch {
      /* sin conexión: se deja el último estado */
    } finally {
      cargando = false;
    }
  },
}));

export const pesosCobro = (n: number) => "$" + Math.round(n).toLocaleString("es-CO");

/** Abre el pago directo en Wompi (en la app de escritorio, en el navegador). */
export function abrirPago(link: string | null | undefined) {
  if (!link) {
    window.location.hash = "#/suscripcion";
    return;
  }
  if ((window as any).pos) void electronAPI.abrirEnlaceExterno(link);
  else window.location.href = link;
}
