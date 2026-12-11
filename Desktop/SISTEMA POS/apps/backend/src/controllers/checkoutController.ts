/**
 * Controller para manejo de checkout y pagos
 */

import type { FastifyRequest, FastifyReply } from "fastify";
import { prisma } from "../lib/prisma.js";
import { validarCupon } from "../lib/cupones.js";
import { wompiService } from "../services/wompiService.js";
import { crearLicenciaPagada, registrarPago } from "../services/licenseService.js";
import { hashPassword } from "../lib/password.js";
import { configPruebaGratis } from "../lib/prueba-gratis.js";
import { permisosEfectivos } from "../middleware/authMiddleware.js";
import { PERMISOS, PERMISOS_POR_ROL } from "@sistema-pos/shared";
import { validarCorreoNuevo } from "../lib/correos.js";


async function construirDatosUsuarioSeguro(datos: any) {
  const { nombre, email, password, rol, permisos } = datos ?? {};
  if (!nombre || !email || typeof password !== "string" || password.length < 8) return null;
  const rolFinal = typeof rol === "string" && rol !== "ADMIN" && rol in PERMISOS_POR_ROL ? rol : "CAJERO";
  const permisosFinales = Array.isArray(permisos)
    ? permisos.filter((p: unknown): p is string => typeof p === "string" && (PERMISOS as readonly string[]).includes(p))
    : [];
  return { nombre, email, rol: rolFinal, permisos: permisosFinales, passwordHash: await hashPassword(password) };
}

/**
 * GET /api/checkout/planes
 * Obtener lista de planes disponibles
 */
export async function obtenerPlanes(
  request: FastifyRequest,
  reply: FastifyReply
) {
  try {
    // Solo los planes de suscripción que estén activos (no los paquetes de usuarios ni de facturas).
    const planes = await prisma.precioPlan.findMany({
      where: { activo: true, tipoPlan: { in: ["TRIAL_5D", "MENSUAL", "TRIMESTRAL", "SEMESTRAL", "ANUAL"] } },
      orderBy: { diasDuracion: "asc" },
    });

    return reply.send({
      success: true,
      pruebaGratis: await configPruebaGratis(),
      planes: planes.map((p) => ({
        tipoPlan: p.tipoPlan,
        precio: Number(p.precio),
        descuento: Number(p.descuento),
        precioFinal: Number(p.precioFinal),
        diasDuracion: p.diasDuracion,
        precioXUsuarioAdicional: Number(p.precioXUsuarioAdicional),
      })),
    });
  } catch (error) {
    console.error("Error obteniendo planes:", error);
    return reply.status(500).send({
      error: "Error al obtener planes",
    });
  }
}

/**
 * POST /api/checkout/usuarios-adicionales
 * Crear orden de pago para comprar usuarios adicionales ($10,000 COP c/u)
 * Requiere autenticación (usuario debe tener token JWT)
 */
