// Microsoft Clarity (mapas de calor y grabaciones de sesión para mejorar la conversión).
// Solo en la versión web, y solo si la persona aceptó las cookies. Los datos de los negocios
// (ventas, clientes, productos) se ocultan en las grabaciones con data-clarity-mask.
const PROYECTO_CLARITY = "znhh6onhjs";
let cargado = false;

export function cargarClarity() {
  try {
    if (cargado || typeof window === "undefined") return;
    if ((window as any).pos) return; // App de escritorio (Electron): no.
    if (localStorage.getItem("cookie-consent") !== "accepted") return;
    cargado = true;
    const w = window as any;
    w.clarity =
      w.clarity ||
      function (...args: unknown[]) {
        (w.clarity.q = w.clarity.q || []).push(args);
      };
    const s = document.createElement("script");
    s.async = true;
    s.src = `https://www.clarity.ms/tag/${PROYECTO_CLARITY}`;
    document.head.appendChild(s);
  } catch {
    // Si algo falla, la app sigue igual.
  }
}
