import type { FastifyRequest, FastifyReply } from "fastify";
import { recompensarReferido, registrarReferido } from "../lib/referidos.js";
import { prisma } from "../lib/prisma.js";
import { enviarEmailBienvenida } from "../services/emailService.js";
import crypto from "crypto";
import { acreditarPaquete, PAQUETES } from "../lib/facturacion.js";
import { validarCorreoNuevo } from "../lib/correos.js";
import { calcularNuevoVencimiento } from "../lib/suscripcion.js";
import { facturarCobroEnSegundoPlano } from "../lib/facturacion-centrala.js";
import { registrarUsoCupon } from "../lib/cupones.js";
import { esPagoExterno, procesarPagoExterno } from "../lib/pagos-web.js";


/**
 * POST /api/wompi-webhook (y /api/pagos/webhook)
 * Solo procesa eventos firmados por Wompi. Sin firma válida no se toca la base de datos.
 */
export async function webhookWompi(request: FastifyRequest, reply: FastifyReply) {
  try {
    const body = request.body as any;
    const { event, data, signature } = body;
    const transaction = data?.transaction || data;

    if (!validarSignatureWebhook(body, signature)) {
      console.error("🚫 Webhook Wompi rechazado: firma inválida");
      return reply.status(401).send({ error: "Firma inválida" });
    }

    if (event === "transaction.updated" && transaction?.status === "APPROVED") {
      await procesarPagoAprobado(transaction);
    }

    return reply.send({ received: true });
  } catch (error) {
    console.error("❌ Error en webhook Wompi:", error);
    return reply.status(500).send({ error: "Error procesando webhook" });
  }
}

async function procesarPagoAprobado(transaccion: any) {
  const { reference, amount_in_cents, id } = transaccion;

  const pago = await prisma.pago.findUnique({ where: { referenciaPago: reference } });
  if (!pago) {
    // Pago hecho fuera de CENTRALA (botón o link de pago de la página web).
    if (esPagoExterno(reference)) {
      const r = await procesarPagoExterno(transaccion);
      console.log(`🌐 Pago desde la web ${reference}: ${r.accion} (${r.detalle})`);
      return;
    }
    console.warn(`⚠️ Pago no encontrado: ${reference}`);
    return;
  }

  if (Number(amount_in_cents) !== Math.round(Number(pago.monto) * 100)) {
    throw new Error(`Monto no coincide para ${reference}: recibido ${amount_in_cents}`);
  }

  // Reclamo atómico: solo un webhook procesa un pago PENDIENTE (idempotencia ante reintentos de Wompi)
  const reclamado = await prisma.pago.updateMany({
    where: { referenciaPago: reference, estado: "PENDIENTE" },
    data: { estado: "COMPLETADO", transaccionId: id, fechaPago: new Date() },
  });
  if (reclamado.count === 0) {
    console.log(`ℹ️ Pago ya procesado: ${reference}`);
    return;
  }

  try {
    await aplicarPagoAprobado(pago, reference);
  } catch (error) {
    await prisma.pago.updateMany({
      where: { referenciaPago: reference, estado: "COMPLETADO", transaccionId: id },
      data: { estado: "PENDIENTE", transaccionId: null, fechaPago: null },
    });
    throw error;
  }
  await registrarUsoCupon(pago.cuponCodigo);
  // Factura electrónica de CENTRALA por este cobro (si su cuenta de TFactura está conectada).
  facturarCobroEnSegundoPlano(pago.id);
}

async function aplicarPagoAprobado(pago: { empresaId: string | null; datosRegistro: string | null; referenciaPago: string; monto: unknown; tipoPlan: string }, reference: string) {
  {
    const datosRegistro = pago.datosRegistro ? JSON.parse(pago.datosRegistro) : {};

    if (datosRegistro.tipoCompra === "FACTURACION_ELECTRONICA") {
      if (!pago.empresaId || !(datosRegistro.paquete in PAQUETES)) {
        throw new Error(`Compra de facturas sin empresa o paquete válido: ${reference}`);
      }
      await acreditarPaquete(pago.empresaId, datosRegistro.paquete, pago.referenciaPago, Number(pago.monto));
      return;
    }

    if (datosRegistro.tipoCompra === "USUARIOS_ADICIONALES") {
      await procesarUsuariosAdicionales(pago.empresaId, datosRegistro);
      return;
    }

    const esRenovacion = !!pago.empresaId && !pago.empresaId.startsWith("temp-");
    if (esRenovacion) {
      // Si renueva antes de vencer, los días que le quedaban se conservan.
      const actual = await prisma.empresa.findUnique({ where: { id: pago.empresaId! }, select: { fechaVencimiento: true } });
      await prisma.empresa.update({
        where: { id: pago.empresaId! },
        data: {
          planSuscripcion: pago.tipoPlan,
          plan: pago.tipoPlan,
          tipo_licencia: pago.tipoPlan,
          fechaVencimiento: calcularNuevoVencimiento(pago.tipoPlan, actual?.fechaVencimiento),
          estado: "activa",
        },
      });
      await recompensarReferido(pago.empresaId, pago.tipoPlan);
      return;
    }

    await crearEmpresaDesdeRegistro(pago.referenciaPago, datosRegistro, pago.tipoPlan);
  }
}

