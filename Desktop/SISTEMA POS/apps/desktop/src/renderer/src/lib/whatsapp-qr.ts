// Conexión de WhatsApp con QR (coexistencia oficial de Meta, "Embedded Signup").
// Abre la ventana de Meta; el negocio inicia sesión, elige su número de WhatsApp Business y
// escanea un QR con la app del celular. Devuelve el código y la cuenta para que el servidor termine.

declare global {
  interface Window {
    FB?: any;
    fbAsyncInit?: () => void;
  }
}

let cargaSdk: Promise<void> | null = null;

function cargarSdk(appId: string, version: string): Promise<void> {
  if (cargaSdk) return cargaSdk;
  cargaSdk = new Promise((resolve, reject) => {
    window.fbAsyncInit = () => {
      window.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version });
      resolve();
    };
    const s = document.createElement("script");
    s.src = "https://connect.facebook.net/es_LA/sdk.js";
    s.async = true;
    s.crossOrigin = "anonymous";
    s.onerror = () => {
      cargaSdk = null;
      reject(new Error("No se pudo abrir la conexión con Meta. Revisa tu internet."));
    };
    document.body.appendChild(s);
  });
  return cargaSdk;
}

export async function conectarWhatsappConQr(cfg: { appId: string; configId: string; version: string }): Promise<{
  code: string;
  wabaId: string;
  phoneNumberId?: string;
}> {
  await cargarSdk(cfg.appId, cfg.version);
  let sesion: { wabaId?: string; phoneNumberId?: string; error?: string } = {};
  const escuchar = (e: MessageEvent) => {
    if (typeof e.origin !== "string" || !e.origin.endsWith("facebook.com")) return;
    try {
      const d = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
      if (d?.type !== "WA_EMBEDDED_SIGNUP") return;
      if (d.event === "FINISH" || d.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING") {
        sesion = { wabaId: d.data?.waba_id, phoneNumberId: d.data?.phone_number_id };
      } else if (d.event === "ERROR") {
        sesion = { error: d.data?.error_message || "Meta reportó un error" };
      }
    } catch {
      /* mensajes de Meta que no son del registro */
    }
  };
  window.addEventListener("message", escuchar);
  try {
    const code: string = await new Promise((resolve, reject) => {
      window.FB.login(
        (r: any) => (r?.authResponse?.code ? resolve(r.authResponse.code) : reject(new Error("Se canceló la conexión con WhatsApp"))),
        {
          config_id: cfg.configId,
          response_type: "code",
          override_default_response_type: true,
          extras: { setup: {}, featureType: "whatsapp_business_app_onboarding", sessionInfoVersion: "3" },
        }
      );
    });
    // El aviso con la cuenta puede llegar un instante después del código.
    for (let i = 0; i < 20 && !sesion.wabaId && !sesion.error; i++) await new Promise((r) => setTimeout(r, 250));
    if (sesion.error) throw new Error(sesion.error);
    if (!sesion.wabaId) throw new Error("Meta no envió la cuenta de WhatsApp. Vuelve a intentarlo.");
    return { code, wabaId: sesion.wabaId, phoneNumberId: sesion.phoneNumberId };
  } finally {
    window.removeEventListener("message", escuchar);
  }
}
