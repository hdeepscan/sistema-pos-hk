import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { registrarAuditoria } from "../lib/auditoria.js";
import { CORREO_DUENO, esSuperAdmin } from "../lib/super-admin.js";
import { enviarCorreo } from "../utils/mailer.js";
import { wompiService } from "../services/wompiService.js";
import {
  cifrarCredenciales,
  credencialesDe,
  ErrorTFactura,
  appGlobal,
  appGlobalConfigurada,
  probarConexion,
  resumenConfig,
  type CredencialesTFactura,
} from "../lib/tfactura.js";
import {
  consumirFactura,
  ErrorFacturacion,
  PAQUETES,
  procesarComprobante,
  saldoFacturacion,
  solicitarFacturaVenta,
  type TipoPaquete,
} from "../lib/facturacion.js";

// Conexión de una empresa con TFactura (solo el dueño de CENTRALA). Si la aplicación "CENTRALA"
// de TFactura está configurada en Railway (TFACTURA_APP_*), basta el identificador de la empresa.
// Las claves de TFactura no llevan espacios: se quitan los que se cuelan al copiar y pegar
// (espacios, saltos de línea o caracteres invisibles), que hacen que TFactura las rechace.
const sinEspacios = (v: string) => v.replace(/[\s\u200B-\u200D\uFEFF]+/g, "");
const ConfigSchema = z.object({
  usuario: z.string().max(200).transform(sinEspacios).optional().default(""),
  password: z.string().max(200).transform((v) => v.replace(/^[\s\u200B-\u200D\uFEFF]+|[\s\u200B-\u200D\uFEFF]+$/g, "")).optional().default(""),
  identificador: z.string().max(500).transform(sinEspacios).pipe(z.string().min(1, "Falta el identificador de usuario")),
  clavePublica: z.string().max(500).transform(sinEspacios).optional().default(""),
  preciosIncluyenIva: z.boolean().optional(),
});

// Datos legales que llena el cliente para pedir la activación.
const SolicitudSchema = z.object({
  tipoPersona: z.number().int().min(1).max(2),
  razonSocial: z.string().trim().max(200).optional().nullable(),
  nombreComercial: z.string().trim().max(200).optional().nullable(),
  tipoDocumento: z.number().int().min(1).max(11),
  numeroDocumento: z.string().trim().max(30).optional().nullable(),
  digitoVerificacion: z.string().trim().max(2).optional().nullable(),
  responsabilidad: z.enum(["13", "15", "23", "47", "99"]).optional().nullable(),
  direccion: z.string().trim().max(200).optional().nullable(),
  ciudad: z.string().trim().max(100).optional().nullable(),
  departamento: z.string().trim().max(100).optional().nullable(),
  telefono: z.string().trim().max(40).optional().nullable(),
  emailFacturacion: z.string().trim().max(200).optional().nullable(),
  representanteNombre: z.string().trim().max(200).optional().nullable(),
  representanteDocumento: z.string().trim().max(30).optional().nullable(),
  aceptaAutorizacion: z.boolean().optional(),
  rut: z.object({ nombre: z.string().max(150), datos: z.string() }).optional().nullable(),
  enviar: z.boolean().optional(),
});

const ESTADOS_SOLICITUD = ["BORRADOR", "ENVIADA", "EN_HABILITACION", "LISTA", "RECHAZADA"] as const;

function solicitudDto(s: any) {
  if (!s) return null;
  const { rutDatos, ...resto } = s;
  return { ...resto, tieneRut: !!rutDatos };
}

function comprobanteDto(c: any) {
  return {
    id: c.id,
    ventaId: c.ventaId,
    devolucionId: c.devolucionId,
    tipo: c.tipo,
    estado: c.estado,
    intentos: c.intentos,
    ultimoError: c.ultimoError,
    numero: c.numero,
    cufe: c.cufe,
    urlPdf: c.urlPdf,
    total: c.total != null ? Number(c.total) : null,
    emitidaEn: c.emitidaEn,
    creadoEn: c.creadoEn,
  };
}

