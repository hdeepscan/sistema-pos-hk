// Lector de extractos bancarios y reportes de datáfonos/pasarelas (Excel o CSV).
// Detecta solo dónde está el encabezado y qué columna es cada cosa; si no
// acierta, la persona elige las columnas a mano.
import * as XLSX from "xlsx";

export type TipoFormato = "banco" | "billetera" | "datafono" | "pasarela";
export interface Formato {
  id: string;
  nombre: string;
  tipo: TipoFormato;
  pista: string;
}

// Los más usados en Colombia. La detección es la misma para todos; el formato
// sirve de etiqueta y para nombrar las comisiones de datáfonos y pasarelas.
export const FORMATOS: Formato[] = [
  { id: "auto", nombre: "Detectar solo", tipo: "banco", pista: "CENTRALA busca las columnas por su nombre." },
  { id: "bancolombia", nombre: "Bancolombia", tipo: "banco", pista: "Sucursal Virtual → Saldos y movimientos → Descargar (Excel o CSV)." },
  { id: "davivienda", nombre: "Davivienda", tipo: "banco", pista: "Portal Empresarial o Personas → Movimientos → Exportar a Excel." },
  { id: "bbva", nombre: "BBVA", tipo: "banco", pista: "BBVA Net → Cuentas → Movimientos → Descargar Excel." },
  { id: "bogota", nombre: "Banco de Bogotá", tipo: "banco", pista: "Banca Virtual → Movimientos → Exportar." },
  { id: "occidente", nombre: "Banco de Occidente", tipo: "banco", pista: "Banca en línea → Consulta de movimientos → Excel." },
  { id: "popular", nombre: "Banco Popular", tipo: "banco", pista: "Portal transaccional → Movimientos → Descargar." },
  { id: "avvillas", nombre: "Banco AV Villas", tipo: "banco", pista: "AV Villas en línea → Movimientos → Exportar." },
  { id: "colpatria", nombre: "Scotiabank Colpatria", tipo: "banco", pista: "Banca virtual → Movimientos → Descargar Excel." },
  { id: "itau", nombre: "Itaú", tipo: "banco", pista: "Banca en línea → Extractos y movimientos → Excel." },
  { id: "cajasocial", nombre: "Banco Caja Social", tipo: "banco", pista: "Banca virtual → Movimientos → Descargar." },
  { id: "agrario", nombre: "Banco Agrario", tipo: "banco", pista: "Banca virtual → Movimientos → Exportar." },
  { id: "falabella", nombre: "Banco Falabella", tipo: "banco", pista: "Banca en línea → Movimientos → Descargar." },
  { id: "nequi", nombre: "Nequi (Negocios)", tipo: "billetera", pista: "App o web Nequi Negocios → Movimientos → Descargar." },
  { id: "daviplata", nombre: "Daviplata", tipo: "billetera", pista: "Daviplata → Movimientos → Descargar." },
  { id: "redeban", nombre: "Redeban", tipo: "datafono", pista: "Portal de comercios Redeban → Consultas → Ventas / abonos → Excel." },
  { id: "credibanco", nombre: "Credibanco", tipo: "datafono", pista: "Portal de comercios Credibanco → Reportes de ventas → Excel." },
  { id: "bold", nombre: "Bold", tipo: "datafono", pista: "Panel de Bold → Ventas o Depósitos → Descargar reporte." },
  { id: "wompi", nombre: "Wompi", tipo: "pasarela", pista: "Dashboard de Wompi → Transacciones → Exportar." },
  { id: "mercadopago", nombre: "Mercado Pago", tipo: "pasarela", pista: "Mercado Pago → Actividad → Descargar reporte." },
  { id: "payu", nombre: "PayU", tipo: "pasarela", pista: "Panel de PayU → Reportes → Ventas → Exportar." },
  { id: "epayco", nombre: "ePayco", tipo: "pasarela", pista: "Dashboard ePayco → Transacciones → Exportar." },
  { id: "otro", nombre: "Otro banco o pasarela", tipo: "banco", pista: "Cualquier Excel o CSV con fecha, descripción y valor." },
];