export async function crearCheckoutUsuarios(
  request: FastifyRequest,
  reply: FastifyReply
) {
  try {
    console.log(`\n🛒 POST /checkout/usuarios-adicionales`);
    const usuario = (request as any).usuario;
    const empresaId = (request as any).empresaId as string | undefined;
    const { cantidadUsuarios, datosUsuario } = request.body as any;

    if (!usuario || !permisosEfectivos(usuario).includes("usuarios.administrar")) {
      return reply.status(403).send({ error: "No tienes permiso para administrar usuarios" });
    }

    console.log(`  Usuario autenticado: ${usuario ? usuario.email : "NO"}`);
    console.log(`  empresaId: ${empresaId || "NO"}`);
    console.log(`  cantidadUsuarios: ${cantidadUsuarios}`);
    console.log(`  datosUsuario.nombre: ${datosUsuario?.nombre || "NO"}`);

    // Validar que tengamos empresaId (puede venir del usuario autenticado o del body)
    if (!empresaId) {
      console.warn(`  ❌ Falló: no hay empresaId disponible`);
      return reply.status(400).send({ error: "empresaId requerido" });
    }

    // Validar cantidad
    if (!cantidadUsuarios || cantidadUsuarios < 1 || cantidadUsuarios > 100) {
      return reply.status(400).send({ error: "Cantidad de usuarios inválida (1-100)" });
    }

    // Verificar que la empresa exista
    const empresa = await prisma.empresa.findUnique({
      where: { id: empresaId },
    });

    if (!empresa) {
      console.warn(`  ❌ Empresa no encontrada: ${empresaId}`);
      return reply.status(404).send({ error: "Empresa no encontrada" });
    }

    // Si no hay usuario autenticado, al menos verificamos que la empresa existe
    // Para flujos donde el usuario envía empresaId válido
    if (!usuario) {
      console.warn(`  ⚠️ No hay usuario autenticado, pero empresaId válida: ${empresaId}`);
    }

    // Precio fijo: $10,000 COP por usuario
    const precioPorUsuario = 10000;
    const montoTotal = precioPorUsuario * cantidadUsuarios;

    const datosUsuarioSeguro = datosUsuario ? await construirDatosUsuarioSeguro(datosUsuario) : null;
    if (datosUsuario && !datosUsuarioSeguro) {
      return reply.status(400).send({ error: "Datos de usuario inválidos (contraseña mínimo 8 caracteres)" });
    }

    // Crear orden de pago
    const referenciaPago = `USU-${empresaId}-${Date.now()}`;

    const checkoutData = await wompiService.crearOrdenPago({
      empresaId,
      referenciaPago,
      tipoPlan: "USUARIOS_ADICIONALES",
      monto: montoTotal,
      usuariosAdicionales: cantidadUsuarios,
      email: usuario.email,
      nombre: usuario.nombre,
      telefono: "",
    });

    // Guardar transacción pendiente + datos del usuario si se proporciona
    const datosRegistroObj = {
      tipoCompra: "USUARIOS_ADICIONALES",
      cantidadUsuarios,
      datosUsuario: datosUsuarioSeguro,
    };

    const pago = await prisma.pago.create({
      data: {
        empresaId,
        referenciaPago,
        estado: "PENDIENTE",
        monto: montoTotal,
        tipoPlan: "USUARIOS_ADICIONALES",
        usuariosAdicionales: cantidadUsuarios,
        datosRegistro: JSON.stringify(datosRegistroObj),
      },
    });

    console.log(`📝 Pago de usuarios creado: ${referenciaPago}`);
    console.log(`  Cantidad: ${cantidadUsuarios}`);
    console.log(`  Monto: $${montoTotal} COP`);
    console.log(`  Con datos de usuario: ${datosUsuario ? "SÍ" : "NO"}`);

    return reply.send({
      success: true,
      checkout: {
        url: checkoutData.url,
        referenciaPago: checkoutData.referenciaPago,
        monto: checkoutData.monto,
        tipoPlan: "USUARIOS_ADICIONALES",
        cantidadUsuarios,
      },
    });
  } catch (error: any) {
    console.error("Error creando checkout de usuarios:", error?.response?.data || error?.message || error);
    return reply.status(500).send({
      error: "Error al crear checkout",
      detalles: error?.response?.data?.message || error?.message || "Error desconocido",
    });
  }
}

/**
 * POST /api/checkout/crear
 * Crear una orden de pago
 * Funciona en dos modos:
 * 1. Autenticado: usuario existente con empresaId
 * 2. Registro: nuevo usuario sin autenticación, envía email y nombre
 */
