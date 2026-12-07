import { prisma } from "./prisma.js";
import { cifrar, descifrar } from "./meta-mensajeria.js";

// Cliente de la API de TFactura (Tango factura Colombia, aliado de CADENA S.A.).
// Docs: https://tfacturacol.azurewebsites.net/Help
//
// Cada empresa crea una "Aplicación" en su cuenta de TFactura y nos da 4 datos:
//   Usuario / Username, Contraseña / Password, Identificador de usuario / User identifier y
//   Clave pública / Public key.
// Con los 3 primeros se pide un token (Provisioning/GetAuthToken) y en cada llamada se envían
// Token + UserIdentifier + ApplicationPublicKey.

const BASE = process.env.TFACTURA_URL?.trim() || "https://tfacturacol.azurewebsites.net";
const TIMEOUT_MS = 45_000;

export interface CredencialesTFactura {
  usuario: string;
  password: string;
  identificador: string;
  clavePublica: string;
}

export class ErrorTFactura extends Error {
  constructor(
    message: string,
    /** true si vale la pena reintentar (caída de red, servidor ocupado). */
    public reintentable: boolean,
    public codigo?: number
  ) {
    super(message);
  }
}

export function cifrarCredenciales(c: CredencialesTFactura) {
  return {
    usuarioCifrado: cifrar(c.usuario),
    passwordCifrado: cifrar(c.password),
    identificadorCifrado: cifrar(c.identificador),
    clavePublicaCifrada: cifrar(c.clavePublica),
  };
}

// Aplicación "CENTRALA" en TFactura, compartida por todas las empresas (si TFactura lo permite):
// sus 3 claves van en Railway y de cada empresa solo se guarda su identificador de usuario.
export function appGlobal(): Omit<CredencialesTFactura, "identificador"> | null {
  const usuario = process.env.TFACTURA_APP_USERNAME?.trim();
  const password = process.env.TFACTURA_APP_PASSWORD?.trim();
  const clavePublica = process.env.TFACTURA_APP_PUBLIC_KEY?.trim();
  return usuario && password && clavePublica ? { usuario, password, clavePublica } : null;
}

export function appGlobalConfigurada(): boolean {
  return appGlobal() !== null;
}

export async function credencialesDe(empresaId: string): Promise<CredencialesTFactura | null> {
  const config = await prisma.facturacionConfig.findUnique({ where: { empresaId } });
  if (!config || !config.activo) return null;
  const identificador = descifrar(config.identificadorCifrado);
  // Sin claves propias: se usa la aplicación general de CENTRALA.
  if (!config.usuarioCifrado || !config.passwordCifrado || !config.clavePublicaCifrada) {
    const global = appGlobal();
    return global ? { ...global, identificador } : null;
  }
  return {
    usuario: descifrar(config.usuarioCifrado),
    password: descifrar(config.passwordCifrado),
    identificador,
    clavePublica: descifrar(config.clavePublicaCifrada),
  };
}

async function postJson(ruta: string, cuerpo: unknown): Promise<any> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/${ruta}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(cuerpo),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "manual",
    });
  } catch (err) {
    throw new ErrorTFactura(
      `No se pudo conectar con TFactura (${err instanceof Error ? err.message : String(err)})`,
      true
    );
  }
  const texto = await res.text();
  if (res.status >= 500 || res.status === 429) {
    throw new ErrorTFactura(`TFactura no respondió bien (HTTP ${res.status})`, true);
  }
  if (res.status >= 300) {
    throw new ErrorTFactura(`TFactura respondió HTTP ${res.status} en ${ruta}`, false);
  }
  try {
    return JSON.parse(texto);
  } catch {
    // GetAuthToken puede devolver el token como texto entre comillas.
    return texto;
  }
}

