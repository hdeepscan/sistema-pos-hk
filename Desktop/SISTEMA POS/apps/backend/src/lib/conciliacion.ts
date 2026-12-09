// Conciliacion bancaria automatica.
//
// Cruza cada movimiento del extracto con las lineas contables de esa cuenta
// (y las de "Bancos - sin cuenta asignada") por capas:
//   1. Reglas: 4x1000, cuota de manejo, intereses... -> crea el asiento solo.
//   2. Mismo valor y fecha cercana (+ referencia si coincide).
//   3. Consignacion agrupada de datafono/pasarela: suma de ventas con tarjeta
//      de 1 a 4 dias antes, menos la comision.
//   4. Varias lineas que suman exacto el movimiento.
// Con confianza >= 90 se concilia solo; 60-89 queda como sugerencia de un clic.
import { createHash } from "node:crypto";
import { prisma } from "./prisma.js";
import { asegurarPlanCuentas, finDiaCO, sincronizarContabilidad, ymdCO } from "./contabilidad-auto.js";

const r2 = (n: number) => Math.round(n * 100) / 100;
const DIA = 86_400_000;

export function normalizar(t: string) {
  return t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

// Palabras con las que los bancos describen los abonos de datafonos y pasarelas.
export const PALABRAS_DATAFONO = [
  "REDEBAN",
  "CREDIBANCO",
  "BOLD",
  "WOMPI",
  "MERCADO PAGO",
  "MERCADOPAGO",
  "PAYU",
  "EPAYCO",
  "DATAFONO",
  "TARJETA",
  "TARJ",
  "VISA",
  "MASTERCARD",
  "ABONO POS",
  "VENTAS POS",
  "LIQUIDACION",
];

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const diaCorto = (ymd: string) => `${Number(ymd.slice(8, 10))} ${MESES[Number(ymd.slice(5, 7)) - 1]}`;

const esDatafono = (desc: string) => PALABRAS_DATAFONO.some((p) => desc.includes(p));

// ===== Reglas por defecto =====

export const REGLAS_SISTEMA = [
  { nombre: "4x1000 (GMF)", patron: "GMF|4X1000|4 X 1000|4XMIL|GRAVAMEN|IMPTO GOBIERNO|IMPUESTO GOBIERNO|IMP GOB", sentido: "CARGO", cuentaCodigo: "511595" },
  { nombre: "Cuota de manejo", patron: "CUOTA DE MANEJO|CUOTA MANEJO|CUOTA ADMON|CUOTA ADMINISTRACION|COMISION MANEJO", sentido: "CARGO", cuentaCodigo: "530505" },
  { nombre: "Comisión datáfono o pasarela", patron: "COMISION BOLD|COMISION WOMPI|COMISION REDEBAN|COMISION CREDIBANCO|COMISION MERCADO PAGO|COMISION PAYU|COMISION EPAYCO|COMISION DATAFONO|COMISION PASARELA|COMISION NEQUI|COMISION DAVIPLATA", sentido: "CARGO", cuentaCodigo: "530515" },
  { nombre: "Comisiones e IVA bancario", patron: "COMISION|COBRO SERVICIO|IVA COMISION|IVA COBRO|COSTO TRANSACCION|CARGO POR SERVICIO|CHEQUERA", sentido: "CARGO", cuentaCodigo: "530505" },
  { nombre: "Intereses ganados", patron: "INTERES|RENDIMIENTO|ABONO INTERESES|INTERESES AHORRO", sentido: "ABONO", cuentaCodigo: "421005" },
  { nombre: "Retención en la fuente", patron: "RETENCION|RETEFUENTE|RTE FTE|RETE FUENTE", sentido: "CARGO", cuentaCodigo: "135515" },
];

export async function asegurarReglas(empresaId: string) {
  const hay = await prisma.reglaConciliacion.findMany({ where: { empresaId, sistema: true }, select: { nombre: true } });
  const faltan = REGLAS_SISTEMA.filter((r) => !hay.some((h) => h.nombre === r.nombre));
  if (faltan.length) await prisma.reglaConciliacion.createMany({ data: faltan.map((r) => ({ ...r, empresaId, sistema: true })) });
}

// ===== Importar =====

export type FilaExtracto = { fecha: string; descripcion: string; referencia?: string | null; valor: number; saldo?: number | null };

export async function importarExtracto(
  empresaId: string,
  cuentaBancariaId: string,
  datos: { nombreArchivo: string; formato?: string | null; filas: FilaExtracto[]; saldoFinal?: number | null },
) {
  const vistos = new Map<string, number>();
  const filas = datos.filas
    .filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(f.fecha) && Number.isFinite(f.valor) && f.valor !== 0)
    .map((f) => {
      const descripcion = (f.descripcion || "").trim().slice(0, 300) || "Sin descripción";
      const base = `${f.fecha}|${r2(f.valor)}|${normalizar(descripcion)}|${f.referencia ?? ""}|${f.saldo ?? ""}`;
      // Dos lineas identicas en el mismo archivo (p. ej. dos 4x1000 iguales) son distintas.
      const n = (vistos.get(base) ?? 0) + 1;
      vistos.set(base, n);
      const huella = createHash("sha1").update(`${base}#${n}`).digest("hex").slice(0, 24);
      return {
        fecha: new Date(`${f.fecha}T12:00:00-05:00`),
        descripcion,
        referencia: f.referencia ? String(f.referencia).slice(0, 80) : null,
        valor: r2(f.valor),
        saldo: f.saldo == null || !Number.isFinite(f.saldo) ? null : r2(f.saldo),
        huella,
      };
    });
  if (!filas.length) throw new Error("El archivo no trae movimientos con fecha y valor");

  const fechas = filas.map((f) => f.fecha.getTime());
  const extracto = await prisma.extractoBancario.create({
    data: {
      empresaId,
      cuentaBancariaId,
      nombreArchivo: datos.nombreArchivo.slice(0, 200),
      formato: datos.formato ?? null,
      fechaDesde: new Date(Math.min(...fechas)),
      fechaHasta: new Date(Math.max(...fechas)),
      saldoFinal: datos.saldoFinal ?? null,
    },
  });
  const r = await prisma.movimientoBancario.createMany({
    data: filas.map((f) => ({ ...f, empresaId, cuentaBancariaId, extractoId: extracto.id })),
    skipDuplicates: true,
  });
  await prisma.extractoBancario.update({ where: { id: extracto.id }, data: { nuevos: r.count, repetidos: filas.length - r.count } });

  // Si el extracto empieza antes de la contabilidad, se trae la contabilidad hasta esa fecha.
  const emp = await prisma.empresa.findUnique({ where: { id: empresaId }, select: { contabilidadDesde: true } });
  const primero = new Date(Math.min(...fechas) - 5 * DIA);
  if (emp?.contabilidadDesde && primero < emp.contabilidadDesde) {
    await prisma.empresa.update({
      where: { id: empresaId },
      data: { contabilidadDesde: new Date(`${ymdCO(primero).slice(0, 7)}-01T00:00:00-05:00`) },
    });
  }
  return { extractoId: extracto.id, nuevos: r.count, repetidos: filas.length - r.count };
}

