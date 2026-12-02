// Preferencias de avisos de la bandeja de mensajes (por navegador) y la conversación que se está
// viendo (para no avisar de un mensaje que la persona ya tiene en pantalla).

const CLAVE_SONIDO = "msj.sonido";
const CLAVE_NAVEGADOR = "msj.avisosNavegador";

function leer(clave: string, porDefecto: boolean): boolean {
  try {
    const v = localStorage.getItem(clave);
    return v === null ? porDefecto : v === "1";
  } catch {
    return porDefecto;
  }
}

function guardar(clave: string, valor: boolean) {
  try {
    localStorage.setItem(clave, valor ? "1" : "0");
  } catch {
    /* sin almacenamiento local */
  }
}

export const avisosMensajes = {
  conversacionAbierta: null as string | null,
  sonido: () => leer(CLAVE_SONIDO, true),
  setSonido: (v: boolean) => guardar(CLAVE_SONIDO, v),
  soportaNavegador: () => typeof window !== "undefined" && "Notification" in window,
  navegador: () => avisosMensajes.soportaNavegador() && Notification.permission === "granted" && leer(CLAVE_NAVEGADOR, true),
  setNavegador: (v: boolean) => guardar(CLAVE_NAVEGADOR, v),
  /** Pide permiso al navegador (tiene que ser al tocar un botón). Devuelve si quedó activo. */
  async activarNavegador(): Promise<boolean> {
    if (!avisosMensajes.soportaNavegador()) return false;
    const permiso = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    const ok = permiso === "granted";
    guardar(CLAVE_NAVEGADOR, ok);
    return ok;
  },
};

// El navegador solo deja sonar audio después de que la persona toca la página. Se usa UN solo
// "reproductor" que se desbloquea con el primer clic o tecla; antes se creaba uno nuevo en cada
// aviso y el navegador lo dejaba en silencio.
let ctxAudio: AudioContext | null = null;

function reproductor(): AudioContext | null {
  try {
    if (!ctxAudio) {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      if (!Ctx) return null;
      ctxAudio = new Ctx();
    }
    if (ctxAudio.state === "suspended") void ctxAudio.resume();
    return ctxAudio;
  } catch {
    return null;
  }
}

if (typeof window !== "undefined") {
  const desbloquear = () => {
    reproductor();
    window.removeEventListener("pointerdown", desbloquear);
    window.removeEventListener("keydown", desbloquear);
  };
  window.addEventListener("pointerdown", desbloquear);
  window.addEventListener("keydown", desbloquear);
}

function tocar(notas: [number, number][], volumen: number) {
  const ctx = reproductor();
  if (!ctx) return;
  try {
    for (const [inicio, f] of notas) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + inicio);
      g.gain.exponentialRampToValueAtTime(volumen, ctx.currentTime + inicio + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + inicio + 0.28);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + inicio);
      o.stop(ctx.currentTime + inicio + 0.32);
    }
  } catch {
    /* el navegador no deja reproducir sonido todavía */
  }
}

/** Sonido corto de "mensaje nuevo" (dos notas), sin archivos de audio. */
export function sonarMensaje() {
  tocar([[0, 880], [0.13, 1320]], 0.18);
}

/** Sonido más notorio para los avisos al dueño (soporte, errores): tres notas, dos veces. */
export function sonarAvisoDueno() {
  tocar([[0, 784], [0.14, 1046], [0.28, 1318], [0.7, 784], [0.84, 1046], [0.98, 1318]], 0.3);
}