export async function crearCheckout(
  request: FastifyRequest,
  reply: FastifyReply
) {
  try {
    const usuario = (request as any).usuario;
    const empresaIdAuth = (request as any).empresaId;
    const { tipoPlan, usuariosAdicionales: usuariosPedidos = 0, email, nombre, isRegistration, empresaNombre, password, cupon, celular, ref } = request.body as any;
    const usuariosAdicionales = Math.max(0, Math.min(100, Math.floor(Number(usuariosPedidos) || 0)));
    const celularLimpio = typeof celular === "string" ? celular.replace(/[^\d+]/g, "") : "";

    // Validar plan
    if (!["TRIAL_5D", "MENSUAL", "TRIMESTRAL", "SEMESTRAL", "ANUAL"].includes(tipoPlan)) {
      return reply.status(400).send({ error: "Plan inválido" });
    }

    // Determinar si es renovación (usuario autenticado + empresaId)
    const isRenovacion = !isRegistration && !!empresaIdAuth;

    let userEmail = usuario?.email;
    let userName = usuario?.nombre;
    let actualEmpresaId = empresaIdAuth;

    if (isRegistration) {
      if (!email || !nombre || !empresaNombre) {
        return reply.status(400).send({ error: "Email, nombre y empresa requeridos para registro" });
      }
      if (typeof password !== "string" || password.length < 8) {
        return reply.status(400).send({ error: "La contraseña debe tener al menos 8 caracteres" });
      }
      if (celularLimpio.replace(/\D/g, "").length < 10) {
        return reply.status(400).send({ error: "Escribe un número de celular válido (10 dígitos)" });
      }
      const correo = await validarCorreoNuevo(email);
      if (!correo.ok) return reply.status(correo.codigo).send({ error: correo.error });
      if (await prisma.empresa.findFirst({ where: { nombre: empresaNombre } })) {
        return reply.status(409).send({ error: "El nombre de la empresa ya está registrado" });
      }
      userEmail = correo.email;
      userName = nombre;
      // En modo registro, generar un ID temporal para la empresa
      actualEmpresaId = `temp-${Date.now()}`;
    } else if (isRenovacion) {
      // Flujo de renovación: usuario autenticado, usar empresaId
      if (!actualEmpresaId) {
        return reply.status(400).send({ error: "ID de empresa no proporcionado para renovación" });
      }

      // Verificar que la empresa exista
      const empresa = await prisma.empresa.findUnique({
        where: { id: actualEmpresaId },
      });

      if (!empresa) {
        return reply.status(404).send({ error: "Empresa no encontrada" });
      }
    } else {
      // Flujo sin autenticación (debería ser registro)
      return reply.status(400).send({ error: "Flujo inválido" });
    }

    // Obtener precio del plan
    const precioPlan = await prisma.precioPlan.findUnique({
      where: { tipoPlan },
    });

    if (!precioPlan || !precioPlan.activo) {
      return reply.status(404).send({ error: "Ese plan no está disponible" });
    }

    // Calcular monto total
    const precioFinal = typeof precioPlan.precioFinal === "number"
      ? precioPlan.precioFinal
      : Number(precioPlan.precioFinal);
    const precioXUsuario = typeof precioPlan.precioXUsuarioAdicional === "number"
      ? precioPlan.precioXUsuarioAdicional
      : Number(precioPlan.precioXUsuarioAdicional);
    // Cupón de descuento (sobre el valor del plan, no sobre los usuarios adicionales).
    let descuentoCupon = 0;
    let cuponCodigo: string | null = null;
    if (cupon) {
      const r = await validarCupon(cupon, tipoPlan, precioFinal, actualEmpresaId ?? null);
      if (!r.ok) return reply.status(400).send({ error: r.error });
      descuentoCupon = r.descuento ?? 0;
      cuponCodigo = r.codigo ?? null;
    }
    const montoTotal = precioFinal - descuentoCupon + (usuariosAdicionales * precioXUsuario);

    // Crear orden de pago
    const referenciaPago = `POS-${actualEmpresaId}-${Date.now()}`;

    const checkoutData = await wompiService.crearOrdenPago({
      empresaId: actualEmpresaId,
      referenciaPago,
      tipoPlan,
      monto: montoTotal,
      usuariosAdicionales,
      email: userEmail,
      nombre: userName,
      telefono: isRegistration ? celularLimpio : "",
    });

    // En modo registro, preparar datos temporales para guardar en Pago
    let datosRegistroJson: string | undefined;
    if (isRegistration) {
      datosRegistroJson = JSON.stringify({
        empresaNombre,
        adminNombre: userName,
        adminEmail: userEmail,
        adminPasswordHash: await hashPassword(password),
        celular: celularLimpio,
        tipoPlan,
        ref: typeof ref === "string" ? ref.slice(0, 20) : undefined,
      });
      console.log(`📝 Datos de registro preparados para referencia: ${referenciaPago}`);
    }

    // Guardar referencia de pago en base de datos
    const pago = await prisma.pago.create({
      data: {
        empresaId: actualEmpresaId,
        referenciaPago,
        estado: "PENDIENTE",
        monto: montoTotal,
        tipoPlan,
        usuariosAdicionales,
        datosRegistro: datosRegistroJson,
        cuponCodigo,
        descuentoCupon: descuentoCupon > 0 ? descuentoCupon : null,
      },
    });

    return reply.send({
      success: true,
      checkout: {
        url: checkoutData.url,
        referenciaPago: checkoutData.referenciaPago,
        monto: checkoutData.monto,
        tipoPlan: checkoutData.tipoPlan,
      },
    });
  } catch (error: any) {
    console.error("Error creando checkout:", error?.response?.data || error?.message || error);
    return reply.status(500).send({
      error: "Error al crear checkout",
      detalles: error?.response?.data?.message || error?.message || "Error desconocido",
    });
  }
}

/**
 * POST /api/checkout/confirmar
 * Confirmación de pago (redirect desde PayU)
 * Este endpoint recibe los datos cuando el usuario vuelve de PayU
 */
