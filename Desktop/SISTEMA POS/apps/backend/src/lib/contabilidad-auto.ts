// Contabilidad automatica de CENTRALA.
//
// Los asientos salen solos de las operaciones (ventas, devoluciones, gastos,
// compras, abonos, creditos, cierres de caja). En vez de engancharse en cada
// ruta, se "sincroniza": se calcula el asiento que deberia tener cada operacion
// y se crea, actualiza o borra el asiento automatico guardado. Es idempotente:
// correrla dos veces no duplica nada (unico por empresa + origen + origenId).
//
// Los asientos que ya estan conciliados con el banco no se tocan.
import { createHash } from "node:crypto";
import type { TipoCuentaContable } from "@prisma/client";
import { prisma } from "./prisma.js";

// ===== Plan de cuentas basico (PUC Colombia, decreto 2650 simplificado) =====

type CuentaPUC = { codigo: string; nombre: string; tipo: TipoCuentaContable };

export const PUC_BASICO: CuentaPUC[] = [
  { codigo: "110505", nombre: "Caja general", tipo: "ACTIVO" },
  { codigo: "111095", nombre: "Bancos - pagos sin cuenta asignada", tipo: "ACTIVO" },
  { codigo: "130505", nombre: "Clientes nacionales (cartera)", tipo: "ACTIVO" },
  { codigo: "135515", nombre: "Retención en la fuente (anticipo)", tipo: "ACTIVO" },
  { codigo: "143505", nombre: "Inventario de mercancías", tipo: "ACTIVO" },
  { codigo: "220505", nombre: "Proveedores nacionales", tipo: "PASIVO" },
  { codigo: "240805", nombre: "IVA generado por pagar", tipo: "PASIVO" },
  { codigo: "310505", nombre: "Capital y saldos iniciales", tipo: "PATRIMONIO" },
  { codigo: "413505", nombre: "Ventas de mercancía", tipo: "INGRESO" },
  { codigo: "417505", nombre: "Devoluciones en ventas", tipo: "INGRESO" },
  { codigo: "421005", nombre: "Intereses y rendimientos financieros", tipo: "INGRESO" },
  { codigo: "429595", nombre: "Otros ingresos (sobrantes de caja)", tipo: "INGRESO" },
  { codigo: "510506", nombre: "Nómina y sueldos", tipo: "GASTO" },
  { codigo: "511595", nombre: "Gravamen movimientos financieros (4x1000)", tipo: "GASTO" },
  { codigo: "512010", nombre: "Arrendamientos", tipo: "GASTO" },
  { codigo: "513595", nombre: "Servicios públicos", tipo: "GASTO" },
  { codigo: "515595", nombre: "Transporte y viáticos", tipo: "GASTO" },
  { codigo: "519595", nombre: "Gastos administrativos varios", tipo: "GASTO" },
  { codigo: "523560", nombre: "Publicidad y marketing", tipo: "GASTO" },
  { codigo: "530505", nombre: "Gastos bancarios (cuota de manejo)", tipo: "GASTO" },
  { codigo: "530515", nombre: "Comisiones datáfono y pasarelas", tipo: "GASTO" },
  { codigo: "530520", nombre: "Intereses pagados", tipo: "GASTO" },
  { codigo: "531595", nombre: "Faltantes de caja y otros", tipo: "GASTO" },
  { codigo: "613505", nombre: "Costo de la mercancía vendida", tipo: "GASTO" },
  { codigo: "613595", nombre: "Otros costos (insumos, fletes, empaques)", tipo: "GASTO" },
];

// Grupos para mostrar los informes (clase y grupo del PUC).
export const GRUPOS_PUC: Record<string, string> = {
  "1": "Activo",
  "11": "Disponible",
  "13": "Deudores",
  "14": "Inventarios",
  "2": "Pasivo",
  "22": "Proveedores",
  "24": "Impuestos por pagar",
  "3": "Patrimonio",
  "31": "Capital",
  "4": "Ingresos",
  "41": "Ingresos operacionales",
  "42": "Ingresos no operacionales",
  "5": "Gastos",
  "51": "Gastos de administración",
  "52": "Gastos de ventas",
  "53": "Gastos no operacionales",
  "6": "Costos de ventas",
  "61": "Costo de ventas",
};

export type PlanCuentas = {
  porCodigo: Map<string, string>; // codigo -> id
  porBanco: Map<string, string>; // cuentaBancariaId -> id de su subcuenta
};

