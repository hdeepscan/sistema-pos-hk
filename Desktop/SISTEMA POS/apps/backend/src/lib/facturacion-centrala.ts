import { prisma } from "./prisma.js";
import { CORREO_DUENO } from "./super-admin.js";
import { solicitarFacturaVenta } from "./facturacion.js";
import { NOMBRE_PLAN } from "./suscripcion.js";

// CENTRALA también debe expedir factura electrónica por lo que cobra (suscripciones, usuarios
// adicionales y paquetes de facturación). Cada pago completado (Wompi o manual) se registra como una
// venta en el negocio del dueño de la plataforma, a nombre del cliente, y se factura con el mismo
// motor de facturación electrónica. Solo funciona cuando el negocio de CENTRALA tiene su cuenta de
// TFactura conectada; si no, no hace nada (y se puede facturar después desde el panel).
//
// Según el concepto del contador:
// - Suscripción y usuarios adicionales: servicio de computación en la nube (SaaS), excluido de IVA
//   (art. 476 num. 21 E.T.).
// - Paquetes de facturación electrónica vendidos por CENTRALA: gravados con IVA del 19% (precio con
//   IVA incluido).

const SKU_SUSCRIPCION = "CENTRALA-SAAS";
const SKU_PAQUETE_FE = "CENTRALA-FE";

// Nombre del negocio que emite las facturas de CENTRALA (la empresa real, CENTRALA COLOMBIA S.A.S.).
const NOMBRE_EMISOR = /^\s*centrala\s+colombia\s+s\.?\s*a\.?\s*s\.?\s*$/i;

/**
 * El negocio que emite las facturas de CENTRALA. En orden:
 * 1. La variable CENTRALA_EMPRESA_FACTURADORA_ID en Railway (id del negocio), si existe.
 * 2. El negocio llamado "CENTRALA COLOMBIA SAS".
 * 3. El negocio del dueño de la plataforma.
 */
export async function negocioCentrala() {
  let empresaId: string | null = null;
  const fijo = process.env.CENTRALA_EMPRESA_FACTURADORA_ID?.trim();
  if (fijo && (await prisma.empresa.findUnique({ where: { id: fijo }, select: { id: true } }))) empresaId = fijo;
  if (!empresaId) {
    const candidatas = await prisma.empresa.findMany({
      where: { nombre: { contains: "centrala", mode: "insensitive" } },
      select: { id: true, nombre: true },
      orderBy: { fechaRegistro: "asc" },
    });
    empresaId = candidatas.find((e) => NOMBRE_EMISOR.test(e.nombre))?.id ?? null;
  }
  const dueno = await prisma.usuario.findUnique({ where: { email: CORREO_DUENO }, select: { id: true, empresaId: true } });
  if (!empresaId) empresaId = dueno?.empresaId ?? null;
  if (!empresaId) return null;

  // Usuario que figura como vendedor: el dueño si es de ese negocio, si no su primer administrador.
  const usuario =
    dueno?.empresaId === empresaId
      ? { id: dueno.id }
      : await prisma.usuario.findFirst({ where: { empresaId, rol: "ADMIN" }, orderBy: { creadoEn: "asc" }, select: { id: true } });
  if (!usuario) return null;
  const [config, empresa] = await Promise.all([
    prisma.facturacionConfig.findUnique({ where: { empresaId }, select: { activo: true } }),
    prisma.empresa.findUnique({ where: { id: empresaId }, select: { nombre: true } }),
  ]);
  return {
    usuarioId: usuario.id,
    empresaId,
    nombre: empresa?.nombre ?? "",
    conectado: !!config?.activo,
    duenoEmpresaId: dueno?.empresaId ?? null,
  };
}

async function productoCentrala(empresaId: string, sku: string, nombre: string, iva: number) {
  const existente = await prisma.producto.findFirst({ where: { empresaId, sku } });
  if (existente) return existente;
  return prisma.producto.create({
    data: { empresaId, sku, nombre, precio: 0, impuestoPorcentaje: iva, activo: false } as any,
  });
}