// ===== Motor =====

type Candidata = {
  id: string;
  neto: number; // efecto en el banco: debe - haber
  fecha: number;
  dia: string;
  medio: string | null;
  texto: string; // descripcion + referencia normalizadas
  enEstaCuenta: boolean;
};

export type Sugerencia = {
  lineaIds: string[];
  confianza: number;
  metodo: string;
  comision?: number;
  reglaId?: string;
  cuentaCodigo?: string;
  explicacion: string;
};

async function cuentasDelBanco(empresaId: string, cuentaBancariaId: string) {
  const plan = await asegurarPlanCuentas(empresaId);
  const bancoId = plan.porBanco.get(cuentaBancariaId);
  const sinCuentaId = plan.porCodigo.get("111095");
  if (!bancoId || !sinCuentaId) throw new Error("No encontré la cuenta contable del banco");
  return { plan, bancoId, sinCuentaId };
}

async function mesCerrado(cuentaBancariaId: string, fecha: Date) {
  const c = await prisma.cierreConciliacion.findUnique({
    where: { cuentaBancariaId_mes: { cuentaBancariaId, mes: ymdCO(fecha).slice(0, 7) } },
  });
  return !!c;
}

// Encuentra un subconjunto de valores que sume exacto el objetivo (hasta 6 piezas).
function subconjunto(cands: Candidata[], objetivo: number): Candidata[] | null {
  const lista = cands.slice(0, 16);
  const obj = Math.round(objetivo * 100);
  const vals = lista.map((c) => Math.round(c.neto * 100));
  const elegido: number[] = [];
  let resultado: number[] | null = null;
  let pasos = 0;
  const buscar = (i: number, resto: number) => {
    if (resultado || ++pasos > 60_000) return;
    if (resto === 0 && elegido.length >= 2) {
      resultado = [...elegido];
      return;
    }
    if (i >= vals.length || elegido.length >= 6) return;
    if (Math.sign(resto) === Math.sign(vals[i]) && Math.abs(vals[i]) <= Math.abs(resto)) {
      elegido.push(i);
      buscar(i + 1, resto - vals[i]);
      elegido.pop();
    }
    buscar(i + 1, resto);
  };
  buscar(0, obj);
  return resultado ? (resultado as number[]).map((i) => lista[i]) : null;
}