export async function confirmarPago(
  request: FastifyRequest,
  reply: FastifyReply
) {
  try {
    const {
      reference_sale,
      state,
      transaction_id,
      value,
      email,
      extra1,
    } = request.body as any;

    console.log(`📨 Confirmación de pago: ${reference_sale} - Estado: ${state}`);

    // Procesar webhook
    const esAprobado = await wompiService.procesarWebhook(request.body);

    if (!esAprobado) {
      return reply.status(400).send({
        error: "Pago rechazado o pendiente",
        referenciaPago: reference_sale,
      });
    }

    // Parsear datos adicionales
    let empresaId = "";
    let tipoPlan = "";
    let usuariosAdicionales = 0;

    try {
      const extraData = JSON.parse(extra1);
      empresaId = extraData.empresaId;
      tipoPlan = extraData.tipoPlan;
      usuariosAdicionales = extraData.usuariosAdicionales || 0;
    } catch {
      console.error("Error parseando extra1:", extra1);
    }

    if (!empresaId || !tipoPlan) {
      return reply.status(400).send({
        error: "Datos de pago incompletos",
      });
    }

    // Actualizar pago a COMPLETADO
    await prisma.pago.update({
      where: { referenciaPago: reference_sale },
      data: {
        estado: "COMPLETADO",
        transaccionId: transaction_id,
        fechaPago: new Date(),
      },
    });

    // Crear/Actualizar licencia
    await crearLicenciaPagada(
      empresaId,
      tipoPlan as "MENSUAL" | "TRIMESTRAL" | "SEMESTRAL" | "ANUAL",
      usuariosAdicionales
    );

    console.log(`✓ Licencia activada para empresa: ${empresaId}`);

    return reply.send({
      success: true,
      message: "Pago confirmado",
      referenciaPago: reference_sale,
    });
  } catch (error) {
    console.error("Error confirmando pago:", error);
    return reply.status(500).send({
      error: "Error al confirmar pago",
    });
  }
}

/**
 * POST /api/pagos/webhook
 * Webhook de confirmación de PayU
 * PayU envía confirmación de pago a este endpoint
 */
export async function webhookPago(
  request: FastifyRequest,
  reply: FastifyReply
) {
  try {
    const {
      reference_sale,
      state,
      transaction_id,
      value,
      currency,
      merchant_id,
      signature,
      extra1,
    } = request.body as any;

    console.log(
      `📨 Webhook PayU recibido: ${reference_sale} - Estado: ${state}`
    );

    // Validar firma Wompi (opcional pero recomendado)
    // Wompi usa HMAC-SHA256 con timestamp y body
    // Por ahora confiamos en HTTPS y procesamos

    // Procesar webhook
    const esAprobado = await wompiService.procesarWebhook(request.body);

    // Buscar el pago
    const pago = await prisma.pago.findUnique({
      where: { referenciaPago: reference_sale },
    });

    if (!pago) {
      console.warn(`⚠️ Pago no encontrado: ${reference_sale}`);
      return reply.status(404).send({ error: "Pago no encontrado" });
    }

    if (esAprobado && pago.estado === "PENDIENTE") {
      // Actualizar pago a COMPLETADO
      await prisma.pago.update({
        where: { referenciaPago: reference_sale },
        data: {
          estado: "COMPLETADO",
          transaccionId: transaction_id,
          fechaPago: new Date(),
        },
      });

      // Crear/Actualizar licencia
      await crearLicenciaPagada(
        pago.empresaId,
        pago.tipoPlan as "MENSUAL" | "TRIMESTRAL" | "SEMESTRAL" | "ANUAL",
        pago.usuariosAdicionales || 0
      );

      console.log(`✓ Licencia activada por webhook: ${pago.empresaId}`);
    } else if (!esAprobado) {
      // Marcar como fallido
      await prisma.pago.update({
        where: { referenciaPago: reference_sale },
        data: {
          estado: "FALLIDO",
          transaccionId: transaction_id,
        },
      });

      console.log(`✗ Pago rechazado: ${reference_sale}`);
    }

    // PayU espera respuesta OK
    return reply.send("PROCESADO");
  } catch (error) {
    console.error("Error procesando webhook:", error);
    return reply.status(500).send({ error: "Error procesando webhook" });
  }
}

/**
 * GET /api/pagos/estado/:referenciaPago
 * Obtener estado de un pago
 * Público: funciona para usuarios autenticados y en flujo de registro
 * La referenciaPago es suficientemente única como para no exponer información sensible
 */
export async function obtenerEstadoPago(
  request: FastifyRequest,
  reply: FastifyReply
) {
  try {
    const { referenciaPago } = request.params as any;
    const usuario = (request as any).usuario;
    const empresaId = (request as any).empresaId;

    const pago = await prisma.pago.findUnique({
      where: { referenciaPago },
    });

    if (!pago) {
      return reply.status(404).send({ error: "Pago no encontrado" });
    }

    // Validar acceso:
    // 1. Si está autenticado, solo puede ver pagos de su empresa
    // 2. Si no está autenticado, puede ver cualquier pago (flujo de registro)
    if (usuario && empresaId) {
      if (pago.empresaId && pago.empresaId !== empresaId) {
        return reply.status(403).send({ error: "No autorizado" });
      }
    }

    return reply.send({
      referenciaPago: pago.referenciaPago,
      estado: pago.estado,
      monto: pago.monto,
      tipoPlan: pago.tipoPlan,
      fechaPago: pago.fechaPago,
    });
  } catch (error) {
    console.error("Error obteniendo estado de pago:", error);
    return reply.status(500).send({
      error: "Error al obtener estado de pago",
    });
  }
}