/** Cliente de CENTRALA que corresponde al negocio que pagó (con su NIT si pidió facturación electrónica). */
async function clienteDe(empresaCentralaId: string, empresaPagadoraId: string) {
  const [empresa, admin, solicitud] = await Promise.all([
    prisma.empresa.findUnique({ where: { id: empresaPagadoraId }, select: { nombre: true } }),
    prisma.usuario.findFirst({ where: { empresaId: empresaPagadoraId, rol: "ADMIN" }, orderBy: { creadoEn: "asc" }, select: { email: true } }),
    prisma.solicitudFacturacion.findUnique({ where: { empresaId: empresaPagadoraId } }),
  ]);
  if (!empresa) return null;
  const nit = solicitud?.numeroDocumento
    ? `${solicitud.numeroDocumento}${solicitud.digitoVerificacion ? `-${solicitud.digitoVerificacion}` : ""}`
    : null;
  const datos = {
    nombre: solicitud?.razonSocial || empresa.nombre,
    email: solicitud?.emailFacturacion || admin?.email || null,
    cedula: nit,
    direccion: solicitud?.direccion || null,
    ciudad: solicitud?.ciudad || null,
    tipoDocumento: solicitud?.tipoDocumento ?? null,
    tipoPersona: solicitud?.tipoPersona ?? null,
    categoriaImpositiva: solicitud?.responsabilidad || null,
  };
  // Se reconoce por una marca fija en el teléfono para no duplicar clientes.
  const marca = `centrala:${empresaPagadoraId}`;
  const existente = await prisma.cliente.findFirst({ where: { empresaId: empresaCentralaId, telefono: marca } });
  if (existente) return prisma.cliente.update({ where: { id: existente.id }, data: datos });
  return prisma.cliente.create({ data: { empresaId: empresaCentralaId, telefono: marca, ...datos } as any });
}

export type ResultadoCobro = { estado: "FACTURADO" | "YA_FACTURADO" | "SIN_CONEXION" | "OMITIDO"; ventaId?: string; motivo?: string };

/** Crea la venta del cobro en el negocio de CENTRALA y pide su factura electrónica. Idempotente por pago. */
export async function facturarCobroCentrala(pagoId: string): Promise<ResultadoCobro> {
  const pago = await prisma.pago.findUnique({ where: { id: pagoId } });
  if (!pago || pago.estado !== "COMPLETADO") return { estado: "OMITIDO", motivo: "El pago no está completado" };
  if (!pago.empresaId || pago.empresaId.startsWith("temp-")) return { estado: "OMITIDO", motivo: "El pago no tiene negocio" };

  const centrala = await negocioCentrala();
  if (!centrala) return { estado: "OMITIDO", motivo: "No existe el usuario del dueño de la plataforma" };
  if (centrala.empresaId === pago.empresaId || centrala.duenoEmpresaId === pago.empresaId) {
    return { estado: "OMITIDO", motivo: "Pago de un negocio propio de CENTRALA" };
  }
  if (!centrala.conectado) {
    return { estado: "SIN_CONEXION", motivo: `${centrala.nombre || "CENTRALA"} aún no tiene su cuenta de TFactura conectada` };
  }

  const uuid = `pago-${pago.id}`;
  const previa = await prisma.venta.findUnique({ where: { clienteUuid: uuid }, select: { id: true } });
  let ventaId = previa?.id;

  if (!ventaId) {
    const datos = pago.datosRegistro ? safeJson(pago.datosRegistro) : {};
    const esPaqueteFe = pago.tipoPlan === "FACTURACION_ELECTRONICA" || datos.tipoCompra === "FACTURACION_ELECTRONICA";
    const producto = esPaqueteFe
      ? await productoCentrala(centrala.empresaId, SKU_PAQUETE_FE, "Paquete de facturación electrónica", 19)
      : await productoCentrala(
          centrala.empresaId,
          SKU_SUSCRIPCION,
          "Suscripción servicio de computación en la nube (SaaS) – Excluido art. 476 num. 21 ET",
          0
        );
    const descripcion = esPaqueteFe
      ? `Paquete de facturación electrónica${datos.paquete ? ` ${datos.paquete}` : ""}`
      : pago.tipoPlan === "USUARIOS_ADICIONALES"
        ? `Usuarios adicionales CENTRALA (${pago.usuariosAdicionales || datos.cantidadUsuarios || 1}) – SaaS excluido art. 476 num. 21 ET`
        : `Suscripción CENTRALA plan ${NOMBRE_PLAN[pago.tipoPlan] ?? pago.tipoPlan} – SaaS excluido art. 476 num. 21 ET`;

    const [cliente, sucursal] = await Promise.all([
      clienteDe(centrala.empresaId, pago.empresaId),
      prisma.sucursal.findFirst({ where: { empresaId: centrala.empresaId, activo: true }, orderBy: { nombre: "asc" } }),
    ]);
    if (!sucursal) return { estado: "OMITIDO", motivo: "El negocio de CENTRALA no tiene sucursal" };

    const venta = await prisma.$transaction(async (tx) => {
      const ultima = await tx.venta.findFirst({
        where: { empresaId: centrala.empresaId },
        orderBy: { consecutivo: "desc" },
        select: { consecutivo: true },
      });
      return tx.venta.create({
        data: {
          clienteUuid: uuid,
          empresaId: centrala.empresaId,
          sucursalId: sucursal.id,
          usuarioId: centrala.usuarioId,
          clienteId: cliente?.id ?? null,
          consecutivo: (ultima?.consecutivo ?? 0) + 1,
          total: pago.monto,
          metodoPago: /manual/i.test(pago.metodoPago) && /efectivo/i.test(pago.metodoPago) ? "EFECTIVO" : "TRANSFERENCIA",
          fecha: pago.fechaPago ?? new Date(),
          observaciones: `Cobro ${pago.referenciaPago}${pago.transaccionId ? ` · transacción ${pago.transaccionId}` : ""}`,
          items: {
            create: [{ productoId: producto.id, descripcionLibre: descripcion, cantidad: 1, precioUnitario: pago.monto }],
          },
        } as any,
      });
    });
    ventaId = venta.id;
  }

  const factura = await prisma.comprobanteElectronico.findFirst({
    where: { ventaId, tipo: "FACTURA", estado: { in: ["PENDIENTE", "ENVIANDO", "VALIDANDO", "EMITIDA"] } },
    select: { id: true },
  });
  if (factura) return { estado: "YA_FACTURADO", ventaId };

  // Las facturas propias de CENTRALA no descuentan de ningún paquete.
  await solicitarFacturaVenta(centrala.empresaId, ventaId, { sinPaquete: true });
  return { estado: "FACTURADO", ventaId };
}

