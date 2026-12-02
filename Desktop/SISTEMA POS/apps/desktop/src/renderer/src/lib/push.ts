import { api } from "./api";

// Notificaciones push del navegador: llegan aunque CENTRALA esté cerrado o en otra pestaña
// (en el celular, mejor con la app instalada). Solo en la versión web; en la app de escritorio no.

const esElectron = () => typeof window !== "undefined" && !!(window as any).pos;

export function pushDisponible(): boolean {
  return (
    typeof window !== "undefined" &&
    !esElectron() &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window &&
    (location.protocol === "https:" || location.hostname === "localhost")
  );
}

export function permisoPush(): NotificationPermission | "no-disponible" {
  return pushDisponible() ? Notification.permission : "no-disponible";
}

function base64AUint8(base64: string) {
  const relleno = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + relleno).replace(/-/g, "+").replace(/_/g, "/");
  const crudo = atob(b64);
  const arr = new Uint8Array(crudo.length);
  for (let i = 0; i < crudo.length; i++) arr[i] = crudo.charCodeAt(i);
  return arr;
}

async function registro() {
  return (await navigator.serviceWorker.getRegistration("/")) ?? (await navigator.serviceWorker.register("/sw.js"));
}

/** ¿Este navegador ya está suscrito? */
export async function pushActivo(): Promise<boolean> {
  if (!pushDisponible() || Notification.permission !== "granted") return false;
  try {
    const reg = await registro();
    return !!(await reg.pushManager.getSubscription());
  } catch {
    return false;
  }
}

/** Pide permiso y suscribe este navegador. Devuelve un mensaje de error o null si quedó activo. */
export async function activarPush(): Promise<string | null> {
  if (!pushDisponible()) return "Este navegador no permite notificaciones push. En celular, instala CENTRALA como app.";
  const permiso = await Notification.requestPermission();
  if (permiso !== "granted") return "No diste permiso para las notificaciones. Puedes activarlo en la configuración del navegador (ícono del candado).";
  try {
    const reg = await registro();
    await navigator.serviceWorker.ready;
    const { data } = await api.get<{ clave: string }>("/push/clave-publica");
    const sub =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64AUint8(data.clave) }));
    await api.post("/push/suscribir", sub.toJSON());
    return null;
  } catch (err: any) {
    console.error("[push] No se pudo activar:", err);
    return "No se pudieron activar las notificaciones en este navegador.";
  }
}

/** Mantiene la suscripción al día si ya se había dado permiso (se llama al entrar). */
export async function renovarPushSiHayPermiso() {
  if (!pushDisponible() || Notification.permission !== "granted") return;
  try {
    const reg = await registro();
    const sub = await reg.pushManager.getSubscription();
    if (sub) await api.post("/push/suscribir", sub.toJSON());
  } catch {
    /* sin conexión o sin permiso: no pasa nada */
  }
}