export interface Mapeo {
  fecha: number;
  descripcion: number;
  referencia: number;
  valor: number;
  debito: number;
  credito: number;
  saldo: number;
  comision: number;
  invertir: boolean;
}

export const MAPEO_VACIO: Mapeo = { fecha: -1, descripcion: -1, referencia: -1, valor: -1, debito: -1, credito: -1, saldo: -1, comision: -1, invertir: false };

export interface Hoja {
  encabezados: string[];
  filas: unknown[][];
  filaEncabezado: number; // -1 si el archivo no trae encabezado
}

export interface FilaLeida {
  fecha: string;
  descripcion: string;
  referencia: string | null;
  valor: number;
  saldo: number | null;
}

const norm = (s: unknown) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

// ---------- Números y fechas colombianos ----------

export function aNumero(x: unknown): number | null {
  if (typeof x === "number") return Number.isFinite(x) ? x : null;
  let s = String(x ?? "").trim();
  if (!s) return null;
  let negativo = false;
  if (/^\(.*\)$/.test(s)) {
    negativo = true;
    s = s.slice(1, -1);
  }
  if (/-\s*$/.test(s)) {
    negativo = true;
    s = s.replace(/-\s*$/, "");
  }
  s = s.replace(/[$\sCOPcop]/g, "");
  if (s.startsWith("-")) {
    negativo = !negativo;
    s = s.slice(1);
  } else if (s.startsWith("+")) s = s.slice(1);
  if (!/^[\d.,]+$/.test(s)) return null;
  const ultPunto = s.lastIndexOf(".");
  const ultComa = s.lastIndexOf(",");
  if (ultPunto >= 0 && ultComa >= 0) {
    // El que va de último es el decimal.
    if (ultComa > ultPunto) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (ultComa >= 0) {
    s = /,\d{1,2}$/.test(s) && (s.match(/,/g) ?? []).length === 1 ? s.replace(",", ".") : s.replace(/,/g, "");
  } else if (ultPunto >= 0) {
    const puntos = (s.match(/\./g) ?? []).length;
    if (puntos > 1 || /\.\d{3}$/.test(s)) s = s.replace(/\./g, "");
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return negativo ? -n : n;
}

const MESES: Record<string, number> = {
  ene: 1, jan: 1, feb: 2, mar: 3, abr: 4, apr: 4, may: 5, jun: 6, jul: 7, ago: 8, aug: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12, dec: 12,
};
const dos = (n: number) => String(n).padStart(2, "0");
const valida = (y: number, m: number, d: number) => y > 1990 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31;

export function aFecha(x: unknown): string | null {
  if (x instanceof Date && !isNaN(x.getTime())) {
    return `${x.getFullYear()}-${dos(x.getMonth() + 1)}-${dos(x.getDate())}`;
  }
  if (typeof x === "number" && x > 20000 && x < 80000) {
    // Número de serie de Excel.
    const d = XLSX.SSF.parse_date_code(x);
    return d ? `${d.y}-${dos(d.m)}-${dos(d.d)}` : null;
  }
  const s = norm(x).replace(/\s+/g, " ");
  if (!s) return null;
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m && valida(+m[1], +m[2], +m[3])) return `${m[1]}-${dos(+m[2])}-${dos(+m[3])}`;
  m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m && valida(+m[1], +m[2], +m[3])) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) {
    let a = +m[1];
    let b = +m[2];
    let y = +m[3];
    if (y < 100) y += 2000;
    // En Colombia va día/mes; si el segundo pasa de 12, venía mes/día.
    if (b > 12 && a <= 12) [a, b] = [b, a];
    if (valida(y, b, a)) return `${y}-${dos(b)}-${dos(a)}`;
  }
  m = s.match(/^(\d{1,2})[-/ .]?([a-z]{3})[a-z]*\.?[-/ .,]*(\d{2,4})/);
  if (m && MESES[m[2]]) {
    let y = +m[3];
    if (y < 100) y += 2000;
    if (valida(y, MESES[m[2]], +m[1])) return `${y}-${dos(MESES[m[2]])}-${dos(+m[1])}`;
  }
  return null;
}