export async function facturacionRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  const puedeConfigurar = (permisos: string[]) => permisos.includes("configuracion.administrar");

  const esDueno = async (usuarioId: string) => {
    const u = await prisma.usuario.findUnique({ where: { id: usuarioId }, select: { email: true } });
    return !!u && esSuperAdmin(u);
  };

  // Contador, paquetes y estado de la activación. Lo usa también el POS para mostrar la opción.
  app.get("/facturacion/estado", async (request) => {
    const { empresaId } = request.user;
    const [saldo, config, solicitud, dueno] = await Promise.all([
      saldoFacturacion(empresaId),
      prisma.facturacionConfig.findUnique({ where: { empresaId } }),
      prisma.solicitudFacturacion.findUnique({
        where: { empresaId },
        select: { estado: true, notaAdmin: true, enviadaEn: true },
      }),
      esDueno(request.user.usuarioId),
    ]);
    const conectada = !!config?.activo;
    return {
      ...saldo,
      conectada,
      // Si ya está conectada, para el cliente la activación está lista aunque no haya solicitud.
      activacion: conectada ? "LISTA" : solicitud?.estado ?? "SIN_SOLICITUD",
      notaActivacion: solicitud?.notaAdmin ?? null,
      esDueno: dueno,
      config: config
        ? {
            activo: config.activo,
            preciosIncluyenIva: config.preciosIncluyenIva,
            ultimaPrueba: config.ultimaPrueba,
            ultimaPruebaOk: config.ultimaPruebaOk,
            ultimaPruebaMensaje: dueno ? config.ultimaPruebaMensaje : null,
          }
        : null,
      puedeEmitir: conectada && saldo.disponibles > 0,
      precios: Object.entries(PAQUETES).map(([tipo, p]) => ({ tipo, ...p })),
    };
  });

  // ---------- Activación (lo hace el cliente: datos legales y autorización) ----------

  app.get("/facturacion/solicitud", async (request, reply) => {
    if (!puedeConfigurar(request.user.permisos)) return reply.code(403).send({ error: "Solo el administrador de la cuenta" });
    const s = await prisma.solicitudFacturacion.findUnique({ where: { empresaId: request.user.empresaId } });
    if (s) return solicitudDto(s);
    // Primera vez: se precargan los datos que ya hay en CENTRALA.
    const [empresa, plantilla, usuario] = await Promise.all([
      prisma.empresa.findUnique({ where: { id: request.user.empresaId }, select: { nombre: true } }),
      prisma.plantillaRecibo.findFirst({ where: { empresaId: request.user.empresaId } }).catch(() => null),
      prisma.usuario.findUnique({ where: { id: request.user.usuarioId }, select: { email: true, nombre: true } }),
    ]);
    return {
      estado: "BORRADOR",
      tipoPersona: 1,
      tipoDocumento: 6,
      nombreComercial: empresa?.nombre ?? null,
      razonSocial: null,
      direccion: (plantilla as any)?.direccion ?? null,
      telefono: (plantilla as any)?.telefono ?? null,
      emailFacturacion: (plantilla as any)?.email ?? usuario?.email ?? null,
      representanteNombre: usuario?.nombre ?? null,
      aceptaAutorizacion: false,
      tieneRut: false,
    };
  });

  app.put("/facturacion/solicitud", { bodyLimit: 12 * 1024 * 1024 }, async (request, reply) => {
    const { empresaId, usuarioId } = request.user;
    if (!puedeConfigurar(request.user.permisos)) return reply.code(403).send({ error: "Solo el administrador de la cuenta" });
    const parsed = SolicitudSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "Datos inválidos" });
    const { rut, enviar, aceptaAutorizacion, ...datos } = parsed.data;

    const actual = await prisma.solicitudFacturacion.findUnique({ where: { empresaId } });
    if (actual && (actual.estado === "EN_HABILITACION" || actual.estado === "LISTA")) {
      return reply.code(409).send({ error: "Tu solicitud ya está en trámite. Si necesitas cambiar algo, escríbenos." });
    }

    let rutDatos: Buffer | undefined;
    if (rut?.datos) {
      rutDatos = Buffer.from(rut.datos, "base64");
      if (rutDatos.length > 8 * 1024 * 1024) return reply.code(400).send({ error: "El RUT pesa más de 8 MB" });
      if (rutDatos.subarray(0, 4).toString() !== "%PDF") return reply.code(400).send({ error: "El RUT debe ser un archivo PDF" });
    }

    if (enviar) {
      const faltan: string[] = [];
      if (!datos.razonSocial) faltan.push(datos.tipoPersona === 1 ? "razón social" : "nombre completo");
      if (!datos.numeroDocumento) faltan.push(datos.tipoDocumento === 6 ? "NIT" : "número de documento");
      if (datos.tipoDocumento === 6 && !datos.digitoVerificacion) faltan.push("dígito de verificación");
      if (!datos.responsabilidad) faltan.push("régimen / responsabilidad");
      if (!datos.direccion) faltan.push("dirección");
      if (!datos.ciudad) faltan.push("ciudad");
      if (!datos.emailFacturacion || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(datos.emailFacturacion)) faltan.push("correo de facturación");
      if (!datos.telefono) faltan.push("teléfono");
      if (datos.tipoPersona === 1 && !datos.representanteNombre) faltan.push("representante legal");
      if (!rutDatos && !actual?.rutDatos) faltan.push("RUT en PDF");
      if (!aceptaAutorizacion) faltan.push("aceptar la autorización");
      if (faltan.length) return reply.code(400).send({ error: `Falta: ${faltan.join(", ")}` });
    }

    const data = {
      ...datos,
      ...(rutDatos ? { rutDatos, rutNombre: rut!.nombre } : {}),
      aceptaAutorizacion: !!aceptaAutorizacion,
      ...(aceptaAutorizacion && !actual?.aceptaAutorizacion ? { aceptadoEn: new Date(), aceptadoPorId: usuarioId } : {}),
      ...(enviar ? { estado: "ENVIADA", enviadaEn: new Date(), notaAdmin: null } : {}),
    };
    const guardada = await prisma.solicitudFacturacion.upsert({
      where: { empresaId },
      create: { empresaId, ...data },
      update: data,
    });

    if (enviar) {
      registrarAuditoria({
        empresaId,
        usuarioId,
        accion: "FACTURACION_SOLICITUD_ENVIADA",
        entidad: "SolicitudFacturacion",
        entidadId: guardada.id,
        detalle: `${datos.razonSocial} · ${datos.numeroDocumento}`,
      });
      // Aviso al dueño de CENTRALA.
      void (async () => {
        const empresa = await prisma.empresa.findUnique({ where: { id: empresaId }, select: { nombre: true } });
        await enviarCorreo(
          CORREO_DUENO,
          `Nueva solicitud de facturación electrónica: ${datos.razonSocial}`,
          `<p><b>${empresa?.nombre ?? "Una empresa"}</b> pidió activar la facturación electrónica.</p>
           <p>${datos.razonSocial} · ${datos.tipoDocumento === 6 ? "NIT" : "Doc."} ${datos.numeroDocumento}${datos.digitoVerificacion ? "-" + datos.digitoVerificacion : ""}<br>
           ${datos.ciudad ?? ""} · ${datos.emailFacturacion ?? ""} · ${datos.telefono ?? ""}</p>
           <p>Revísala en CENTRALA → Centrala Admin → Facturación electrónica.</p>`
        );
      })().catch((err) => console.error("[facturacion] No se pudo avisar por correo de la solicitud:", err));
    }
    return solicitudDto(guardada);
  });

  // ---------- Dueño de CENTRALA: solicitudes y conexión de cada empresa con TFactura ----------

  app.get("/facturacion/admin/solicitudes", async (request, reply) => {
    if (!(await esDueno(request.user.usuarioId))) return reply.code(403).send({ error: "Solo el dueño de la plataforma" });
    const [solicitudes, configs, paquetes, emitidas] = await Promise.all([
      prisma.solicitudFacturacion.findMany({
        orderBy: { actualizadoEn: "desc" },
        select: {
          empresaId: true, estado: true, tipoPersona: true, razonSocial: true, nombreComercial: true, tipoDocumento: true,
          numeroDocumento: true, digitoVerificacion: true, responsabilidad: true, direccion: true, ciudad: true,
          departamento: true, telefono: true, emailFacturacion: true, representanteNombre: true,
          representanteDocumento: true, rutNombre: true, aceptaAutorizacion: true, aceptadoEn: true, enviadaEn: true,
          notaAdmin: true, actualizadoEn: true,
        },
      }),
      prisma.facturacionConfig.findMany({ select: { empresaId: true, activo: true, ultimaPruebaOk: true, ultimaPruebaMensaje: true } }),
      prisma.paqueteFacturacion.findMany({ where: { venceEn: { gt: new Date() } } }),
      prisma.comprobanteElectronico.groupBy({ by: ["empresaId"], where: { estado: "EMITIDA" }, _count: { _all: true } }),
    ]);
    const ids = [...new Set([...solicitudes.map((s: any) => s.empresaId), ...configs.map((c) => c.empresaId), ...paquetes.map((p) => p.empresaId)])];
    const empresas = await prisma.empresa.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true } });
    return {
      appGlobal: appGlobalConfigurada(),
      empresas: ids
        .map((id) => {
          const s: any = solicitudes.find((x: any) => x.empresaId === id);
          const c = configs.find((x) => x.empresaId === id);
          return {
            empresaId: id,
            empresa: empresas.find((e) => e.id === id)?.nombre ?? "(empresa eliminada)",
            solicitud: s ? { ...s, tieneRut: !!s.rutNombre } : null,
            conectada: !!c?.activo,
            conexion: c ? { ok: c.ultimaPruebaOk, mensaje: c.ultimaPruebaMensaje } : null,
            disponibles: paquetes.filter((p) => p.empresaId === id).reduce((a, p) => a + Math.max(0, p.cantidad - p.usadas), 0),
            emitidas: emitidas.find((e) => e.empresaId === id)?._count._all ?? 0,
          };
        })
        .sort((a, b) => (a.solicitud?.estado === "ENVIADA" ? -1 : 0) - (b.solicitud?.estado === "ENVIADA" ? -1 : 0)),
    };
  });

  // Todas las empresas (para conectar una que no haya enviado solicitud o regalarle facturas).
  app.get("/facturacion/admin/empresas", async (request, reply) => {
    if (!(await esDueno(request.user.usuarioId))) return reply.code(403).send({ error: "Solo el dueño de la plataforma" });
    const { q } = request.query as { q?: string };
    return prisma.empresa.findMany({
      where: q ? { nombre: { contains: q, mode: "insensitive" } } : {},
      select: { id: true, nombre: true },
      orderBy: { nombre: "asc" },
      take: 50,
    });
  });

  app.get("/facturacion/admin/solicitudes/:empresaId/rut", async (request, reply) => {
    if (!(await esDueno(request.user.usuarioId))) return reply.code(403).send({ error: "Solo el dueño de la plataforma" });
    const { empresaId } = request.params as { empresaId: string };
    const s = await prisma.solicitudFacturacion.findUnique({ where: { empresaId }, select: { rutDatos: true, rutNombre: true } });
    if (!s?.rutDatos) return reply.code(404).send({ error: "No hay RUT" });
    reply.header("Content-Type", "application/pdf");
    reply.header("Content-Disposition", `inline; filename="${(s.rutNombre ?? "RUT.pdf").replace(/[^\w.\- ]/g, "_")}"`);
    return reply.send(Buffer.from(s.rutDatos));
  });

  app.patch("/facturacion/admin/solicitudes/:empresaId", async (request, reply) => {
    if (!(await esDueno(request.user.usuarioId))) return reply.code(403).send({ error: "Solo el dueño de la plataforma" });
    const { empresaId } = request.params as { empresaId: string };
    const body = z
      .object({ estado: z.enum(ESTADOS_SOLICITUD).optional(), notaAdmin: z.string().trim().max(1000).nullable().optional() })
      .safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "Datos inválidos" });
    const r = await prisma.solicitudFacturacion.updateMany({ where: { empresaId }, data: body.data });
    if (r.count === 0) return reply.code(404).send({ error: "Esa empresa no ha enviado solicitud" });
    return { ok: true };
  });

  // Conectar una empresa con su cuenta de TFactura (claves cifradas) y probar la conexión.
  app.put("/facturacion/admin/empresas/:empresaId/conexion", async (request, reply) => {
    if (!(await esDueno(request.user.usuarioId))) return reply.code(403).send({ error: "Solo el dueño de la plataforma" });
    const { empresaId } = request.params as { empresaId: string };
    const empresa = await prisma.empresa.findUnique({ where: { id: empresaId }, select: { id: true } });
    if (!empresa) return reply.code(404).send({ error: "Empresa no encontrada" });
    const parsed = ConfigSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "Datos inválidos" });
    const { preciosIncluyenIva, ...resto } = parsed.data;
    // TFactura confirmó que la clave pública es distinta en cada cuenta: siempre se piden las 4.
    const propias = !!(resto.usuario && resto.password && resto.clavePublica);
    if (!propias) {
      return reply.code(400).send({
        error: "Escribe las 4 claves de la cuenta de TFactura de esta empresa (en TFactura: Aplicaciones → API).",
      });
    }
    const credenciales: CredencialesTFactura = propias ? (resto as CredencialesTFactura) : { ...appGlobal()!, identificador: resto.identificador };

    let mensaje: string;
    try {
      const prueba = await probarConexion(empresaId, credenciales);
      mensaje = resumenConfig(prueba.config);
    } catch (err) {
      if (!(err instanceof ErrorTFactura)) console.error("[facturacion] Error probando la conexión:", err);
      return reply.code(400).send({ error: `No se pudo conectar con TFactura: ${err instanceof Error ? err.message : String(err)}` });
    }

    // Con la aplicación general solo se guarda el identificador de la empresa.
    const cifradas = propias
      ? cifrarCredenciales(credenciales)
      : { ...cifrarCredenciales({ usuario: "", password: "", clavePublica: "", identificador: resto.identificador }), usuarioCifrado: "", passwordCifrado: "", clavePublicaCifrada: "" };
    const datos = {
      ...cifradas,
      activo: true,
      ...(preciosIncluyenIva !== undefined ? { preciosIncluyenIva } : {}),
      ultimaPrueba: new Date(),
      ultimaPruebaOk: true,
      ultimaPruebaMensaje: mensaje,
    };
    await prisma.facturacionConfig.upsert({ where: { empresaId }, create: { empresaId, ...datos }, update: datos });
    await prisma.solicitudFacturacion.updateMany({ where: { empresaId }, data: { estado: "LISTA" } });
    registrarAuditoria({
      empresaId,
      usuarioId: request.user.usuarioId,
      accion: "FACTURACION_CONECTADA",
      entidad: "FacturacionConfig",
      entidadId: empresaId,
      detalle: "Cuenta de TFactura conectada por el dueño de CENTRALA",
    });
    return { ok: true, mensaje };
  });

  app.post("/facturacion/admin/empresas/:empresaId/probar", async (request, reply) => {
    if (!(await esDueno(request.user.usuarioId))) return reply.code(403).send({ error: "Solo el dueño de la plataforma" });
    const { empresaId } = request.params as { empresaId: string };
    const credenciales = await credencialesDe(empresaId);
    if (!credenciales) return reply.code(404).send({ error: "Esa empresa no está conectada" });
    let ok = false;
    let mensaje: string;
    try {
      mensaje = resumenConfig((await probarConexion(empresaId, credenciales)).config);
      ok = true;
    } catch (err) {
      mensaje = err instanceof Error ? err.message : String(err);
    }
    await prisma.facturacionConfig.update({
      where: { empresaId },
      data: { ultimaPrueba: new Date(), ultimaPruebaOk: ok, ultimaPruebaMensaje: mensaje },
    });
    return { ok, mensaje };
  });

  app.delete("/facturacion/admin/empresas/:empresaId/conexion", async (request, reply) => {
    if (!(await esDueno(request.user.usuarioId))) return reply.code(403).send({ error: "Solo el dueño de la plataforma" });
    const { empresaId } = request.params as { empresaId: string };
    await prisma.facturacionConfig.updateMany({ where: { empresaId }, data: { activo: false } });
    await prisma.solicitudFacturacion.updateMany({ where: { empresaId, estado: "LISTA" }, data: { estado: "EN_HABILITACION" } });
    return { ok: true };
  });

  // Comprar un paquete: crea el pago en Wompi. Al aprobarse, el webhook carga las facturas.
  app.post("/facturacion/comprar", async (request, reply) => {
    const { empresaId, usuarioId } = request.user;
    if (!puedeConfigurar(request.user.permisos)) {
      return reply.code(403).send({ error: "Solo el administrador puede comprar paquetes" });
    }
    const { paquete } = (request.body ?? {}) as { paquete?: string };
    if (!paquete || !(paquete in PAQUETES)) return reply.code(400).send({ error: "Paquete inválido" });
    const def = PAQUETES[paquete as TipoPaquete];
    const conexion = await prisma.facturacionConfig.findUnique({ where: { empresaId }, select: { activo: true } });
    if (!conexion?.activo) {
      return reply.code(409).send({ error: "Podrás comprar tu paquete cuando tu facturación electrónica esté activa." });
    }

    const usuario = await prisma.usuario.findUnique({ where: { id: usuarioId }, select: { email: true, nombre: true } });
    const referenciaPago = `FE-${paquete}-${empresaId.slice(0, 8)}-${Date.now()}`.toUpperCase();
    const checkout = await wompiService.crearOrdenPago({
      empresaId,
      referenciaPago,
      tipoPlan: "FACTURACION_ELECTRONICA",
      monto: def.precio,
      email: usuario?.email ?? "",
      nombre: usuario?.nombre ?? "",
      redirectPath: `/facturacion?pago=${encodeURIComponent(referenciaPago)}`,
    });
    await prisma.pago.create({
      data: {
        empresaId,
        referenciaPago,
        estado: "PENDIENTE",
        monto: def.precio,
        tipoPlan: "FACTURACION_ELECTRONICA",
        datosRegistro: JSON.stringify({ tipoCompra: "FACTURACION_ELECTRONICA", paquete }),
      },
    });
    return { url: checkout.url, referenciaPago };
  });

  // Estado de un pago de paquete (al volver de Wompi).
  app.get("/facturacion/pagos/:referencia", async (request, reply) => {
    const { empresaId } = request.user;
    const { referencia } = request.params as { referencia: string };
    const pago = await prisma.pago.findFirst({ where: { referenciaPago: referencia, empresaId } });
    if (!pago) return reply.code(404).send({ error: "Pago no encontrado" });
    const paquete = await prisma.paqueteFacturacion.findUnique({ where: { referenciaPago: referencia } });
    return { estado: pago.estado, acreditado: !!paquete };
  });

  // Emitir la factura electrónica de una venta (desde el POS al cobrar, o después desde Ventas).
  app.post("/facturacion/ventas/:ventaId/emitir", async (request, reply) => {
    const { empresaId, usuarioId } = request.user;
    if (!request.user.permisos.includes("ventas.crear") && !request.user.permisos.includes("ventas.editar")) {
      return reply.code(403).send({ error: "No tienes permiso para facturar" });
    }
    const { ventaId } = request.params as { ventaId: string };
    try {
      const comprobante = await solicitarFacturaVenta(empresaId, ventaId);
      registrarAuditoria({
        empresaId,
        usuarioId,
        accion: "FACTURA_ELECTRONICA_SOLICITADA",
        entidad: "Venta",
        entidadId: ventaId,
        detalle: "Factura electrónica en cola",
      });
      const saldo = await saldoFacturacion(empresaId);
      return { comprobante: comprobanteDto(comprobante), disponibles: saldo.disponibles };
    } catch (err) {
      if (err instanceof ErrorFacturacion) return reply.code(err.status).send({ error: err.message });
      throw err;
    }
  });

  // Comprobantes de una venta (para el recibo y el detalle de la venta).
  app.get("/facturacion/ventas/:ventaId", async (request) => {
    const { empresaId } = request.user;
    const { ventaId } = request.params as { ventaId: string };
    const lista = await prisma.comprobanteElectronico.findMany({
      where: { empresaId, ventaId },
      orderBy: { creadoEn: "asc" },
    });
    return lista.map(comprobanteDto);
  });

  app.get("/facturacion/comprobantes", async (request) => {
    const { empresaId } = request.user;
    const q = request.query as { estado?: string; desde?: string; hasta?: string; limite?: string };
    const where: any = { empresaId };
    if (q.estado) where.estado = q.estado;
    if (q.desde || q.hasta) {
      where.creadoEn = {
        ...(q.desde ? { gte: new Date(q.desde) } : {}),
        ...(q.hasta ? { lte: new Date(q.hasta) } : {}),
      };
    }
    const lista = await prisma.comprobanteElectronico.findMany({
      where,
      orderBy: { creadoEn: "desc" },
      take: Math.min(Number(q.limite) || 100, 500),
    });
    const ventas = await prisma.venta.findMany({
      where: { id: { in: [...new Set(lista.map((c) => c.ventaId))] } },
      select: { id: true, consecutivo: true, total: true, fecha: true, cliente: { select: { nombre: true } } },
    });
    const porId = new Map(ventas.map((v) => [v.id, v]));

    // Uso del mes actual.
    const inicioMes = new Date();
    inicioMes.setDate(1);
    inicioMes.setHours(0, 0, 0, 0);
    const usadasMes = await prisma.comprobanteElectronico.count({
      where: { empresaId, creadoEn: { gte: inicioMes }, paqueteId: { not: null } },
    });

    return {
      usadasMes,
      comprobantes: lista.map((c) => {
        const v = porId.get(c.ventaId);
        return {
          ...comprobanteDto(c),
          venta: v
            ? { consecutivo: v.consecutivo, total: Number(v.total), fecha: v.fecha, cliente: v.cliente?.nombre ?? null }
            : null,
        };
      }),
    };
  });

  // Reintentar un comprobante con error (vuelve a tomar 1 factura del paquete).
  app.post("/facturacion/comprobantes/:id/reintentar", async (request, reply) => {
    const { empresaId } = request.user;
    const { id } = request.params as { id: string };
    const c = await prisma.comprobanteElectronico.findFirst({ where: { id, empresaId } });
    if (!c) return reply.code(404).send({ error: "Comprobante no encontrado" });
    if (c.estado === "EMITIDA") return reply.code(400).send({ error: "Este comprobante ya fue emitido" });
    if (c.estado === "ENVIANDO" || c.estado === "VALIDANDO") {
      return reply.code(400).send({ error: "Se está enviando o la DIAN la está validando en este momento" });
    }

    let paqueteId = c.paqueteId;
    if (!paqueteId) {
      paqueteId = await consumirFactura(empresaId);
      if (!paqueteId) {
        return reply.code(402).send({ error: "Se acabaron las facturas electrónicas. Compra una recarga para seguir." });
      }
    }
    await prisma.comprobanteElectronico.update({
      where: { id },
      data: { estado: "PENDIENTE", paqueteId, intentos: 0, proximoIntento: new Date(), ultimoError: null },
    });
    await procesarComprobante(id);
    const actualizado = await prisma.comprobanteElectronico.findUniqueOrThrow({ where: { id } });
    return comprobanteDto(actualizado);
  });

  // ---------- Dueño de la plataforma ----------

  const verificarDueno = async (usuarioId: string) => {
    const u = await prisma.usuario.findUnique({ where: { id: usuarioId }, select: { email: true } });
    return !!u && esSuperAdmin(u);
  };

  // Resumen de todas las empresas: saldo, paquetes y uso.
  app.get("/facturacion/admin/resumen", async (request, reply) => {
    if (!(await verificarDueno(request.user.usuarioId))) return reply.code(403).send({ error: "Solo el dueño de la plataforma" });
    const ahora = new Date();
    const [paquetes, configs] = await Promise.all([
      prisma.paqueteFacturacion.findMany({ orderBy: { creadoEn: "desc" } }),
      prisma.facturacionConfig.findMany({ select: { empresaId: true, activo: true } }),
    ]);
    const ids = [...new Set([...paquetes.map((p) => p.empresaId), ...configs.map((c) => c.empresaId)])];
    const empresas = await prisma.empresa.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true } });
    const emitidas = await prisma.comprobanteElectronico.groupBy({
      by: ["empresaId"],
      where: { estado: "EMITIDA" },
      _count: { _all: true },
    });
    return empresas.map((e) => {
      const propios = paquetes.filter((p) => p.empresaId === e.id);
      const vigentes = propios.filter((p) => p.venceEn > ahora);
      return {
        empresaId: e.id,
        empresa: e.nombre,
        conectada: !!configs.find((c) => c.empresaId === e.id)?.activo,
        disponibles: vigentes.reduce((acc, p) => acc + Math.max(0, p.cantidad - p.usadas), 0),
        emitidas: emitidas.find((x) => x.empresaId === e.id)?._count._all ?? 0,
        pagado: propios.reduce((acc, p) => acc + Number(p.precio), 0),
        ultimoPaquete: propios[0] ? { tipo: propios[0].tipo, creadoEn: propios[0].creadoEn, periodoHasta: propios[0].periodoHasta } : null,
      };
    });
  });

  // Regalar facturas de cortesía a una empresa (para pruebas o compensaciones).
  app.post("/facturacion/admin/cortesia", async (request, reply) => {
    if (!(await verificarDueno(request.user.usuarioId))) return reply.code(403).send({ error: "Solo el dueño de la plataforma" });
    const body = z
      .object({ empresaId: z.string().min(1), cantidad: z.number().int().min(1).max(1000) })
      .safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "Datos inválidos" });
    const empresa = await prisma.empresa.findUnique({ where: { id: body.data.empresaId }, select: { id: true } });
    if (!empresa) return reply.code(404).send({ error: "Empresa no encontrada" });
    const dia = 24 * 60 * 60_000;
    const p = await prisma.paqueteFacturacion.create({
      data: {
        empresaId: body.data.empresaId,
        tipo: "CORTESIA",
        cantidad: body.data.cantidad,
        precio: 0,
        periodoHasta: new Date(Date.now() + 30 * dia),
        venceEn: new Date(Date.now() + 60 * dia),
      },
    });
    return p;
  });
}