export async function conciliarAutomatico(empresaId: string, cuentaBancariaId: string) {
  await sincronizarContabilidad(empresaId, true);
  await asegurarReglas(empresaId);
  const { bancoId, sinCuentaId } = await cuentasDelBanco(empresaId, cuentaBancariaId);

  const movs = await prisma.movimientoBancario.findMany({
    where: { empresaId, cuentaBancariaId, estado: "PENDIENTE" },
    orderBy: { fecha: "asc" },
  });
  if (!movs.length) return { conciliados: 0, sugeridos: 0, sinPareja: 0 };

  const minF = new Date(movs[0].fecha.getTime() - 12 * DIA);
  const maxF = new Date(movs[movs.length - 1].fecha.getTime() + 4 * DIA);
  const lineas = await prisma.lineaAsiento.findMany({
    where: {
      cuentaId: { in: [bancoId, sinCuentaId] },
      conciliacion: null,
      asiento: { empresaId, estado: "CONTABILIZADO", fecha: { gte: minF, lte: maxF } },
    },
    select: {
      id: true,
      cuentaId: true,
      debe: true,
      haber: true,
      descripcion: true,
      asiento: { select: { fecha: true, descripcion: true, referencia: true, medio: true } },
    },
  });
  const cands: Candidata[] = lineas.map((l) => ({
    id: l.id,
    neto: r2(Number(l.debe) - Number(l.haber)),
    fecha: l.asiento.fecha.getTime(),
    dia: ymdCO(l.asiento.fecha),
    medio: l.asiento.medio,
    texto: normalizar(`${l.asiento.descripcion} ${l.asiento.referencia ?? ""} ${l.descripcion ?? ""}`),
    enEstaCuenta: l.cuentaId === bancoId,
  }));
  const reglas = await prisma.reglaConciliacion.findMany({ where: { empresaId, activa: true }, orderBy: [{ sistema: "asc" }, { usos: "desc" }] });

  // Calcula la mejor pareja de cada movimiento.
  const propuestas: { mov: (typeof movs)[number]; s: Sugerencia | null }[] = [];
  for (const m of movs) {
    const v = Number(m.valor);
    const desc = normalizar(`${m.descripcion} ${m.referencia ?? ""}`);
    const t = m.fecha.getTime();
    let mejor: Sugerencia | null = null;
    const proponer = (s: Sugerencia) => {
      if (!mejor || s.confianza > mejor.confianza) mejor = s;
    };

    // Capa 2: mismo valor, fecha cercana.
    const iguales = cands
      .filter((c) => Math.abs(c.neto - v) < 0.005 && Math.abs(c.fecha - t) <= 3.5 * DIA)
      .sort((a, b) => Math.abs(a.fecha - t) - Math.abs(b.fecha - t));
    if (iguales.length) {
      const c = iguales[0];
      const dias = Math.round(Math.abs(c.fecha - t) / DIA);
      let conf = dias <= 1 ? 85 : 72 - dias * 3;
      if (iguales.length === 1) conf += 8;
      else if (Math.abs(iguales[1].fecha - t) === Math.abs(c.fecha - t)) conf -= 15;
      const refs = (c.texto.match(/V-\d+|\b\d{4,}\b/g) ?? []).map((x) => x.replace("V-", ""));
      if (refs.some((r) => desc.includes(r))) conf += 12;
      if (c.enEstaCuenta) conf += 3;
      proponer({
        lineaIds: [c.id],
        confianza: Math.min(99, conf),
        metodo: "VALOR",
        explicacion: dias === 0 ? "Mismo valor, mismo día" : `Mismo valor, ${dias} día(s) de diferencia`,
      });
    }

    // Capa 1: reglas (4x1000, cuota de manejo, intereses...). Gana la regla
    // cuya palabra coincide más larga ("COMISION BOLD" antes que "COMISION");
    // las reglas propias de la empresa ganan a las de CENTRALA.
    let regla: { r: (typeof reglas)[number]; largo: number } | null = null;
    for (const r of reglas) {
      if (r.sentido === "CARGO" && v > 0) continue;
      if (r.sentido === "ABONO" && v < 0) continue;
      const palabras = r.patron.split("|").map((p) => normalizar(p)).filter(Boolean);
      const largo = Math.max(0, ...palabras.filter((p) => desc.includes(p)).map((p) => p.length + (r.sistema ? 0 : 1000)));
      if (largo > 0 && (!regla || largo > regla.largo)) regla = { r, largo };
    }
    const igualCerca = iguales.some((c) => Math.abs(c.fecha - t) <= 2.5 * DIA);
    if (regla && !igualCerca) {
      // Si ya hay una linea con el mismo valor cerca (p. ej. el gasto ya se registró), gana esa: no se duplica.
      proponer({ lineaIds: [], confianza: 95, metodo: "REGLA", reglaId: regla.r.id, cuentaCodigo: regla.r.cuentaCodigo, explicacion: `Regla: ${regla.r.nombre}` });
    }

    // Capa 3: consignacion agrupada de datafono (ventas con tarjeta menos comision).
    if (v > 0) {
      const tarjetas = cands.filter((c) => c.neto > 0 && c.medio === "TARJETA" && c.fecha <= t + DIA / 2 && c.fecha >= t - 5 * DIA);
      const dias = [...new Set(tarjetas.map((c) => c.dia))].sort();
      const palabra = esDatafono(desc);
      for (let i = 0; i < dias.length; i++) {
        for (let j = i; j < dias.length && j < i + 4; j++) {
          const grupo = tarjetas.filter((c) => c.dia >= dias[i] && c.dia <= dias[j]);
          if (grupo.length < 2 && !palabra) continue;
          const suma = r2(grupo.reduce((s, c) => s + c.neto, 0));
          const comision = r2(suma - v);
          if (comision < 0 || comision > suma * 0.07) continue;
          let conf = comision === 0 ? 82 : 68;
          if (palabra) conf += 14;
          if (i === j) conf += 3;
          proponer({
            lineaIds: grupo.map((c) => c.id),
            confianza: Math.min(89, conf), // con comision siempre lo confirma una persona
            metodo: "DATAFONO",
            comision,
            explicacion:
              `${grupo.length} venta(s) con tarjeta del ${diaCorto(dias[i])}${j > i ? ` al ${diaCorto(dias[j])}` : ""}` +
              (comision > 0 ? ` menos comisión de $${Math.round(comision).toLocaleString("es-CO")} (${((comision / suma) * 100).toFixed(1)}%)` : ""),
          });
        }
      }
    }

    // Capa 4: varias lineas que suman exacto.
    if (!mejor || (mejor as Sugerencia).confianza < 80) {
      const cerca = cands
        .filter((c) => Math.sign(c.neto) === Math.sign(v) && Math.abs(c.fecha - t) <= 3.5 * DIA)
        .sort((a, b) => Math.abs(a.fecha - t) - Math.abs(b.fecha - t));
      const sub = subconjunto(cerca, v);
      if (sub) {
        proponer({
          lineaIds: sub.map((c) => c.id),
          confianza: esDatafono(desc) ? 82 : 74,
          metodo: "SUMA",
          explicacion: `${sub.length} movimientos que suman exacto`,
        });
      }
    }
    propuestas.push({ mov: m, s: mejor });
  }

  // Asigna primero las parejas mas seguras; una linea solo se usa una vez.
  propuestas.sort((a, b) => (b.s?.confianza ?? 0) - (a.s?.confianza ?? 0));
  const usadas = new Set<string>();
  let conciliados = 0;
  let sugeridos = 0;
  let sinPareja = 0;
  for (const { mov, s } of propuestas) {
    const libre = s && s.lineaIds.every((id) => !usadas.has(id));
    if (!s || !libre || s.confianza < 60) {
      if (mov.sugerencia) await prisma.movimientoBancario.update({ where: { id: mov.id }, data: { sugerencia: null } });
      sinPareja++;
      continue;
    }
    s.lineaIds.forEach((id) => usadas.add(id));
    if (s.confianza >= 90 && !(await mesCerrado(cuentaBancariaId, mov.fecha))) {
      try {
        await aplicarSugerencia(empresaId, mov.id, s, "AUTO");
        conciliados++;
        continue;
      } catch {
        /* si algo cambio en el camino, queda como sugerencia */
      }
    }
    await prisma.movimientoBancario.update({ where: { id: mov.id }, data: { sugerencia: JSON.stringify(s), confianza: s.confianza } });
    sugeridos++;
  }
  return { conciliados, sugeridos, sinPareja };
}

