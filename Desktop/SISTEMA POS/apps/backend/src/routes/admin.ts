import { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { configPruebaGratis } from "../lib/prueba-gratis.js";
import { prisma } from "../lib/prisma.js";
import * as bcrypt from "bcrypt";
import { construirCorreoAcceso, generarPasswordTemporal } from "../lib/email-bienvenida.js";
import { esSuperAdmin } from "../lib/super-admin.js";
import { validarCorreoNuevo } from "../lib/correos.js";
import { borrarEmpresaCompleta, motivoErrorBorrado } from "../lib/borrar-empresa.js";
import { diasRestantes, estadoSuscripcion, NOMBRE_PLAN, sumarDias } from "../lib/suscripcion.js";


// 🔐 Middleware: Verificar Super Admin
/** Ejecuta una consulta secundaria; si falla, lo registra y devuelve una lista vacía. */
async function tolerante<T>(nombre: string, consulta: Promise<T[]>): Promise<T[]> {
  try {
    return await consulta;
  } catch (err) {
    console.error(`[admin] No se pudo calcular "${nombre}":`, err instanceof Error ? err.message : err);
    return [];
  }
}

export const verificarSuperAdmin = async (request: FastifyRequest, reply: FastifyReply) => {
  try {
    // El JWT fue verificado por app.authenticate, así que request.user debe existir
    const usuarioId = request.user?.usuarioId;

    if (!usuarioId) {
      console.error("🔴 ADMIN MIDDLEWARE: usuarioId no encontrado en request.user", {
        user: request.user,
      });
      return reply.code(401).send({ error: "No autorizado - Usuario no identificado" });
    }

    const usuario = await prisma.usuario.findUnique({
      where: { id: usuarioId },
      select: { id: true, email: true, activo: true },
    });

    if (!usuario) {
      console.error(`🔴 ADMIN MIDDLEWARE: Usuario no encontrado en BD - ID: ${usuarioId}`);
      return reply.code(401).send({ error: "No autorizado - Usuario no encontrado" });
    }

    // Antes bastaba con haber iniciado sesión: el administrador de cualquier empresa cliente
    // podía usar el panel. Ahora solo el super admin.
    if (!usuario.activo || !esSuperAdmin(usuario)) {
      console.warn(`⚠️ ADMIN MIDDLEWARE: acceso denegado a ${usuario.email}`);
      return reply.code(403).send({ error: "Solo el administrador de la plataforma puede usar esta sección" });
    }

    console.log(`✅ ADMIN ACCESS GRANTED para ${usuario.email}`);
    (request as any).superAdmin = usuario;
  } catch (error: any) {
    console.error("🔴 ADMIN MIDDLEWARE ERROR:", {
      error: error.message,
      stack: error.stack,
    });
    reply.code(500).send({ error: "Error verificando permisos" });
  }
};

export default async function adminRoutes(app: FastifyInstance) {
  // 📊 GET /admin/clientes - Listar todos los clientes
  app.get(
    "/clientes",
    { preHandler: [app.authenticate, verificarSuperAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const ahora = new Date();
      const inicioMes = new Date(ahora.getFullYear(), ahora.getMonth(), 1);
      const [clientes, ventasMes, ultimasVentas, pagos, usuariosPorEmpresa] = await Promise.all([
        prisma.empresa.findMany({
          select: {
            id: true,
            nombre: true,
            activo: true,
            planSuscripcion: true,
            fechaVencimiento: true,
            limiteUsuarios: true,
            bloqueada_por_admin: true,
            razon_bloqueo: true,
            fechaRegistro: true,
            etiquetas: true,
            usuarios: {
              select: { id: true, email: true, nombre: true },
              where: { rol: "ADMIN" },
              orderBy: { creadoEn: "asc" },
              take: 1,
            },
          },
          orderBy: { fechaRegistro: "desc" },
        }),
        // Datos de uso: si alguno falla, la lista igual se muestra (esa columna queda en cero).
        tolerante("ventas del mes", prisma.venta.groupBy({ by: ["empresaId"], where: { fecha: { gte: inicioMes } }, _count: { _all: true }, _sum: { total: true } })),
        tolerante("última venta", prisma.venta.groupBy({ by: ["empresaId"], _max: { fecha: true } })),
        tolerante(
          "pagos",
          prisma.pago.groupBy({
            by: ["empresaId"],
            where: { estado: "COMPLETADO", empresaId: { not: null } },
            _sum: { monto: true },
            _max: { fechaPago: true },
          })
        ),
        tolerante("usuarios", prisma.usuario.groupBy({ by: ["empresaId"], where: { activo: true }, _count: { _all: true } })),
      ]);
      const porEmpresa = <T extends { empresaId: string | null }>(filas: T[]) => new Map(filas.map((f) => [f.empresaId, f]));
      const mVentasMes = porEmpresa(ventasMes);
      const mUltima = porEmpresa(ultimasVentas);
      const mPagos = porEmpresa(pagos);
      const mUsuarios = porEmpresa(usuariosPorEmpresa);

      const clientesFormateados = clientes.map((c) => {
        const dias = diasRestantes(c.fechaVencimiento, ahora);
        return {
          id: c.id,
          nombre: c.nombre,
          estado: estadoSuscripcion(c),
          plan: c.planSuscripcion,
          plan_nombre: NOMBRE_PLAN[c.planSuscripcion] ?? c.planSuscripcion,
          dias_restantes: dias,
          usuario_admin_id: c.usuarios?.[0]?.id || null,
          email_admin: c.usuarios?.[0]?.email || "Sin administrador",
          nombre_admin: c.usuarios?.[0]?.nombre || "—",
          fecha_creacion: c.fechaRegistro,
          fecha_vencimiento: c.fechaVencimiento,
          bloqueada_por_admin: c.bloqueada_por_admin,
          razon_bloqueo: c.razon_bloqueo,
          usuarios_activos: mUsuarios.get(c.id)?._count._all ?? 0,
          limite_usuarios: c.limiteUsuarios,
          ventas_mes: mVentasMes.get(c.id)?._count._all ?? 0,
          ventas_mes_total: Number(mVentasMes.get(c.id)?._sum.total ?? 0),
          ultima_venta: mUltima.get(c.id)?._max.fecha ?? null,
          total_pagado: Number(mPagos.get(c.id)?._sum.monto ?? 0),
          ultimo_pago: mPagos.get(c.id)?._max.fechaPago ?? null,
          etiquetas: c.etiquetas,
        };
      });

      reply.send(clientesFormateados);
    } catch (error) {
      console.error("Error listando clientes:", error);
      // Solo el dueño ve este panel: se muestra la causa para poder corregirla.
      reply.code(500).send({ error: `Error listando clientes: ${(error as any)?.message?.slice(0, 300) ?? "desconocido"}` });
    }
  });

  // ➕ POST /admin/clientes - Crear nuevo cliente (bypass de pago)
  app.post(
    "/clientes",
    { preHandler: [app.authenticate, verificarSuperAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { nombreEmpresa, emailAdmin, nombreAdmin, tipoLicencia } = request.body as any;

      console.log("➕ CREATE CLIENT REQUEST:", {
        nombreEmpresa,
        emailAdmin,
        nombreAdmin,
        tipoLicencia,
        superAdminId: (request as any).superAdmin?.id,
      });

      if (!nombreEmpresa || !emailAdmin || !nombreAdmin) {
        console.error("❌ MISSING REQUIRED FIELDS:", {
          nombreEmpresa: !!nombreEmpresa,
          emailAdmin: !!emailAdmin,
          nombreAdmin: !!nombreAdmin,
        });
        return reply.code(400).send({ error: "Faltan datos requeridos" });
      }

      // Generar contraseña temporal
      const passwordTemporal = `TEMP-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
      const passwordHash = await bcrypt.hash(passwordTemporal, 10);

      // Calcular fecha de vencimiento según tipo de licencia
      const hoy = new Date();
      let diasExpiracion = 30;
      // La prueba usa los mismos días de la prueba gratis del panel (Planes y cupones).
      if (tipoLicencia === "prueba") diasExpiracion = (await configPruebaGratis()).dias;
      else if (tipoLicencia === "semestral") diasExpiracion = 180;
      else if (tipoLicencia === "trimestral") diasExpiracion = 90;
      else if (tipoLicencia === "anual") diasExpiracion = 365;

      const fechaVencimiento = new Date(hoy.getTime() + diasExpiracion * 24 * 60 * 60 * 1000);

      const correo = await validarCorreoNuevo(emailAdmin);
      if (!correo.ok) return reply.code(correo.codigo).send({ error: correo.error });

      const planSuscripcion =
        tipoLicencia === "prueba" ? "TRIAL_5D"
        : tipoLicencia === "trimestral" ? "TRIMESTRAL"
        : tipoLicencia === "semestral" ? "SEMESTRAL"
        : tipoLicencia === "anual" ? "ANUAL"
        : "MENSUAL";

      // Empresa + usuario admin + sucursal principal (sin sucursal no puede entrar al POS)
      const { empresa, usuario } = await prisma.$transaction(async (tx) => {
        const empresa = await tx.empresa.create({
          data: {
            nombre: nombreEmpresa,
            estado: tipoLicencia === "prueba" ? "prueba" : "activa",
            ...(tipoLicencia === "prueba" ? { pruebaGratisInicio: hoy } : {}),
            tipo_licencia: tipoLicencia,
            plan: planSuscripcion,
            planSuscripcion,
            dias_restantes: diasExpiracion,
            fechaVencimiento: fechaVencimiento,
            bloqueada_por_admin: false,
          },
        });

        const usuario = await tx.usuario.create({
          data: {
            email: correo.email,
            nombre: nombreAdmin,
            passwordHash: passwordHash,
            empresaId: empresa.id,
            rol: "ADMIN",
          },
          select: { id: true, email: true, nombre: true, rol: true, empresaId: true },
        });

        await tx.sucursal.create({
          data: { empresaId: empresa.id, nombre: "Sucursal Principal", tipo: "FISICA", activo: true },
        });

        return { empresa, usuario };
      });

      // Registrar en auditoría
      await prisma.adminAuditoria.create({
        data: {
          super_admin_id: (request as any).superAdmin.id,
          accion: "CREAR_CLIENTE",
          entidad: "empresas",
          entidad_id: empresa.id,
          detalles: JSON.stringify({
            nombre: nombreEmpresa,
            email_admin: emailAdmin,
            tipo_licencia: tipoLicencia,
          }),
        },
      });

      console.log("✅ CLIENT CREATED SUCCESSFULLY:", {
        empresaId: empresa.id,
        empresaNombre: empresa.nombre,
        usuarioId: usuario.id,
        usuarioEmail: usuario.email,
        tipoLicencia: empresa.tipo_licencia,
      });

      reply.send({
        success: true,
        empresa,
        usuario,
        passwordTemporal,
        mensaje: "Cliente creado exitosamente. Contraseña temporal generada.",
      });
    } catch (error: any) {
      console.error("❌ CREATE CLIENT ERROR:", {
        error: error.message,
        stack: error.stack,
        payload: {
          nombreEmpresa: (request.body as any)?.nombreEmpresa,
          emailAdmin: (request.body as any)?.emailAdmin,
          tipoLicencia: (request.body as any)?.tipoLicencia,
        },
      });
      reply.code(500).send({ error: "Error creando cliente" });
    }
  });

  // 📅 PATCH /admin/clientes/:id/licencia - Extender licencia
  app.patch(
    "/clientes/:id/licencia",
    { preHandler: [app.authenticate, verificarSuperAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { id } = request.params as any;
      const { dias } = request.body as any;

      console.log("⏱️ EXTEND LICENSE REQUEST:", {
        clienteId: id,
        dias,
        superAdminId: (request as any).superAdmin?.id,
      });

      if (!dias || dias <= 0) {
        console.error("❌ INVALID DIAS:", { dias, type: typeof dias });
        return reply.code(400).send({ error: "Días inválido" });
      }

      const empresa = await prisma.empresa.findUnique({ where: { id } });
      if (!empresa) {
        console.error("❌ CLIENT NOT FOUND:", { clienteId: id });
        return reply.code(404).send({ error: "Cliente no encontrado" });
      }

      // Antes fallaba si el negocio no tenía fecha de vencimiento, y si ya estaba vencido los
      // días se sumaban a una fecha pasada.
      const nuevaFecha = sumarDias(empresa.fechaVencimiento, Number(dias));
      const nuevosDias = diasRestantes(nuevaFecha) ?? 0;

      const empresaActualizada = await prisma.empresa.update({
        where: { id },
        data: {
          fechaVencimiento: nuevaFecha,
          dias_restantes: nuevosDias,
          estado: "activa",
        },
      });

      console.log("✅ LICENSE EXTENDED:", {
        clienteId: id,
        diasAgregados: dias,
        nuevosDiasRestantes: nuevosDias,
        nuevaFecha,
      });

      // Auditoría
      await prisma.adminAuditoria.create({
        data: {
          super_admin_id: (request as any).superAdmin.id,
          accion: "EXTENDER_LICENCIA",
          entidad: "empresas",
          entidad_id: id,
          detalles: JSON.stringify({ dias, nueva_fecha: nuevaFecha }),
        },
      });

      reply.send({ success: true, empresa: empresaActualizada });
    } catch (error: any) {
      console.error("❌ EXTEND LICENSE ERROR:", {
        error: error.message,
        stack: error.stack,
        clienteId: (request.params as any).id,
        dias: (request.body as any)?.dias,
      });
      reply.code(500).send({ error: "Error extendiendo licencia" });
    }
  });

  // 🔑 POST /admin/clientes/:id/reset-password - Resetear contraseña
  app.post(
    "/clientes/:id/reset-password",
    { preHandler: [app.authenticate, verificarSuperAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { id } = request.params as any;

      console.log("🔑 RESET PASSWORD REQUEST:", {
        clienteId: id,
        superAdminId: (request as any).superAdmin?.id,
      });

      const empresa = await prisma.empresa.findUnique({ where: { id } });
      if (!empresa) {
        console.error("❌ CLIENT NOT FOUND FOR PASSWORD RESET:", { clienteId: id });
        return reply.code(404).send({ error: "Cliente no encontrado" });
      }

      // Generar nueva contraseña temporal
      const nuevaPassword = `TEMP-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
      const passwordHash = await bcrypt.hash(nuevaPassword, 10);

      // Actualizar usuario admin de la empresa
      const updateResult = await prisma.usuario.updateMany({
        where: { empresaId: id, rol: "ADMIN" },
        data: { passwordHash: passwordHash },
      });

      console.log("✅ PASSWORD RESET:", {
        clienteId: id,
        empresa: empresa.nombre,
        usuariosActualizados: updateResult.count,
      });

      // Auditoría
      await prisma.adminAuditoria.create({
        data: {
          super_admin_id: (request as any).superAdmin.id,
          accion: "RESET_PASSWORD",
          entidad: "empresas",
          entidad_id: id,
        },
      });

      reply.send({
        success: true,
        passwordTemporal: nuevaPassword,
        mensaje: "Contraseña reseteada. Nueva contraseña temporal generada.",
      });
    } catch (error: any) {
      console.error("❌ RESET PASSWORD ERROR:", {
        error: error.message,
        stack: error.stack,
        clienteId: (request.params as any).id,
      });
      reply.code(500).send({ error: "Error reseteando password" });
    }
  });

  // 🚫 PATCH /admin/clientes/:id/bloquear - Bloquear/Desbloquear cliente
  app.patch(
    "/clientes/:id/bloquear",
    { preHandler: [app.authenticate, verificarSuperAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { id } = request.params as any;
      const { bloqueado, razon } = request.body as any;

      console.log("🔒 BLOCK/UNBLOCK REQUEST:", {
        clienteId: id,
        bloqueado,
        razon,
        superAdminId: (request as any).superAdmin?.id,
      });

      const empresa = await prisma.empresa.update({
        where: { id },
        data: {
          bloqueada_por_admin: bloqueado,
          razon_bloqueo: razon || null,
          fecha_ultimo_bloqueo: bloqueado ? new Date() : null,
        },
      });

      console.log("✅ CLIENT BLOCK STATUS UPDATED:", {
        clienteId: id,
        bloqueado,
        empresa: empresa.nombre,
      });

      // Auditoría
      await prisma.adminAuditoria.create({
        data: {
          super_admin_id: (request as any).superAdmin.id,
          accion: bloqueado ? "BLOQUEAR_CLIENTE" : "DESBLOQUEAR_CLIENTE",
          entidad: "empresas",
          entidad_id: id,
          detalles: JSON.stringify({ razon }),
        },
      });

      reply.send({ success: true, empresa });
    } catch (error: any) {
      console.error("❌ BLOCK/UNBLOCK ERROR:", {
        error: error.message,
        stack: error.stack,
        clienteId: (request.params as any).id,
        payload: { bloqueado: (request.body as any)?.bloqueado, razon: (request.body as any)?.razon },
      });
      reply.code(500).send({ error: "Error bloqueando cliente" });
    }
  });

  // 🗑️ DELETE /admin/clientes/:id - Borrado definitivo (Hard Delete)
  app.delete(
    "/clientes/:id",
    { preHandler: [app.authenticate, verificarSuperAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { id } = request.params as any;

      console.log("🗑️ HARD DELETE REQUEST:", {
        clienteId: id,
        superAdminId: (request as any).superAdmin?.id,
      });

      const empresa = await prisma.empresa.findUnique({ where: { id } });
      if (!empresa) {
        console.error("❌ CLIENT NOT FOUND FOR DELETE:", { clienteId: id });
        return reply.code(404).send({ error: "Empresa no encontrada" });
      }

      // El dueño no puede borrar su propio negocio desde aquí (perdería el acceso al panel).
      if ((request as any).superAdmin?.id) {
        const propio = await prisma.usuario.findFirst({ where: { id: (request as any).superAdmin.id, empresaId: id }, select: { id: true } });
        if (propio) return reply.code(400).send({ error: "No puedes eliminar el negocio de tu propia cuenta de administrador." });
      }

      // Borra la empresa con todos sus datos (ventas, compras, gastos, usuarios, etc.) en una sola
      // transacción: o se borra todo o no se borra nada.
      await borrarEmpresaCompleta(id);

      // Auditoría de la acción (en tabla separada si es necesario)
      try {
        await prisma.adminAuditoria.create({
          data: {
            super_admin_id: (request as any).superAdmin.id,
            accion: "ELIMINAR_CLIENTE_DEFINITIVAMENTE",
            entidad: "empresas",
            entidad_id: id,
            detalles: JSON.stringify({ nombre: empresa.nombre }),
          },
        });
      } catch (auditError) {
        // La auditoría falló, pero la empresa ya fue borrada
        console.warn("⚠️ Auditoría de hard delete falló:", auditError);
      }

      console.log("✅ CLIENT DELETED SUCCESSFULLY:", {
        clienteId: id,
        empresaNombre: empresa.nombre,
      });

      reply.send({
        success: true,
        mensaje: `Empresa "${empresa.nombre}" y todos sus datos han sido eliminados definitivamente.`,
      });
    } catch (error: any) {
      console.error("❌ HARD DELETE ERROR:", {
        error: error.message,
        stack: error.stack,
        clienteId: (request.params as any).id,
      });
      reply.code(500).send({ error: motivoErrorBorrado(error) });
    }
  });

  // ✉️ POST /admin/usuarios/:usuarioId/enviar-correo - Enviar correo a usuario
  app.post(
    "/usuarios/:usuarioId/enviar-correo",
    { preHandler: [app.authenticate, verificarSuperAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { usuarioId } = request.params as any;
      const { tipoPlantilla, asunto, mensaje } = request.body as any;

      console.log("✉️ SEND EMAIL REQUEST:", {
        usuarioId,
        tipoPlantilla,
        superAdminId: (request as any).superAdmin?.id,
      });

      // Obtener usuario destino
      const usuario = await prisma.usuario.findUnique({
        where: { id: usuarioId },
        select: { id: true, email: true, nombre: true, passwordHash: true, empresa: { select: { nombre: true } } },
      });

      if (!usuario) {
        console.error("❌ USER NOT FOUND:", { usuarioId });
        return reply.code(404).send({ error: "Usuario no encontrado" });
      }

      let htmlContent = "";
      let finalAsunto = asunto;
      let passwordGenerado = null;

      let textoPlano: string | undefined;
      // Si el envío falla, se restaura esta contraseña para no dejar al usuario sin acceso.
      let passwordHashAnterior: string | null = null;

      if (tipoPlantilla === "BIENVENIDA" || tipoPlantilla === "CREDENCIALES") {
        // La contraseña actual no se puede leer (está cifrada): se genera una temporal nueva.
        passwordGenerado = generarPasswordTemporal();
        passwordHashAnterior = usuario.passwordHash;
        await prisma.usuario.update({
          where: { id: usuarioId },
          data: { passwordHash: await bcrypt.hash(passwordGenerado, 10) },
        });

        const correo = construirCorreoAcceso({
          nombre: usuario.nombre,
          empresa: usuario.empresa?.nombre ?? "",
          email: usuario.email,
          password: passwordGenerado,
          tipo: tipoPlantilla,
        });
        finalAsunto = correo.asunto;
        htmlContent = correo.html;
        textoPlano = correo.texto;
      } else if (tipoPlantilla === "PERSONALIZADO" || tipoPlantilla === "HTML_PLANTILLA") {
        // Plantillas personalizadas o HTML - respeta el HTML puro si se proporciona
        const isHtml = mensaje && (mensaje.includes("<") && mensaje.includes(">"));
        const contenido = isHtml ? mensaje : mensaje.replace(/\n/g, "<br>");

        htmlContent = `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e0e0e0; border-radius: 10px;">
            ${isHtml ? contenido : `<h2 style="color: #333;">${finalAsunto}</h2><div style="color: #666; font-size: 14px; line-height: 1.6; margin: 20px 0;">${contenido}</div>`}
            <div style="border-top: 1px solid #e0e0e0; margin-top: 20px; padding-top: 15px; color: #999; font-size: 12px;">
              <p style="margin: 0;">Empresa: <strong>${usuario.empresa?.nombre}</strong></p>
              <p style="margin: 5px 0 0 0;">Enviado desde Centrala POS Admin</p>
            </div>
          </div>
        `;
      } else {
        // Plantilla de AVISO (por compatibilidad con plantillas existentes)
        htmlContent = `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e0e0e0; border-radius: 10px;">
            <h2 style="color: #333;">${finalAsunto}</h2>
            <div style="color: #666; font-size: 14px; line-height: 1.6; margin: 20px 0;">
              ${mensaje.replace(/\n/g, "<br>")}
            </div>
            <div style="border-top: 1px solid #e0e0e0; margin-top: 20px; padding-top: 15px; color: #999; font-size: 12px;">
              <p style="margin: 0;">Empresa: <strong>${usuario.empresa?.nombre}</strong></p>
              <p style="margin: 5px 0 0 0;">Enviado desde Centrala POS Admin</p>
            </div>
          </div>
        `;
      }

      // Enviar correo con Resend
      try {
        const { Resend } = await import("resend");
        const resend = new Resend(process.env.RESEND_API_KEY);

        const { error: errorResend } = await resend.emails.send({
          from: process.env.EMAIL_FROM || "centrala_correos@centrala.com.co",
          to: usuario.email,
          subject: finalAsunto,
          html: htmlContent,
          ...(textoPlano ? { text: textoPlano } : {}),
        });
        if (errorResend) throw new Error(errorResend.message);

        console.log("✅ EMAIL SENT SUCCESSFULLY:", {
          usuarioId,
          usuarioEmail: usuario.email,
          tipoPlantilla,
        });

        // Registrar en auditoría
        await prisma.adminAuditoria.create({
          data: {
            super_admin_id: (request as any).superAdmin.id,
            accion: `ENVIAR_CORREO_${tipoPlantilla}`,
            entidad: "usuarios",
            entidad_id: usuarioId,
            detalles: JSON.stringify({ asunto: finalAsunto, destino: usuario.email }),
          },
        });

        reply.send({
          success: true,
          mensaje: `Correo enviado exitosamente a ${usuario.email}`,
          passwordGenerado: passwordGenerado ? "✓ Contraseña generada y enviada" : null,
        });
      } catch (emailError: any) {
        if (passwordHashAnterior) {
          await prisma.usuario
            .update({ where: { id: usuarioId }, data: { passwordHash: passwordHashAnterior } })
            .catch((err) => console.error("❌ No se pudo restaurar la contraseña anterior:", err));
        }
        console.error("❌ EMAIL SEND FAILED:", {
          error: emailError.message,
          usuarioEmail: usuario.email,
        });
        reply.code(500).send({ error: "Error enviando correo: " + emailError.message });
      }
    } catch (error: any) {
      console.error("❌ SEND EMAIL ERROR:", {
        error: error.message,
        stack: error.stack,
        usuarioId: (request.params as any).usuarioId,
      });
      reply.code(500).send({ error: "Error procesando solicitud de correo" });
    }
  });

  // 📋 GET /admin/auditoria - Ver logs de auditoría
  app.get(
    "/auditoria",
    { preHandler: [app.authenticate, verificarSuperAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const logs = await prisma.adminAuditoria.findMany({
        orderBy: { fecha: "desc" },
        take: 100,
      });

      reply.send(logs);
    } catch (error) {
      console.error("Error obteniendo auditoría:", error);
      reply.code(500).send({ error: "Error obteniendo auditoría" });
    }
  });

  // 📊 GET /admin/reportes/proveedores - Dashboard de Análisis de Proveedores (DATOS REALES)
  app.get(
    "/reportes/proveedores",
    { preHandler: [app.authenticate, verificarSuperAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      console.log("📊 ANALYTICS: Fetching real data from Prisma");

      // 1. Obtener todos los proveedores de todas las empresas con sus productos e inventario
      const proveedores = await prisma.proveedor.findMany({
        include: {
          productos: {
            include: {
              inventario: true, // InventarioSucursal
            },
          },
        },
      });

      console.log(`📊 ANALYTICS: Found ${proveedores.length} proveedores`);

      // 2. Calcular ranking dinámicamente
      interface ProveedorCalculo {
        id: string;
        nombre: string;
        productos: number;
        unidades: number;
        costo: number;
        venta: number;
        utilidad: number;
        margenPorcentaje: number;
      }

      const ranking: ProveedorCalculo[] = proveedores
        .map((prov) => {
          let totalProductos = 0;
          let totalUnidades = 0;
          let totalCosto = 0;
          let totalVenta = 0;

          // Sumar por cada producto del proveedor
          for (const producto of prov.productos) {
            totalProductos++;

            // Sumar inventario de todas las sucursales
            let cantidadProducto = 0;
            for (const inv of producto.inventario) {
              cantidadProducto += inv.cantidad;
            }

            totalUnidades += cantidadProducto;
            totalCosto += Number(producto.costo) * cantidadProducto;
            totalVenta += Number(producto.precio) * cantidadProducto;
          }

          const utilidad = totalVenta - totalCosto;
          const margenPorcentaje = totalVenta > 0 ? (utilidad / totalVenta) * 100 : 0;

          return {
            id: prov.id,
            nombre: prov.nombre,
            productos: totalProductos,
            unidades: totalUnidades,
            costo: Math.round(totalCosto),
            venta: Math.round(totalVenta),
            utilidad: Math.round(utilidad),
            margenPorcentaje: Number(margenPorcentaje.toFixed(1)),
          };
        })
        .filter((prov) => prov.productos > 0) // Solo proveedores con productos
        .sort((a, b) => b.costo - a.costo); // Ordenar por valor de costo (descendente)

      console.log(`📊 ANALYTICS: Calculated ${ranking.length} proveedores with data`);

      // 3. Calcular KPIs totales
      const totalProveedores = ranking.length;
      const valorInventario = ranking.reduce((sum, p) => sum + p.costo, 0);
      const valorVenta = ranking.reduce((sum, p) => sum + p.venta, 0);
      const utilidadPotencial = ranking.reduce((sum, p) => sum + p.utilidad, 0);

      const kpis = {
        totalProveedores,
        valorInventario,
        valorVenta,
        utilidadPotencial,
      };

      // 4. Crear gráfico de distribución (Top 5)
      interface DistribucionItem {
        nombre: string;
        valor: number;
        porcentaje: number;
      }

      const top5Ranking = ranking.slice(0, 5);
      const sumaTop5 = top5Ranking.reduce((sum, p) => sum + p.costo, 0);
      const graficoDistribucion: DistribucionItem[] = top5Ranking.map((prov) => ({
        nombre: prov.nombre,
        valor: prov.costo,
        porcentaje: sumaTop5 > 0 ? Number(((prov.costo / sumaTop5) * 100).toFixed(1)) : 0,
      }));

      // 5. Generar insights dinámicamente
      interface Insight {
        id: string;
        icon: string;
        titulo: string;
        descripcion: string;
        tipo: string;
      }

      const insights: Insight[] = [];

      // Insight 1: Mayor inversión
      if (ranking.length > 0) {
        const mayor = ranking[0];
        const porcentajeMayor = valorInventario > 0
          ? Number(((mayor.costo / valorInventario) * 100).toFixed(0))
          : 0;
        insights.push({
          id: "insight-1",
          icon: "💰",
          titulo: "Mayor Inversión",
          descripcion: `${mayor.nombre} concentra el ${porcentajeMayor}% del inventario ($${(mayor.costo / 1000000).toFixed(1)}M)`,
          tipo: "info",
        });
      }

      // Insight 2: Mayor rentabilidad (margen%)
      if (ranking.length > 0) {
        const masRentable = ranking.reduce((prev, curr) =>
          curr.margenPorcentaje > prev.margenPorcentaje ? curr : prev
        );
        insights.push({
          id: "insight-2",
          icon: "📈",
          titulo: "Mayor Rentabilidad",
          descripcion: `${masRentable.nombre} lidera con ${masRentable.margenPorcentaje}% de margen bruto`,
          tipo: "success",
        });
      }

      // Insight 3: Stock bajo o warning
      if (ranking.length > 0) {
        const conPocosStock = ranking.filter((p) => p.unidades < 100);
        if (conPocosStock.length > 0) {
          insights.push({
            id: "insight-3",
            icon: "🚨",
            titulo: "Stock Bajo",
            descripcion: `${conPocosStock.length} proveedor(es) con menos de 100 unidades en inventario`,
            tipo: "warning",
          });
        } else {
          insights.push({
            id: "insight-3",
            icon: "✅",
            titulo: "Inventario Saludable",
            descripcion: `Todos los proveedores tienen stock adecuado (${ranking.reduce((sum, p) => sum + p.unidades, 0)} unidades totales)`,
            tipo: "success",
          });
        }
      }

      const responseData = {
        insights,
        kpis,
        graficoDistribucion,
        ranking,
      };

      console.log("✅ ANALYTICS: Real data ready to send");
      reply.send(responseData);
    } catch (error: any) {
      console.error("❌ ANALYTICS ERROR:", {
        error: error.message,
        stack: error.stack,
      });

      // FALLBACK: Devolver estructura vacía pero válida
      reply.send({
        insights: [],
        kpis: {
          totalProveedores: 0,
          valorInventario: 0,
          valorVenta: 0,
          utilidadPotencial: 0,
        },
        graficoDistribucion: [],
        ranking: [],
      });
    }
  });
}