/** Para llamar sin esperar (después de un pago): nunca interrumpe el flujo del pago. */
export function facturarCobroEnSegundoPlano(pagoId: string) {
  void facturarCobroCentrala(pagoId)
    .then((r) => {
      if (r.estado !== "FACTURADO" && r.estado !== "YA_FACTURADO") console.log(`[facturacion-centrala] Pago ${pagoId}: ${r.motivo}`);
    })
    .catch((err) => console.error(`[facturacion-centrala] No se pudo facturar el pago ${pagoId}:`, err instanceof Error ? err.message : err));
}

/** Factura electrónica de cada cobro (para mostrar en el panel). */
export async function facturasDePagos(pagoIds: string[]) {
  if (pagoIds.length === 0) return new Map<string, { estado: string; numero: string | null; urlPdf: string | null; error: string | null }>();
  const ventas = await prisma.venta.findMany({
    where: { clienteUuid: { in: pagoIds.map((id) => `pago-${id}`) } },
    select: { id: true, clienteUuid: true },
  });
  const comprobantes = await prisma.comprobanteElectronico.findMany({
    where: { ventaId: { in: ventas.map((v) => v.id) }, tipo: "FACTURA" },
    orderBy: { creadoEn: "desc" },
    select: { ventaId: true, estado: true, numero: true, urlPdf: true, ultimoError: true },
  });
  const mapa = new Map<string, { estado: string; numero: string | null; urlPdf: string | null; error: string | null }>();
  for (const v of ventas) {
    const c = comprobantes.find((x) => x.ventaId === v.id);
    mapa.set(v.clienteUuid.slice(5), {
      estado: c?.estado ?? "SIN_FACTURA",
      numero: c?.numero ?? null,
      urlPdf: c?.urlPdf ?? null,
      error: c?.ultimoError ?? null,
    });
  }
  return mapa;
}

function safeJson(t: string): any {
  try {
    return JSON.parse(t);
  } catch {
    return {};
  }
}