// ===== Aplicar =====

export async function aplicarSugerencia(empresaId: string, movimientoId: string, s: Sugerencia, metodo: string) {
  if (s.metodo === "REGLA" && s.cuentaCodigo) {
    await crearDesdeMovimiento(empresaId, movimientoId, { cuentaCodigo: s.cuentaCodigo, metodo, confianza: s.confianza });
    if (s.reglaId) await prisma.reglaConciliacion.update({ where: { id: s.reglaId }, data: { usos: { increment: 1 } } }).catch(() => {});
    return;
  }
  await conciliarConLineas(empresaId, movimientoId, s.lineaIds, {
    metodo,
    confianza: s.confianza,
    cuentaDiferencia: s.comision ? "530515" : undefined,
  });
}

async function cargarMovimiento(empresaId: string, movimientoId: string) {
  const mov = await prisma.movimientoBancario.findFirst({ where: { id: movimientoId, empresaId } });
  if (!mov) throw new Error("Movimiento no encontrado");
  if (mov.estado !== "PENDIENTE") throw new Error("Este movimiento ya no está pendiente");
  if (await mesCerrado(mov.cuentaBancariaId, mov.fecha)) throw new Error("Ese mes ya está cerrado para esta cuenta");
  return mov;
}

// Une un movimiento del banco con lineas contables. Si no suman exacto, la
// diferencia se lleva a cuentaDiferencia (p. ej. comision del datafono).
export async function conciliarConLineas(
  empresaId: string,
  movimientoId: string,
  lineaIds: string[],
  opts: { metodo: string; confianza?: number; cuentaDiferencia?: string },
) {
  const mov = await cargarMovimiento(empresaId, movimientoId);
  const { plan, bancoId, sinCuentaId } = await cuentasDelBanco(empresaId, mov.cuentaBancariaId);
  const ids = [...new Set(lineaIds)];
  if (!ids.length) throw new Error("Elige al menos un movimiento de CENTRALA");
  const lineas = await prisma.lineaAsiento.findMany({
    where: { id: { in: ids }, cuentaId: { in: [bancoId, sinCuentaId] }, conciliacion: null, asiento: { empresaId } },
  });
  if (lineas.length !== ids.length) throw new Error("Algún movimiento de CENTRALA ya fue conciliado o no es de esta cuenta");

  const v = Number(mov.valor);
  const neto = r2(lineas.reduce((s, l) => s + Number(l.debe) - Number(l.haber), 0));
  const dif = r2(v - neto);
  let cuentaDifId: string | undefined;
  if (Math.abs(dif) >= 0.01) {
    if (!opts.cuentaDiferencia) throw new Error(`No suman igual: hay una diferencia de $${Math.round(Math.abs(dif)).toLocaleString("es-CO")}`);
    cuentaDifId = plan.porCodigo.get(opts.cuentaDiferencia);
    if (!cuentaDifId) throw new Error("La cuenta de la diferencia no existe");
  }

  await prisma.$transaction(async (tx) => {
    // Lo que estaba en "sin cuenta asignada" pasa a esta cuenta bancaria.
    await tx.lineaAsiento.updateMany({ where: { id: { in: ids }, cuentaId: sinCuentaId }, data: { cuentaId: bancoId } });
    const enlazar = [...ids];
    if (cuentaDifId) {
      const abs = Math.abs(dif);
      const esComision = opts.cuentaDiferencia === "530515";
      const a = await tx.asientoContable.create({
        data: {
          empresaId,
          fecha: mov.fecha,
          descripcion: `${esComision ? "Comisión" : "Diferencia"} · ${mov.descripcion}`.slice(0, 200),
          referencia: mov.referencia,
          estado: "CONTABILIZADO",
          contabilizadoEn: new Date(),
          origen: "CONCILIACION",
          origenId: mov.id,
          totalDebe: abs,
          totalHaber: abs,
          lineas: {
            create:
              dif < 0
                ? [
                    { cuentaId: cuentaDifId, debe: abs, haber: 0, orden: 0 },
                    { cuentaId: bancoId, debe: 0, haber: abs, orden: 1 },
                  ]
                : [
                    { cuentaId: bancoId, debe: abs, haber: 0, orden: 0 },
                    { cuentaId: cuentaDifId, debe: 0, haber: abs, orden: 1 },
                  ],
          },
        },
        include: { lineas: true },
      });
      enlazar.push(a.lineas.find((l) => l.cuentaId === bancoId)!.id);
    }
    await tx.conciliacionLinea.createMany({ data: enlazar.map((lineaId) => ({ movimientoId: mov.id, lineaId })) });
    await tx.movimientoBancario.update({
      where: { id: mov.id },
      data: { estado: "CONCILIADO", metodo: opts.metodo, confianza: opts.confianza ?? null, conciliadoEn: new Date(), sugerencia: null },
    });
  });
}