async function procesarUsuariosAdicionales(empresaId: string | null, datosRegistro: any) {
  const cantidadUsuarios = Number(datosRegistro.cantidadUsuarios) || 0;
  if (!empresaId || cantidadUsuarios < 1) return;

  await prisma.empresa.update({
    where: { id: empresaId },
    data: { limiteUsuarios: { increment: cantidadUsuarios } },
  });

  const du = datosRegistro.datosUsuario;
  const correoDu = du?.email ? await validarCorreoNuevo(du.email) : null;
  if (du?.email && correoDu && !correoDu.ok) {
    console.error(`⚠️ No se creó el usuario adicional ${du.email}: ${correoDu.error}`);
  }
  if (du?.nombre && correoDu?.ok && du?.passwordHash) {
    try {
      await prisma.usuario.create({
        data: {
          empresaId,
          nombre: du.nombre,
          email: correoDu.email,
          passwordHash: du.passwordHash,
          rol: du.rol || "CAJERO",
          permisos: du.permisos || [],
          activo: true,
        },
      });
    } catch (error: any) {
      console.error("⚠️ Pago confirmado pero no se pudo crear el usuario adicional:", {
        email: du.email,
        mensaje: error?.message,
      });
    }
  }
}

async function crearEmpresaDesdeRegistro(referenciaPago: string, datosRegistro: any, tipoPlanPago: string) {
  const { empresaNombre, adminNombre, adminEmail, adminPasswordHash, celular } = datosRegistro;
  if (!empresaNombre || !adminNombre || !adminEmail || !adminPasswordHash) {
    throw new Error(`Datos de registro incompletos para ${referenciaPago}`);
  }
  const correo = await validarCorreoNuevo(adminEmail);
  if (!correo.ok) {
    throw new Error(`El email ${adminEmail} no se puede usar: ${correo.error} (pago ${referenciaPago})`);
  }

  const tipoPlan = datosRegistro.tipoPlan || tipoPlanPago;

  const empresa = await prisma.$transaction(async (tx) => {
    const nuevaEmpresa = await tx.empresa.create({
      data: {
        nombre: empresaNombre,
        plan: tipoPlan,
        planSuscripcion: tipoPlan,
        fechaVencimiento: calcularFechaVencimiento(tipoPlan),
        celular: typeof celular === "string" && celular ? celular : null,
        activo: true,
      },
    });
    await tx.usuario.create({
      data: {
        empresaId: nuevaEmpresa.id,
        nombre: adminNombre,
        email: correo.email,
        passwordHash: adminPasswordHash,
        rol: "ADMIN",
        activo: true,
        permisos: [],
      },
    });
    await tx.sucursal.create({
      data: { empresaId: nuevaEmpresa.id, nombre: "Sucursal Principal", tipo: "FISICA", activo: true },
    });
    return nuevaEmpresa;
  });

  await prisma.pago.update({
    where: { referenciaPago },
    data: { empresaId: empresa.id },
  });
  // Si llegó invitado por otro negocio, queda anotado y (al ser un pago) los dos ganan sus días.
  await registrarReferido(empresa.id, datosRegistro.ref);
  await recompensarReferido(empresa.id, tipoPlan);

  try {
    await enviarEmailBienvenida(adminEmail, empresaNombre, adminNombre);
  } catch (error: any) {
    console.error("⚠️ Cuenta creada pero falló el correo de bienvenida:", { email: adminEmail, mensaje: error?.message });
  }
}

/**
 * Calcular fecha de vencimiento según el tipo de plan
 */
function calcularFechaVencimiento(tipoPlan: string): Date {
  const ahora = new Date();

  if (tipoPlan === "TRIAL_5D") {
    ahora.setDate(ahora.getDate() + 5);
  } else if (tipoPlan === "MENSUAL") {
    ahora.setDate(ahora.getDate() + 30);
  } else if (tipoPlan === "TRIMESTRAL") {
    ahora.setDate(ahora.getDate() + 90);
  } else if (tipoPlan === "SEMESTRAL") {
    ahora.setDate(ahora.getDate() + 180);
  } else if (tipoPlan === "ANUAL") {
    ahora.setFullYear(ahora.getFullYear() + 1);
  }

  return ahora;
}

/**
 * Validar firma del webhook de Wompi
 * Hash = SHA256(property1_value + property2_value + ... + timestamp + WOMPI_EVENTS_SECRET)
 */
function validarSignatureWebhook(payload: any, signatureObj: any): boolean {
  try {
    const eventsSecret = process.env.WOMPI_EVENTS_SECRET || "";
    if (!eventsSecret) {
      console.error("⚠️ WOMPI_EVENTS_SECRET no configurada - no se pueden validar webhooks");
      return false;
    }

    if (!signatureObj?.checksum || !Array.isArray(signatureObj?.properties) || !payload?.data || !payload?.timestamp) {
      return false;
    }

    const { timestamp } = payload;
    const { properties, checksum } = signatureObj;
    const transaction = payload.data?.transaction || payload.data;

    let dataToSign = "";
    for (const prop of properties) {
      const key = String(prop).replace("transaction.", "");
      const value = transaction?.[key];
      if (value === undefined) return false;
      dataToSign += value;
    }

    dataToSign += timestamp + eventsSecret;

    const calculado = crypto.createHash("sha256").update(dataToSign).digest("hex");
    return checksum === calculado;
  } catch (error) {
    console.error("❌ Error validando firma del webhook:", error);
    return false;
  }
}