function mensajesDeError(r: any): string {
  const errores: any[] = Array.isArray(r?.Error) ? r.Error : [];
  const textos = errores.map((e) => String(e?.Mensaje ?? "")).filter(Boolean);
  // Cuando hay una excepción, TFactura pone el detalle en Data (sin la traza).
  if (typeof r?.Data === "string" && r.Data) {
    textos.push(r.Data.replace(/#EXCEPTION#/g, "").split("Stacktrace:")[0].trim());
  }
  return textos.join(" | ") || `Error ${r?.CodigoError ?? "desconocido"} de TFactura`;
}

// El token dura un rato: se guarda en memoria 20 minutos por empresa.
const tokens = new Map<string, { token: string; hasta: number }>();
const DURACION_TOKEN_MS = 20 * 60_000;

async function pedirToken(c: CredencialesTFactura): Promise<string> {
  const r = await postJson("Provisioning/GetAuthToken", {
    UserName: c.usuario,
    Password: c.password,
    UserSecret: c.identificador,
  });
  if (typeof r === "string") {
    const token = r.replace(/"/g, "").trim();
    if (token) return token;
  }
  if (r && typeof r === "object" && Number(r.CodigoError ?? 0) === 0) {
    const data = r.Data;
    const token = typeof data === "string" ? data : data?.Token ?? data?.token;
    if (token) return String(token);
  }
  const detalle = mensajesDeError(r);
  if (/DecryptCBC|data to decrypt|Padding|Base-64/i.test(detalle)) {
    throw new ErrorTFactura(
      "TFactura no pudo leer las claves: alguna quedó en la casilla equivocada o se copió incompleta. Cópialas otra vez desde TFactura (Aplicaciones → API), cada una en su casilla: Identificador de usuario, Usuario, Contraseña y Clave pública.",
      false
    );
  }
  throw new ErrorTFactura(`TFactura no aceptó el usuario, la contraseña o el identificador: ${detalle}`, false);
}

async function token(clave: string, c: CredencialesTFactura, renovar = false): Promise<string> {
  const guardado = tokens.get(clave);
  if (!renovar && guardado && guardado.hasta > Date.now()) return guardado.token;
  const nuevo = await pedirToken(c);
  tokens.set(clave, { token: nuevo, hasta: Date.now() + DURACION_TOKEN_MS });
  return nuevo;
}

/** Llama a un método de Services/Facturacion. Si el token venció, lo renueva una vez. */
export async function llamarTFactura<T = any>(
  empresaId: string,
  c: CredencialesTFactura,
  metodo: string,
  datos: Record<string, unknown> = {}
): Promise<T> {
  for (let intento = 0; intento < 2; intento++) {
    const t = await token(empresaId, c, intento > 0);
    const r = await postJson(`Services/Facturacion/${metodo}`, {
      ...datos,
      UserIdentifier: c.identificador,
      ApplicationPublicKey: c.clavePublica,
      Token: t,
    });
    const codigo = Number(r?.CodigoError ?? 0);
    if (codigo === 0) return r?.Data as T;
    const mensaje = mensajesDeError(r);
    // 1010 = validación del usuario / token: se pide un token nuevo y se reintenta una vez.
    if (intento === 0 && (codigo === 1010 || /token|ValidateUser|autentic/i.test(mensaje))) continue;
    throw new ErrorTFactura(mensaje, false, codigo);
  }
  throw new ErrorTFactura("TFactura rechazó las credenciales", false);
}

export function olvidarToken(empresaId: string) {
  tokens.delete(empresaId);
}

// ---------- Configuración de la empresa en TFactura ----------

export interface ConfigEmpresaTF {
  empresa: string | null;
  listaParaFacturar: boolean;
  mensaje: string | null;
  puedeFacturas: boolean;
  puedeNotasCredito: boolean;
  electronico: boolean; // false = documento POS
}

export function leerConfigEmpresa(d: any): ConfigEmpresaTF {
  return {
    empresa: d?.NombreEmpresa ?? null,
    listaParaFacturar: d?.EmpresaListaParaFacturar !== false,
    mensaje: d?.Mensaje || null,
    puedeFacturas: d?.PuedeEmitirFacturas !== false,
    puedeNotasCredito: d?.PuedeEmitirCreditos === true,
    electronico: d?.EsElectronico === true,
  };
}

export function resumenConfig(c: ConfigEmpresaTF): string {
  const partes = [
    `Conectado a "${c.empresa ?? "TFactura"}"`,
    c.electronico ? "factura electrónica" : "documento POS",
    c.puedeNotasCredito ? "notas crédito habilitadas" : "notas crédito sin habilitar",
  ];
  if (!c.listaParaFacturar || !c.puedeFacturas) partes.push(`aún no puede facturar${c.mensaje ? `: ${c.mensaje}` : ""}`);
  return partes.join(" · ");
}

const configCache = new Map<string, { config: ConfigEmpresaTF; hasta: number }>();

export async function configuracionEmpresa(empresaId: string, c: CredencialesTFactura, refrescar = false): Promise<ConfigEmpresaTF> {
  const guardado = configCache.get(empresaId);
  if (!refrescar && guardado && guardado.hasta > Date.now()) return guardado.config;
  const config = leerConfigEmpresa(await llamarTFactura<any>(empresaId, c, "ObtenerConfiguracionEmpresa"));
  configCache.set(empresaId, { config, hasta: Date.now() + 60 * 60_000 });
  return config;
}

/** Prueba la conexión: pide un token, lee la configuración de la empresa y sus impuestos. */
export async function probarConexion(empresaId: string, c: CredencialesTFactura) {
  olvidarToken(empresaId);
  alicuotasCache.delete(empresaId);
  const config = await configuracionEmpresa(empresaId, c, true);
  const alicuotas = await alicuotasDe(empresaId, c);
  return { config, alicuotas };
}

/** Toda la información de un comprobante (estado ante la DIAN, CUFE, PDF, número). */
export async function infoMovimiento(empresaId: string, c: CredencialesTFactura, movimientoId: number) {
  return llamarTFactura<any>(empresaId, c, "ObtenerInfoMovimiento", { MovimientoId: movimientoId });
}

// ---------- Alícuotas (IVA e impoconsumo) ----------

export interface Alicuota {
  AlicuotaCodigo: string;
  AlicuotaPorcentaje: number;
  ImpuestoID?: number;
  Impuesto?: string; // "IVA" | "INC"
}

const alicuotasCache = new Map<string, { lista: Alicuota[]; hasta: number }>();

export async function alicuotasDe(empresaId: string, c: CredencialesTFactura): Promise<Alicuota[]> {
  const guardado = alicuotasCache.get(empresaId);
  if (guardado && guardado.hasta > Date.now()) return guardado.lista;
  const data = await llamarTFactura<any>(empresaId, c, "ListarAlicuotas");
  // TFactura responde, por ejemplo: { AlicuotaCodigo: "19", AlicuotaPorcentaje: 19, ImpuestoID: 743, ImpuestoNombre: "IVA" }.
  // El mismo porcentaje puede existir para IVA y para INC (impoconsumo), con distinto ImpuestoID.
  const lista: Alicuota[] = (Array.isArray(data) ? data : [])
    .map((a: any) => ({
      AlicuotaCodigo: String(a.AlicuotaCodigo ?? a.Codigo ?? ""),
      AlicuotaPorcentaje: Number(a.AlicuotaPorcentaje ?? a.Porcentaje),
      ImpuestoID: a.ImpuestoID != null ? Number(a.ImpuestoID) : undefined,
      Impuesto: a.ImpuestoNombre ?? undefined,
    }))
    .filter((a) => a.AlicuotaCodigo !== "" && Number.isFinite(a.AlicuotaPorcentaje));
  alicuotasCache.set(empresaId, { lista, hasta: Date.now() + 6 * 60 * 60_000 });
  return lista;
}

/** La alícuota con ese porcentaje. Si existe como IVA y como impoconsumo, se usa la de IVA. */
export function alicuotaPara(lista: Alicuota[], porcentaje: number): Alicuota | undefined {
  const mismas = lista.filter((a) => Math.abs(a.AlicuotaPorcentaje - porcentaje) < 0.001);
  return mismas.find((a) => /^iva$/i.test(a.Impuesto ?? "")) ?? mismas[0];
}

// ---------- Resultado de una factura ----------

// Estados de TFactura (ListarEstados): 1 Abierto, 2 Pendiente de validación, 3 Emitido, 4 No aplica,
// 5 Anulado, 6 Rechazado, 7 Aprobado, 8 Cerrado, 9 Pendiente de aprobación, 10 Esperando respuesta.
export type EstadoTF = "LISTO" | "VALIDANDO" | "RECHAZADO";
export function estadoDe(estadoId: number | null | undefined): EstadoTF {
  if (estadoId === 6 || estadoId === 5) return "RECHAZADO";
  if (estadoId === 1 || estadoId === 2 || estadoId === 9 || estadoId === 10) return "VALIDANDO";
  return "LISTO";
}

export interface ResultadoMovimiento {
  movimientoId: number | null;
  numero: string | null;
  cufe: string | null;
  urlPdf: string | null;
  total: number | null;
  estado: EstadoTF;
}

export function leerResultado(data: any): ResultadoMovimiento {
  // El número que ve el cliente: "Factura de venta POS POS-00000009" → "POS-00000009".
  const desdeDescripcion = typeof data?.Descripcion === "string" ? data.Descripcion.trim().split(/\s+/).pop() : null;
  const letra = data?.Letra && !/^no$/i.test(String(data.Letra)) ? String(data.Letra) : "";
  const numero =
    (desdeDescripcion && /\d/.test(desdeDescripcion) ? desdeDescripcion : null) ??
    (data?.Numero != null ? `${letra}${data.Numero}` : data?.NroFactura != null ? String(data.NroFactura) : null);
  return {
    movimientoId: data?.MovimientoId != null && Number(data.MovimientoId) > 0 ? Number(data.MovimientoId) : null,
    numero: numero || null,
    cufe: data?.CAE || data?.CUFE || data?.Cufe || null,
    urlPdf: (data?.UrlPDF || data?.UrlPdf || null)?.replace(/([^:])\/\/+/g, "$1/") ?? null,
    total: data?.Total != null ? Number(data.Total) : null,
    estado: estadoDe(data?.EstadoId != null ? Number(data.EstadoId) : null),
  };
}