// Crea el asiento que falta en CENTRALA a partir del movimiento del banco
// (4x1000, cuota de manejo, intereses, pago a proveedor, traslado...).
export async function crearDesdeMovimiento(
  empresaId: string,
  movimientoId: string,
  opts: { cuentaCodigo?: string; cuentaId?: string; descripcion?: string; metodo: string; confianza?: number },
) {
  const mov = await cargarMovimiento(empresaId, movimientoId);
  const { plan, bancoId } = await cuentasDelBanco(empresaId, mov.cuentaBancariaId);
  let contraId = opts.cuentaId;
  if (contraId) {
    const ok = await prisma.cuentaContable.findFirst({ where: { id: contraId, empresaId } });
    if (!ok) throw new Error("La cuenta no existe");
  } else if (opts.cuentaCodigo) contraId = plan.porCodigo.get(opts.cuentaCodigo);
  if (!contraId) throw new Error("Elige a qué cuenta va");
  if (contraId === bancoId) throw new Error("Elige una cuenta distinta a la del mismo banco");

  const v = Number(mov.valor);
  const abs = Math.abs(v);
  await prisma.$transaction(async (tx) => {
    const a = await tx.asientoContable.create({
      data: {
        empresaId,
        fecha: mov.fecha,
        descripcion: (opts.descripcion?.trim() || mov.descripcion).slice(0, 200),
        referencia: mov.referencia,
        estado: "CONTABILIZADO",
        contabilizadoEn: new Date(),
        origen: "MOVIMIENTO_BANCO",
        origenId: mov.id,
        totalDebe: abs,
        totalHaber: abs,
        lineas: {
          create:
            v > 0
              ? [
                  { cuentaId: bancoId, debe: abs, haber: 0, orden: 0 },
                  { cuentaId: contraId!, debe: 0, haber: abs, orden: 1 },
                ]
              : [
                  { cuentaId: contraId!, debe: abs, haber: 0, orden: 0 },
                  { cuentaId: bancoId, debe: 0, haber: abs, orden: 1 },
                ],
        },
      },
      include: { lineas: true },
    });
    await tx.conciliacionLinea.create({ data: { movimientoId: mov.id, lineaId: a.lineas.find((l) => l.cuentaId === bancoId)!.id } });
    await tx.movimientoBancario.update({
      where: { id: mov.id },
      data: { estado: "CONCILIADO", metodo: opts.metodo, confianza: opts.confianza ?? null, conciliadoEn: new Date(), sugerencia: null },
    });
  });
}