// Crea (si faltan) las cuentas del plan basico y una subcuenta por cada cuenta
// bancaria. Devuelve los ids para armar los asientos.
export async function asegurarPlanCuentas(empresaId: string): Promise<PlanCuentas> {
  await prisma.cuentaContable.createMany({
    data: PUC_BASICO.map((c) => ({ empresaId, codigo: c.codigo, nombre: c.nombre, tipo: c.tipo, sistema: true })),
    skipDuplicates: true,
  });

  const bancos = await prisma.cuentaBancaria.findMany({ where: { empresaId }, orderBy: { creadoEn: "asc" } });
  let cuentas = await prisma.cuentaContable.findMany({ where: { empresaId } });
  const ligadas = new Map(cuentas.filter((c) => c.cuentaBancariaId).map((c) => [c.cuentaBancariaId!, c]));
  const usados = new Set(cuentas.map((c) => c.codigo));
  let creo = false;
  for (const b of bancos) {
    const nombre = `${b.nombre}${b.numeroCuenta ? ` ****${b.numeroCuenta.slice(-4)}` : ""}`;
    const existente = ligadas.get(b.id);
    if (existente) {
      if (existente.nombre !== nombre) await prisma.cuentaContable.update({ where: { id: existente.id }, data: { nombre } });
      continue;
    }
    const esCaja = /caja/i.test(`${b.tipoCuenta ?? ""} ${b.nombre}`);
    const base = esCaja ? "110510" : "111005";
    let n = 1;
    while (usados.has(`${base}${String(n).padStart(2, "0")}`)) n++;
    const codigo = `${base}${String(n).padStart(2, "0")}`;
    usados.add(codigo);
    await prisma.cuentaContable.create({
      data: { empresaId, codigo, nombre, tipo: "ACTIVO", sistema: true, cuentaBancariaId: b.id },
    });
    creo = true;
  }
  if (creo) cuentas = await prisma.cuentaContable.findMany({ where: { empresaId } });

  return {
    porCodigo: new Map(cuentas.map((c) => [c.codigo, c.id])),
    porBanco: new Map(cuentas.filter((c) => c.cuentaBancariaId).map((c) => [c.cuentaBancariaId!, c.id])),
  };
}

// ===== Fechas (Colombia, UTC-5 sin horario de verano) =====

export function inicioDiaCO(ymd: string) {
  return new Date(`${ymd}T00:00:00-05:00`);
}
export function finDiaCO(ymd: string) {
  return new Date(`${ymd}T23:59:59.999-05:00`);
}
export function ymdCO(d: Date) {
  return new Date(d.getTime() - 5 * 3600_000).toISOString().slice(0, 10);
}
function inicioMesActualCO() {
  return inicioDiaCO(`${ymdCO(new Date()).slice(0, 7)}-01`);
}

// ===== Construccion de asientos =====