// ---------- Leer el archivo ----------

export async function leerArchivo(archivo: File): Promise<Hoja> {
  const buf = await archivo.arrayBuffer();
  let libro: XLSX.WorkBook;
  if (/\.(csv|txt)$/i.test(archivo.name)) {
    // CSV: se respeta el texto (UTF-8 o Latin-1) y se deja que xlsx adivine el separador.
    let texto = new TextDecoder("utf-8").decode(buf);
    if (texto.includes("�")) texto = new TextDecoder("latin1").decode(buf);
    const sep = (texto.split(/\r?\n/).slice(0, 5).join("\n").match(/;/g) ?? []).length > (texto.split(/\r?\n/).slice(0, 5).join("\n").match(/,/g) ?? []).length ? ";" : ",";
    libro = XLSX.read(texto, { type: "string", raw: true, FS: sep } as XLSX.ParsingOptions);
  } else {
    libro = XLSX.read(buf, { type: "array", cellDates: true });
  }
  // La hoja con más filas útiles.
  let mejor: unknown[][] = [];
  for (const nombre of libro.SheetNames) {
    const filas = XLSX.utils.sheet_to_json<unknown[]>(libro.Sheets[nombre], { header: 1, raw: true, defval: "" });
    if (filas.length > mejor.length) mejor = filas;
  }
  const filas = mejor.filter((f) => Array.isArray(f) && f.some((c) => String(c ?? "").trim() !== ""));
  const filaEncabezado = buscarEncabezado(filas);
  if (filaEncabezado >= 0) {
    const encabezados = (filas[filaEncabezado] as unknown[]).map((c, i) => String(c ?? "").trim() || `Columna ${i + 1}`);
    return { encabezados, filas: filas.slice(filaEncabezado + 1), filaEncabezado };
  }
  const ancho = Math.max(0, ...filas.slice(0, 50).map((f) => f.length));
  return { encabezados: Array.from({ length: ancho }, (_, i) => `Columna ${i + 1}`), filas, filaEncabezado: -1 };
}

const CLAVES: Record<keyof Omit<Mapeo, "invertir">, RegExp> = {
  fecha: /^fecha|fecha (de )?(la )?(transac|operac|movim)|^date|^dia$/,
  descripcion: /descrip|concepto|detalle|transacc|narrat|observ|^movimiento|tipo de mov|comercio|^nombre/,
  referencia: /refer|dcto|^doc|documento|comprobante|^id|autoriz|aprobac|numero|nro|^no\.?$|recibo/,
  valor: /^valor$|^valor (de la )?(transac|operac|movim|bruto|venta|total)|^monto|^importe|^total$|amount|valor neto|^neto/,
  debito: /debito|^cargo|retiro|salida|egreso|^debe$|debitos/,
  credito: /credito|^abono|deposito|entrada|ingreso|^haber$|creditos|consignac/,
  saldo: /saldo|balance/,
  comision: /comisi|^fee|tarifa/,
};

function buscarEncabezado(filas: unknown[][]): number {
  let mejor = -1;
  let puntos = 1;
  filas.slice(0, 40).forEach((f, i) => {
    let p = 0;
    for (const c of f) {
      const t = norm(c);
      if (!t || t.length > 40) continue;
      if (Object.values(CLAVES).some((r) => r.test(t))) p++;
    }
    if (p > puntos) {
      puntos = p;
      mejor = i;
    }
  });
  return mejor;
}