export async function deshacerConciliacion(empresaId: string, movimientoId: string) {
  const mov = await prisma.movimientoBancario.findFirst({ where: { id: movimientoId, empresaId } });
  if (!mov) throw new Error("Movimiento no encontrado");
  if (await mesCerrado(mov.cuentaBancariaId, mov.fecha)) throw new Error("Ese mes ya está cerrado para esta cuenta");
  await prisma.$transaction([
    prisma.conciliacionLinea.deleteMany({ where: { movimientoId } }),
    prisma.asientoContable.deleteMany({ where: { empresaId, origen: { in: ["CONCILIACION", "MOVIMIENTO_BANCO"] }, origenId: movimientoId } }),
    prisma.movimientoBancario.update({
      where: { id: movimientoId },
      data: { estado: "PENDIENTE", metodo: null, confianza: null, conciliadoEn: null, sugerencia: null },
    }),
  ]);
}

// ===== Reporte de conciliacion de un mes =====

export async function reporteConciliacion(empresaId: string, cuentaBancariaId: string, mes: string, saldoExtractoManual?: number | null) {
  const { bancoId } = await cuentasDelBanco(empresaId, cuentaBancariaId);
  const [y, m] = mes.split("-").map(Number);
  const ultimoDia = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const fin = finDiaCO(`${mes}-${String(ultimoDia).padStart(2, "0")}`);

  const libros = await prisma.lineaAsiento.aggregate({
    where: { cuentaId: bancoId, asiento: { empresaId, estado: "CONTABILIZADO", fecha: { lte: fin } } },
    _sum: { debe: true, haber: true },
  });
  const saldoLibros = r2(Number(libros._sum.debe ?? 0) - Number(libros._sum.haber ?? 0));

  const ultimo = await prisma.movimientoBancario.findFirst({
    where: { cuentaBancariaId, fecha: { lte: fin }, saldo: { not: null } },
    orderBy: [{ fecha: "desc" }, { creadoEn: "desc" }],
  });
  const extracto = await prisma.extractoBancario.findFirst({
    where: { cuentaBancariaId, saldoFinal: { not: null }, fechaHasta: { lte: fin } },
    orderBy: { fechaHasta: "desc" },
  });
  // Si el banco no trae saldo: saldo inicial + suma de movimientos hasta el corte.
  const suma = await prisma.movimientoBancario.aggregate({ where: { cuentaBancariaId, fecha: { lte: fin } }, _sum: { valor: true } });
  const banco = await prisma.cuentaBancaria.findUnique({ where: { id: cuentaBancariaId } });
  let saldoExtracto: number;
  let fuenteSaldo: string;
  if (saldoExtractoManual != null && Number.isFinite(saldoExtractoManual)) {
    saldoExtracto = r2(saldoExtractoManual);
    fuenteSaldo = "escrito a mano";
  } else if (extracto?.saldoFinal != null && (!ultimo || extracto.fechaHasta! >= ultimo.fecha)) {
    saldoExtracto = r2(Number(extracto.saldoFinal));
    fuenteSaldo = "saldo final del extracto";
  } else if (ultimo?.saldo != null) {
    saldoExtracto = r2(Number(ultimo.saldo));
    fuenteSaldo = "columna de saldo del extracto";
  } else {
    saldoExtracto = r2(Number(banco?.saldoInicial ?? 0) + Number(suma._sum.valor ?? 0));
    fuenteSaldo = "saldo inicial + movimientos cargados";
  }

  const pendLibros = await prisma.lineaAsiento.findMany({
    where: { cuentaId: bancoId, conciliacion: null, asiento: { empresaId, estado: "CONTABILIZADO", fecha: { lte: fin }, origen: { not: "SALDO_BANCO" } } },
    include: { asiento: { select: { fecha: true, descripcion: true, referencia: true } } },
    orderBy: { asiento: { fecha: "asc" } },
    take: 500,
  });
  const pendBanco = await prisma.movimientoBancario.findMany({
    where: { cuentaBancariaId, estado: { in: ["PENDIENTE", "IGNORADO"] }, fecha: { lte: fin } },
    orderBy: { fecha: "asc" },
    take: 500,
  });
  const fila = (fecha: Date, descripcion: string, valor: number) => ({ fecha: ymdCO(fecha), descripcion, valor: r2(valor) });
  const depositosTransito = pendLibros.filter((l) => Number(l.debe) > 0).map((l) => fila(l.asiento.fecha, l.asiento.descripcion, Number(l.debe)));
  const pagosPendientes = pendLibros.filter((l) => Number(l.haber) > 0).map((l) => fila(l.asiento.fecha, l.asiento.descripcion, Number(l.haber)));
  const abonosNoRegistrados = pendBanco.filter((m) => Number(m.valor) > 0).map((m) => fila(m.fecha, m.descripcion, Number(m.valor)));
  const cargosNoRegistrados = pendBanco.filter((m) => Number(m.valor) < 0).map((m) => fila(m.fecha, m.descripcion, -Number(m.valor)));
  const sum = (a: { valor: number }[]) => r2(a.reduce((s, x) => s + x.valor, 0));

  const extractoAjustado = r2(saldoExtracto + sum(depositosTransito) - sum(pagosPendientes));
  const librosAjustado = r2(saldoLibros + sum(abonosNoRegistrados) - sum(cargosNoRegistrados));
  // El saldo inicial de la cuenta en CENTRALA ya esta en libros; si el banco no trae saldo, tambien lo sumamos arriba.
  const cierre = await prisma.cierreConciliacion.findUnique({ where: { cuentaBancariaId_mes: { cuentaBancariaId, mes } } });
  return {
    mes,
    corte: ymdCO(fin),
    saldoExtracto,
    fuenteSaldo,
    saldoLibros,
    depositosTransito,
    pagosPendientes,
    abonosNoRegistrados,
    cargosNoRegistrados,
    extractoAjustado,
    librosAjustado,
    diferencia: r2(extractoAjustado - librosAjustado),
    cerrado: cierre ? { fecha: cierre.creadoEn, diferencia: Number(cierre.diferencia) } : null,
  };
}

export type ReporteConciliacion = Awaited<ReturnType<typeof reporteConciliacion>>;