type LineaPlan = { codigo?: string; cuentaId?: string; debe: number; haber: number; descripcion?: string };
type AsientoPlan = {
  origen: string;
  origenId: string;
  fecha: Date;
  descripcion: string;
  referencia?: string;
  medio?: string;
  huellaBase: string; // datos que, si cambian, obligan a rehacer el asiento
  lineas: LineaPlan[];
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (d: unknown) => (d == null ? 0 : Number(d));

export const ORIGENES_AUTO = [
  "VENTA",
  "DEVOLUCION",
  "GASTO",
  "COMPRA",
  "ABONO",
  "CREDITO_MANUAL",
  "PAGO_CREDITO_MANUAL",
  "CIERRE_CAJA",
  "SALDO_BANCO",
  "SALDO_INVENTARIO",
];

function cuentaGasto(categoria: string, clasificacion: string) {
  const c = categoria
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
  if (clasificacion === "COSTO") return "613595";
  if (/nomina|sueldo|salario|prima|cesant/.test(c)) return "510506";
  if (/arriendo|arrendamiento|alquiler/.test(c)) return "512010";
  if (/servicio|luz|energia|agua|gas|internet|telefon/.test(c)) return "513595";
  if (/marketing|publicidad|pauta|anuncio/.test(c)) return "523560";
  if (/transporte|viatico|domicilio|flete/.test(c)) return "515595";
  if (/banc|comision/.test(c)) return "530505";
  return "519595";
}

let enCurso = new Map<string, Promise<ResultadoSync>>();
const ultimaSync = new Map<string, number>();

export type ResultadoSync = { creados: number; actualizados: number; borrados: number; desde: string };

// Sincroniza los asientos automaticos. Se salta si se corrio hace menos de 5 s
// (a menos que forzar=true) y nunca corre dos veces a la vez por empresa.
export async function sincronizarContabilidad(empresaId: string, forzar = false): Promise<ResultadoSync | null> {
  const previa = enCurso.get(empresaId);
  if (previa) return previa;
  if (!forzar && Date.now() - (ultimaSync.get(empresaId) ?? 0) < 5_000) return null;
  const p = sincronizar(empresaId).finally(() => {
    enCurso.delete(empresaId);
    ultimaSync.set(empresaId, Date.now());
  });
  enCurso.set(empresaId, p);
  return p;
}

// Marca que hubo cambios: la proxima consulta vuelve a sincronizar.
export function marcarContabilidadPendiente(empresaId: string) {
  ultimaSync.delete(empresaId);
}

async function fechaInicio(empresaId: string) {
  const emp = await prisma.empresa.findUnique({ where: { id: empresaId }, select: { contabilidadDesde: true } });
  if (emp?.contabilidadDesde) return emp.contabilidadDesde;
  const desde = inicioMesActualCO();
  await prisma.empresa.update({ where: { id: empresaId }, data: { contabilidadDesde: desde } });
  return desde;
}

async function sincronizar(empresaId: string): Promise<ResultadoSync> {
  const plan = await asegurarPlanCuentas(empresaId);
  const desde = await fechaInicio(empresaId);
  const gte = { gte: desde };

  // Asientos que creaba la version anterior (siempre a Caja): se reemplazan.
  await prisma.asientoContable.deleteMany({
    where: { empresaId, origen: null, referencia: { startsWith: "VENTA_" }, descripcion: { startsWith: "Venta #" } },
  });

  const pago = (metodo: string, cuentaBancariaId?: string | null) => {
    if (metodo === "EFECTIVO") return { codigo: "110505" };
    if (metodo === "CREDITO") return { codigo: "130505" };
    const id = cuentaBancariaId ? plan.porBanco.get(cuentaBancariaId) : undefined;
    return id ? { cuentaId: id } : { codigo: "111095" };
  };

  const planes: AsientoPlan[] = [];

  // --- Ventas ---
  const ventas = await prisma.venta.findMany({
    where: { empresaId, fecha: gte },
    select: {
      id: true,
      consecutivo: true,
      total: true,
      impuestoTotal: true,
      metodoPago: true,
      cuentaBancariaId: true,
      fecha: true,
      cliente: { select: { nombre: true } },
      items: { select: { cantidad: true, producto: { select: { costo: true } } } },
    },
  });
  for (const v of ventas) {
    const total = num(v.total);
    const iva = r2(num(v.impuestoTotal));
    const costo = r2(v.items.reduce((s, i) => s + i.cantidad * num(i.producto?.costo), 0));
    const lineas: LineaPlan[] = [
      { ...pago(v.metodoPago, v.cuentaBancariaId), debe: total, haber: 0, descripcion: v.cliente?.nombre ?? undefined },
      { codigo: "413505", debe: 0, haber: r2(total - iva) },
    ];
    if (iva > 0) lineas.push({ codigo: "240805", debe: 0, haber: iva });
    if (costo > 0) {
      lineas.push({ codigo: "613505", debe: costo, haber: 0 }, { codigo: "143505", debe: 0, haber: costo });
    }
    planes.push({
      origen: "VENTA",
      origenId: v.id,
      fecha: v.fecha,
      descripcion: `Venta #${v.consecutivo}${v.cliente?.nombre ? ` · ${v.cliente.nombre}` : ""}`,
      referencia: `V-${v.consecutivo}`,
      medio: v.metodoPago,
      huellaBase: `${total}|${iva}|${v.metodoPago}|${v.cuentaBancariaId ?? ""}|${v.fecha.toISOString()}`,
      lineas,
    });
  }

  // --- Devoluciones ---
  const devoluciones = await prisma.devolucionVenta.findMany({
    where: { empresaId, fecha: gte },
    select: {
      id: true,
      fecha: true,
      montoDevuelto: true,
      detalle: true,
      venta: { select: { consecutivo: true, total: true, impuestoTotal: true, metodoPago: true, cuentaBancariaId: true } },
    },
  });
  const idsProd = new Set<string>();
  const detalles = new Map<string, { productoId?: string; cantidad?: number }[]>();
  for (const d of devoluciones) {
    try {
      const arr = JSON.parse(d.detalle);
      if (Array.isArray(arr)) {
        detalles.set(d.id, arr);
        arr.forEach((x) => x?.productoId && idsProd.add(x.productoId));
      }
    } catch {
      /* detalle invalido: sin costo */
    }
  }
  const costos = new Map(
    (await prisma.producto.findMany({ where: { id: { in: [...idsProd] } }, select: { id: true, costo: true } })).map((p) => [
      p.id,
      num(p.costo),
    ]),
  );
  for (const d of devoluciones) {
    const monto = num(d.montoDevuelto);
    const tv = num(d.venta.total);
    const ivaD = tv > 0 ? r2((monto * num(d.venta.impuestoTotal)) / tv) : 0;
    const costo = r2((detalles.get(d.id) ?? []).reduce((s, x) => s + (Number(x.cantidad) || 0) * (costos.get(x.productoId ?? "") ?? 0), 0));
    const lineas: LineaPlan[] = [{ codigo: "417505", debe: r2(monto - ivaD), haber: 0 }];
    if (ivaD > 0) lineas.push({ codigo: "240805", debe: ivaD, haber: 0 });
    lineas.push({ ...pago(d.venta.metodoPago, d.venta.cuentaBancariaId), debe: 0, haber: monto });
    if (costo > 0) lineas.push({ codigo: "143505", debe: costo, haber: 0 }, { codigo: "613505", debe: 0, haber: costo });
    planes.push({
      origen: "DEVOLUCION",
      origenId: d.id,
      fecha: d.fecha,
      descripcion: `Devolución de la venta #${d.venta.consecutivo}`,
      referencia: `V-${d.venta.consecutivo}`,
      medio: d.venta.metodoPago,
      huellaBase: `${monto}|${d.venta.metodoPago}|${d.venta.cuentaBancariaId ?? ""}|${d.fecha.toISOString()}`,
      lineas,
    });
  }

  // --- Gastos y costos ---
  const gastos = await prisma.gasto.findMany({ where: { empresaId, fecha: gte } });
  for (const g of gastos) {
    const monto = num(g.monto);
    const cuenta = cuentaGasto(g.categoria, g.clasificacion);
    planes.push({
      origen: "GASTO",
      origenId: g.id,
      fecha: g.fecha,
      descripcion: `${g.categoria}${g.descripcion ? ` · ${g.descripcion}` : ""}`,
      medio: g.metodoPago,
      huellaBase: `${monto}|${cuenta}|${g.metodoPago}|${g.fecha.toISOString()}|${g.descripcion ?? ""}`,
      lineas: [
        { codigo: cuenta, debe: monto, haber: 0 },
        { ...pago(g.metodoPago === "EFECTIVO" ? "EFECTIVO" : "TRANSFERENCIA", null), debe: 0, haber: monto },
      ],
    });
  }

  // --- Compras a proveedores ---
  const compras = await prisma.compra.findMany({
    where: { empresaId, fecha: gte },
    select: { id: true, total: true, fecha: true, proveedor: { select: { nombre: true } } },
  });
  for (const c of compras) {
    const total = num(c.total);
    planes.push({
      origen: "COMPRA",
      origenId: c.id,
      fecha: c.fecha,
      descripcion: `Compra a ${c.proveedor.nombre}`,
      huellaBase: `${total}|${c.fecha.toISOString()}`,
      lineas: [
        { codigo: "143505", debe: total, haber: 0 },
        { codigo: "220505", debe: 0, haber: total, descripcion: c.proveedor.nombre },
      ],
    });
  }

  // --- Abonos de clientes a ventas a credito ---
  const abonos = await prisma.abono.findMany({
    where: { cliente: { empresaId }, fecha: gte },
    select: { id: true, monto: true, metodoPago: true, fecha: true, referencia: true, cliente: { select: { nombre: true } } },
  });
  for (const a of abonos) {
    const monto = num(a.monto);
    const metodo = a.metodoPago === "CREDITO" ? "EFECTIVO" : a.metodoPago;
    planes.push({
      origen: "ABONO",
      origenId: a.id,
      fecha: a.fecha,
      descripcion: `Abono de ${a.cliente.nombre}`,
      referencia: a.referencia ?? undefined,
      medio: metodo,
      huellaBase: `${monto}|${metodo}|${a.fecha.toISOString()}`,
      lineas: [
        { ...pago(metodo, null), debe: monto, haber: 0 },
        { codigo: "130505", debe: 0, haber: monto, descripcion: a.cliente.nombre },
      ],
    });
  }

  // --- Creditos manuales (venta a credito registrada a mano) y sus pagos ---
  const creditos = await prisma.creditoManual.findMany({
    where: { empresaId, creadoEn: gte },
    select: { id: true, numero: true, valorTotal: true, creadoEn: true, cliente: { select: { nombre: true } } },
  });
  for (const c of creditos) {
    const valor = num(c.valorTotal);
    planes.push({
      origen: "CREDITO_MANUAL",
      origenId: c.id,
      fecha: c.creadoEn,
      descripcion: `Crédito #${c.numero} · ${c.cliente.nombre}`,
      medio: "CREDITO",
      huellaBase: `${valor}|${c.creadoEn.toISOString()}`,
      lineas: [
        { codigo: "130505", debe: valor, haber: 0, descripcion: c.cliente.nombre },
        { codigo: "413505", debe: 0, haber: valor },
      ],
    });
  }
  const pagosCred = await prisma.pagoCreditoManual.findMany({
    where: { cuota: { credito: { empresaId } }, fecha: gte },
    select: { id: true, monto: true, fecha: true, cuota: { select: { credito: { select: { numero: true, cliente: { select: { nombre: true } } } } } } },
  });
  for (const p of pagosCred) {
    const monto = num(p.monto);
    const cr = p.cuota.credito;
    planes.push({
      origen: "PAGO_CREDITO_MANUAL",
      origenId: p.id,
      fecha: p.fecha,
      descripcion: `Pago crédito #${cr.numero} · ${cr.cliente.nombre}`,
      medio: "EFECTIVO",
      huellaBase: `${monto}|${p.fecha.toISOString()}`,
      lineas: [
        { codigo: "110505", debe: monto, haber: 0 },
        { codigo: "130505", debe: 0, haber: monto, descripcion: cr.cliente.nombre },
      ],
    });
  }

  // --- Faltantes y sobrantes al cerrar caja ---
  const turnos = await prisma.turnoCaja.findMany({
    where: { empresaId, fechaCierre: gte, diferenciaEfectivo: { not: 0 } },
    select: { id: true, fechaCierre: true, diferenciaEfectivo: true, sucursal: { select: { nombre: true } } },
  });
  for (const t of turnos) {
    const dif = r2(num(t.diferenciaEfectivo));
    if (!dif || !t.fechaCierre) continue;
    const abs = Math.abs(dif);
    planes.push({
      origen: "CIERRE_CAJA",
      origenId: t.id,
      fecha: t.fechaCierre,
      descripcion: `${dif < 0 ? "Faltante" : "Sobrante"} al cerrar caja · ${t.sucursal.nombre}`,
      medio: "EFECTIVO",
      huellaBase: `${dif}|${t.fechaCierre.toISOString()}`,
      lineas:
        dif < 0
          ? [
              { codigo: "531595", debe: abs, haber: 0 },
              { codigo: "110505", debe: 0, haber: abs },
            ]
          : [
              { codigo: "110505", debe: abs, haber: 0 },
              { codigo: "429595", debe: 0, haber: abs },
            ],
    });
  }

  // --- Saldo inicial de cada cuenta bancaria ---
  const bancos = await prisma.cuentaBancaria.findMany({ where: { empresaId } });
  for (const b of bancos) {
    const saldo = num(b.saldoInicial);
    const cuentaId = plan.porBanco.get(b.id);
    if (!saldo || !cuentaId) continue;
    const abs = Math.abs(saldo);
    planes.push({
      origen: "SALDO_BANCO",
      origenId: b.id,
      fecha: desde,
      descripcion: `Saldo inicial · ${b.nombre}`,
      huellaBase: `${saldo}|${desde.toISOString()}`,
      lineas:
        saldo > 0
          ? [
              { cuentaId, debe: abs, haber: 0 },
              { codigo: "310505", debe: 0, haber: abs },
            ]
          : [
              { codigo: "310505", debe: abs, haber: 0 },
              { cuentaId, debe: 0, haber: abs },
            ],
    });
  }

  // --- Inventario inicial: lo que vale hoy el inventario menos lo que ya movieron
  // los asientos desde la fecha de inicio (compras, costo de ventas, devoluciones).
  const existencias = await prisma.inventarioSucursal.findMany({
    where: { producto: { empresaId }, cantidad: { gt: 0 } },
    select: { cantidad: true, producto: { select: { costo: true } } },
  });
  const valorHoy = existencias.reduce((s, e) => s + e.cantidad * num(e.producto.costo), 0);
  const movido = planes.reduce(
    (s, a) => s + a.lineas.filter((l) => l.codigo === "143505").reduce((x, l) => x + l.debe - l.haber, 0),
    0,
  );
  const inicial = Math.round(valorHoy - movido);
  if (inicial !== 0) {
    const abs = Math.abs(inicial);
    planes.push({
      origen: "SALDO_INVENTARIO",
      origenId: empresaId,
      fecha: desde,
      descripcion: "Inventario inicial (valor a costo)",
      huellaBase: `${inicial}|${desde.toISOString()}`,
      lineas:
        inicial > 0
          ? [
              { codigo: "143505", debe: abs, haber: 0 },
              { codigo: "310505", debe: 0, haber: abs },
            ]
          : [
              { codigo: "310505", debe: abs, haber: 0 },
              { codigo: "143505", debe: 0, haber: abs },
            ],
    });
  }

  // ===== Comparar con lo guardado =====
  const existentes = await prisma.asientoContable.findMany({
    where: { empresaId, origen: { in: ORIGENES_AUTO } },
    select: { id: true, origen: true, origenId: true, huella: true, lineas: { select: { conciliacion: { select: { id: true } } } } },
  });
  const porClave = new Map(existentes.map((e) => [`${e.origen}:${e.origenId}`, e]));
  const vistos = new Set<string>();
  let creados = 0;
  let actualizados = 0;
  let borrados = 0;

  const resolver = (l: LineaPlan, orden: number) => {
    const cuentaId = l.cuentaId ?? plan.porCodigo.get(l.codigo!);
    if (!cuentaId) throw new Error(`Falta la cuenta ${l.codigo}`);
    return { cuentaId, debe: r2(l.debe), haber: r2(l.haber), descripcion: l.descripcion ?? null, orden };
  };

  for (const a of planes) {
    const clave = `${a.origen}:${a.origenId}`;
    vistos.add(clave);
    const lineas = a.lineas.filter((l) => l.debe > 0 || l.haber > 0);
    if (lineas.length < 2) continue;
    const huella = createHash("sha1").update(a.huellaBase).digest("hex").slice(0, 20);
    const ex = porClave.get(clave);
    if (ex && ex.huella === huella) continue;
    if (ex && ex.lineas.some((l) => l.conciliacion)) continue; // conciliado: se respeta
    const total = r2(lineas.reduce((s, l) => s + l.debe, 0));
    const datos = {
      fecha: a.fecha,
      descripcion: a.descripcion,
      referencia: a.referencia ?? null,
      medio: a.medio ?? null,
      huella,
      estado: "CONTABILIZADO" as const,
      contabilizadoEn: new Date(),
      totalDebe: total,
      totalHaber: r2(lineas.reduce((s, l) => s + l.haber, 0)),
    };
    const lineasDb = lineas.map(resolver);
    if (ex) {
      await prisma.$transaction([
        prisma.lineaAsiento.deleteMany({ where: { asientoId: ex.id } }),
        prisma.asientoContable.update({ where: { id: ex.id }, data: { ...datos, lineas: { create: lineasDb } } }),
      ]);
      actualizados++;
    } else {
      await prisma.asientoContable.create({
        data: { empresaId, origen: a.origen, origenId: a.origenId, ...datos, lineas: { create: lineasDb } },
      });
      creados++;
    }
  }

  // La operacion se borro (venta anulada, gasto eliminado...): se borra su asiento.
  const sobran = existentes.filter((e) => !vistos.has(`${e.origen}:${e.origenId}`) && !e.lineas.some((l) => l.conciliacion));
  if (sobran.length) {
    await prisma.asientoContable.deleteMany({ where: { id: { in: sobran.map((e) => e.id) } } });
    borrados = sobran.length;
  }

  return { creados, actualizados, borrados, desde: ymdCO(desde) };
}

// Naturaleza: activos y gastos/costos crecen por el debe; el resto por el haber.
export function saldoSegunNaturaleza(tipo: TipoCuentaContable, debe: number, haber: number) {
  return tipo === "ACTIVO" || tipo === "GASTO" ? debe - haber : haber - debe;
}