// Sugiere qué columna es cada cosa (por nombre o, sin encabezado, por contenido).
export function detectarMapeo(hoja: Hoja): Mapeo {
  const m: Mapeo = { ...MAPEO_VACIO };
  const usados = new Set<number>();
  const nombres = hoja.encabezados.map(norm);
  const orden: (keyof typeof CLAVES)[] = ["fecha", "saldo", "comision", "debito", "credito", "valor", "referencia", "descripcion"];
  if (hoja.filaEncabezado >= 0) {
    for (const k of orden) {
      const i = nombres.findIndex((n, idx) => !usados.has(idx) && CLAVES[k].test(n));
      if (i >= 0) {
        m[k] = i;
        usados.add(i);
      }
    }
    // Si hay débito y crédito, no hace falta "valor".
    if (m.debito >= 0 && m.credito >= 0 && m.valor >= 0 && !/^valor$|monto|importe/.test(nombres[m.valor])) m.valor = -1;
  }
  // Lo que falte se deduce del contenido de las primeras filas.
  const muestra = hoja.filas.slice(0, 60);
  const ancho = hoja.encabezados.length;
  const tipo = (i: number) => {
    let f = 0;
    let n = 0;
    let t = 0;
    let largo = 0;
    for (const fila of muestra) {
      const c = fila[i];
      if (c === "" || c == null) continue;
      if (aFecha(c)) f++;
      else if (aNumero(c) != null) n++;
      else {
        t++;
        largo += String(c).length;
      }
    }
    return { f, n, t, largo };
  };
  const tipos = Array.from({ length: ancho }, (_, i) => tipo(i));
  if (m.fecha < 0) {
    const i = tipos.findIndex((x, idx) => !usados.has(idx) && x.f > muestra.length * 0.6);
    if (i >= 0) (m.fecha = i), usados.add(i);
  }
  if (m.descripcion < 0) {
    let mejor = -1;
    tipos.forEach((x, idx) => {
      if (!usados.has(idx) && x.t > 0 && (mejor < 0 || x.largo > tipos[mejor].largo)) mejor = idx;
    });
    if (mejor >= 0) (m.descripcion = mejor), usados.add(mejor);
  }
  if (m.valor < 0 && (m.debito < 0 || m.credito < 0)) {
    // Sin encabezado: la columna numérica con signos mezclados suele ser el valor.
    const numericas = tipos.map((x, idx) => ({ x, idx })).filter(({ x, idx }) => !usados.has(idx) && x.n > muestra.length * 0.6);
    const conSigno = numericas.find(({ idx }) => muestra.some((f) => (aNumero(f[idx]) ?? 0) < 0));
    const elegido = conSigno ?? numericas[0];
    if (elegido) (m.valor = elegido.idx), usados.add(elegido.idx);
  }
  return m;
}

// Convierte las filas con el mapeo elegido. Las comisiones (datáfonos y
// pasarelas) salen como un movimiento aparte, negativo.
export function convertir(hoja: Hoja, m: Mapeo, nombreFormato?: string): { filas: FilaLeida[]; descartadas: number } {
  const filas: FilaLeida[] = [];
  let descartadas = 0;
  const celda = (f: unknown[], i: number) => (i >= 0 ? f[i] : undefined);
  for (const f of hoja.filas) {
    const fecha = aFecha(celda(f, m.fecha));
    let valor: number | null = null;
    if (m.valor >= 0) valor = aNumero(celda(f, m.valor));
    if (valor == null || valor === 0) {
      const deb = m.debito >= 0 ? Math.abs(aNumero(celda(f, m.debito)) ?? 0) : 0;
      const cre = m.credito >= 0 ? Math.abs(aNumero(celda(f, m.credito)) ?? 0) : 0;
      if (deb || cre) valor = cre - deb;
    }
    if (!fecha || valor == null || valor === 0) {
      descartadas++;
      continue;
    }
    if (m.invertir) valor = -valor;
    const descripcion = String(celda(f, m.descripcion) ?? "").trim() || "Sin descripción";
    const refCrudo = celda(f, m.referencia);
    const referencia = refCrudo == null || String(refCrudo).trim() === "" ? null : String(refCrudo).trim();
    const saldo = m.saldo >= 0 ? aNumero(celda(f, m.saldo)) : null;
    filas.push({ fecha, descripcion, referencia, valor: Math.round(valor * 100) / 100, saldo });
    if (m.comision >= 0) {
      const com = Math.abs(aNumero(celda(f, m.comision)) ?? 0);
      if (com > 0) {
        filas.push({
          fecha,
          descripcion: `Comision ${nombreFormato ?? "datafono"}${referencia ? ` ${referencia}` : ""}`,
          referencia,
          valor: -Math.round(com * 100) / 100,
          saldo: null,
        });
      }
    }
  }
  return { filas, descartadas };
}
