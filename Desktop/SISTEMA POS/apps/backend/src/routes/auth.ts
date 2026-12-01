import type { FastifyInstance } from "fastify";
import { randomBytes } from "crypto";
import { LoginSchema, RegistroEmpresaSchema, PERMISOS_POR_ROL } from "@sistema-pos/shared";
import { prisma } from "../lib/prisma.js";
import { hashPassword, verifyPassword } from "../lib/password.js";
import { registrarAuditoria } from "../lib/auditoria.js";
import { mensajeDeValidacion } from "../lib/errores.js";
import { asegurarSucursalInicial } from "../lib/sucursal-inicial.js";
import { esSuperAdmin } from "../lib/super-admin.js";
import { validarCorreoNuevo } from "../lib/correos.js";
import { bloqueadoPor, ipCliente, limpiarIntentos, sumarIntento } from "../lib/limite-intentos.js";

function permisosDe(usuario: { rol: keyof typeof PERMISOS_POR_ROL; permisos: string[] }) {
  return usuario.permisos.length > 0 ? usuario.permisos : PERMISOS_POR_ROL[usuario.rol];
}

// El correo se compara sin importar mayúsculas ni espacios: en el celular el teclado suele poner
// la primera letra en mayúscula ("Hnieto@…") o un espacio al final.
function normalizarEmail(email: unknown): string {
  return String(email ?? "").trim().toLowerCase();
}

async function buscarUsuarioPorEmail(email: string, conEmpresa = false) {
  const correo = normalizarEmail(email);
  const include = conEmpresa ? { empresa: true } : undefined;
  // Primero el correo exacto (así se guardan ahora); si no, uno viejo guardado con mayúsculas.
  return ((await prisma.usuario.findUnique({ where: { email: correo }, include })) ??
    (await prisma.usuario.findFirst({
      where: { email: { equals: correo, mode: "insensitive" } },
      include,
      orderBy: { creadoEn: "asc" },
    }))) as any;
}

export async function authRoutes(app: FastifyInstance) {
  app.post("/auth/login", async (request, reply) => {
    try {
      const cuerpo = (request.body ?? {}) as any;
      const parsed = LoginSchema.safeParse({ ...cuerpo, email: normalizarEmail(cuerpo.email) });
      if (!parsed.success) {
        return reply.code(400).send({ error: mensajeDeValidacion(parsed.error) });
      }
      const { email, password } = parsed.data;
      const { clientContext } = request.body as any;

      // Extraer dispositivo del user agent
      const extractDevice = (ua: string): string => {
        if (!ua) return "Unknown";
        if (ua.includes("Windows")) return "Windows";
        if (ua.includes("Mac")) return "macOS";
        if (ua.includes("Linux")) return "Linux";
        if (ua.includes("Android")) return "Android";
        if (ua.includes("iPhone") || ua.includes("iPad")) return "iOS";
        return "Other";
      };

      // Log contexto del cliente (zona horaria, idioma, dispositivo)
      if (clientContext) {
        console.log("🌐 Contexto del cliente en login:", {
          email,
          timeZone: clientContext.timeZone || "Unknown",
          language: clientContext.language || "Unknown",
          device: extractDevice(clientContext.userAgent),
        });
      }

      // Máximo 8 contraseñas equivocadas por correo y 40 por conexión cada 15 minutos.
      const claveCorreo = `login:correo:${email}`;
      const claveIp = `login:ip:${ipCliente(request)}`;
      const espera = bloqueadoPor(claveCorreo, 8) ?? bloqueadoPor(claveIp, 40);
      if (espera) {
        return reply
          .code(429)
          .send({ error: `Demasiados intentos fallidos. Espera ${espera} minuto(s) o usa "¿Olvidaste tu contraseña?".` });
      }
      const fallo = () => {
        sumarIntento(claveCorreo, 15 * 60_000);
        sumarIntento(claveIp, 15 * 60_000);
        return reply.code(401).send({ error: "Correo o contraseña incorrectos" });
      };

      const usuario = await buscarUsuarioPorEmail(email, true);
      if (!usuario) return fallo();
      const ok = await verifyPassword(password, usuario.passwordHash);
      if (!ok) return fallo();
      limpiarIntentos(claveCorreo);
      // Con la contraseña correcta sí se dice por qué no puede entrar (antes decía "Credenciales
      // invalidas" y cambiar la contraseña no lo arreglaba).
      if (!usuario.activo) {
        return reply.code(403).send({ error: "Tu usuario está desactivado. Pídele al administrador de tu empresa que lo active en Usuarios." });
      }
      if (!usuario.empresa.activo) {
        return reply.code(403).send({ error: "La cuenta de tu empresa está desactivada. Escríbenos a soporte para reactivarla." });
      }
      if (usuario.empresa.bloqueada_por_admin && !esSuperAdmin(usuario)) {
        return reply.code(403).send({
          error: `La cuenta de tu negocio está suspendida${usuario.empresa.razon_bloqueo ? `: ${usuario.empresa.razon_bloqueo}` : ""}. Comunícate con CENTRALA.`,
        });
      }

      const token = app.jwt.sign({ usuarioId: usuario.id, empresaId: usuario.empresaId, rol: usuario.rol });
      await asegurarSucursalInicial(usuario.empresaId);
      const sucursales = await prisma.sucursal.findMany({
        where: { empresaId: usuario.empresaId, activo: true },
        orderBy: { nombre: "asc" },
      });

      registrarAuditoria({
        empresaId: usuario.empresaId,
        usuarioId: usuario.id,
        accion: "INICIO_SESION",
        entidad: "Usuario",
        entidadId: usuario.id,
        detalle: usuario.email,
      });

      return reply.send({
        token,
        usuario: {
          id: usuario.id,
          nombre: usuario.nombre,
          email: usuario.email,
          rol: usuario.rol,
          permisos: permisosDe(usuario),
          esSuperAdmin: esSuperAdmin(usuario),
        },
        empresa: {
          id: usuario.empresa.id,
          nombre: usuario.empresa.nombre,
          fechaVencimiento: usuario.empresa.fechaVencimiento,
          planSuscripcion: usuario.empresa.planSuscripcion,
          dias_restantes: usuario.empresa.dias_restantes,
          estado: usuario.empresa.estado,
          tipo_licencia: usuario.empresa.tipo_licencia,
        },
        sucursales,
      });
    } catch (error: any) {
      const body = request.body as any;
      console.error("💥 ERROR CRÍTICO EN LOGIN:", {
        email: body?.email || "unknown",
        errorName: error.name,
        errorMessage: error.message,
        errorStack: error.stack,
        errorDetails: error,
      });
      return reply.code(500).send({
        error: "Error procesando login",
        details: error.message,
      });
    }
  });

  app.get("/auth/me", { preHandler: [app.authenticate] }, async (request) => {
    return {
      user: request.user,
      debug: {
        rol: request.user.rol,
        permisosActuales: request.user.permisos,
        tieneContabilidad: request.user.permisos.includes("contabilidad.ver"),
      }
    };
  });

  // Registra el cierre de sesion en la auditoria (lo llama el desktop antes
  // de borrar el token local).
  app.post("/auth/logout", { preHandler: [app.authenticate] }, async (request) => {
    registrarAuditoria({
      empresaId: request.user.empresaId,
      usuarioId: request.user.usuarioId,
      accion: "CIERRE_SESION",
      entidad: "Usuario",
      entidadId: request.user.usuarioId,
    });
    return { ok: true };
  });

  // Usado por el desktop para restaurar la sesion al reabrir la app con un token guardado.
  app.get("/auth/sesion", { preHandler: [app.authenticate] }, async (request, reply) => {
    const { usuarioId, empresaId } = request.user;
    const usuario = await prisma.usuario.findFirst({ where: { id: usuarioId, empresaId } });
    const empresa = await prisma.empresa.findUnique({ where: { id: empresaId } });
    if (!usuario || !empresa) return reply.code(401).send({ error: "Sesion invalida" });

    const sucursales = await prisma.sucursal.findMany({
      where: { empresaId, activo: true },
      orderBy: { nombre: "asc" },
    });

    return {
      usuario: {
        id: usuario.id,
        nombre: usuario.nombre,
        email: usuario.email,
        rol: usuario.rol,
        permisos: permisosDe(usuario),
        esSuperAdmin: esSuperAdmin(usuario),
      },
      empresa: {
        id: empresa.id,
        nombre: empresa.nombre,
        fechaVencimiento: empresa.fechaVencimiento,
        planSuscripcion: empresa.planSuscripcion,
      },
      sucursales,
    };
  });

  // 🔐 POST /auth/forgot-password - Solicitar reset de contraseña
  app.post("/auth/forgot-password", async (request, reply) => {
    try {
      const email = normalizarEmail((request.body as { email?: string })?.email);

      // Máximo 3 correos de recuperación por dirección y 15 por conexión cada 15 minutos.
      const claveCorreo = `olvido:correo:${email}`;
      const claveIp = `olvido:ip:${ipCliente(request)}`;
      const espera = bloqueadoPor(claveCorreo, 3) ?? bloqueadoPor(claveIp, 15);
      if (espera) {
        return reply.code(429).send({ error: `Ya enviamos varios correos. Revisa tu bandeja (y spam) o espera ${espera} minuto(s).` });
      }
      sumarIntento(claveCorreo, 15 * 60_000);
      sumarIntento(claveIp, 15 * 60_000);

      const usuario = await buscarUsuarioPorEmail(email);

      // Por seguridad, no revelamos si el usuario existe o no
      if (!usuario) {
        return reply.send({
          success: true,
          message: "Si el email existe, recibirás un enlace para resetear tu contraseña",
        });
      }

      // Si ya había un enlace vigente se reutiliza: así sirve cualquiera de los correos que le
      // lleguen (antes cada solicitud anulaba los enlaces anteriores y salía "token inválido").
      const vigente =
        usuario.resetPasswordToken && usuario.resetPasswordExpires && usuario.resetPasswordExpires > new Date()
          ? usuario.resetPasswordToken
          : null;
      const resetToken = vigente ?? randomBytes(32).toString("hex");
      const resetExpires = new Date(Date.now() + 60 * 60 * 1000); // 1 hora desde la última solicitud

      await prisma.usuario.update({
        where: { id: usuario.id },
        data: { resetPasswordToken: resetToken, resetPasswordExpires: resetExpires },
      });

      // Enviar email con enlace de reset
      try {
        const { Resend } = await import("resend");
        const resend = new Resend(process.env.RESEND_API_KEY);

        // La web usa rutas con # (HashRouter): sin el # el enlace abría el inicio de sesión.
        const resetLink = `https://centrala.up.railway.app/#/reset-password?token=${resetToken}`;

        await resend.emails.send({
          from: process.env.EMAIL_FROM || "centrala_correos@centrala.com.co",
          to: usuario.email,
          subject: "Recupera tu contraseña en Centrala POS",
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
              <h2 style="color: #0f172a;">Recupera tu contraseña</h2>
              <p style="color: #64748b; font-size: 14px; line-height: 1.6;">
                Recibimos una solicitud para resetear tu contraseña. Haz clic en el botón de abajo para continuar.
              </p>
              <div style="text-align: center; margin: 30px 0;">
                <a href="${resetLink}" style="background: #3B82F6; color: white; padding: 12px 30px; text-decoration: none; border-radius: 5px; font-weight: bold; display: inline-block;">
                  Resetear Contraseña
                </a>
              </div>
              <p style="color: #94a3b8; font-size: 12px;">
                Este enlace expira en 1 hora. Si no solicitaste este reset, ignora este email.
              </p>
            </div>
          `,
        });

        console.log(`✅ Email de reset enviado a ${email}`);
      } catch (emailError: any) {
        console.error("⚠️ Error enviando email de reset:", emailError.message);
      }

      return reply.send({
        success: true,
        message: "Si el email existe, recibirás un enlace para resetear tu contraseña",
      });
    } catch (error: any) {
      console.error("Error en forgot-password:", error);
      return reply.code(500).send({
        error: "Error procesando solicitud",
      });
    }
  });

  // 🔐 POST /auth/reset-password - Resetear contraseña con token
  app.post("/auth/reset-password", async (request, reply) => {
    try {
      const cuerpo = request.body as { token?: string; newPassword?: string };
      const token = String(cuerpo?.token ?? "").trim();
      const newPassword = String(cuerpo?.newPassword ?? "");

      if (!token) return reply.code(400).send({ error: "El enlace está incompleto. Ábrelo de nuevo desde el correo." });
      if (newPassword.length < 8) return reply.code(400).send({ error: "La contraseña debe tener al menos 8 caracteres." });

      // Buscar usuario con token válido
      const usuario = await prisma.usuario.findFirst({
        where: {
          resetPasswordToken: token,
          resetPasswordExpires: { gt: new Date() },
        },
      });

      if (!usuario) {
        return reply.code(401).send({
          error:
            "Este enlace ya no sirve (venció o ya se usó). Pide uno nuevo en \"¿Olvidaste tu contraseña?\" y abre el correo más reciente.",
        });
      }

      // Hashear nueva contraseña
      const passwordHash = await hashPassword(newPassword);

      // Actualizar contraseña y limpiar token
      await prisma.usuario.update({
        where: { id: usuario.id },
        data: {
          passwordHash,
          resetPasswordToken: null,
          resetPasswordExpires: null,
        },
      });

      return reply.send({
        success: true,
        message: "Contraseña reseteada exitosamente",
      });
    } catch (error: any) {
      console.error("Error en reset-password:", error);
      return reply.code(500).send({
        error: "Error reseteando contraseña",
      });
    }
  });

  // 👤 PUT /usuarios/perfil - Actualizar perfil del usuario autenticado
  app.put(
    "/usuarios/perfil",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      try {
        const { nuevoEmail, nuevaPassword, currentPassword } = request.body as {
          nuevoEmail?: string;
          nuevaPassword?: string;
          currentPassword?: string;
        };

        const usuario = await prisma.usuario.findUnique({
          where: { id: request.user.usuarioId },
        });

        if (!usuario) {
          return reply.code(401).send({ error: "Usuario no encontrado" });
        }

        // Si va a cambiar contraseña, validar la actual
        if (nuevaPassword) {
          if (!currentPassword) {
            return reply.code(400).send({
              error: "Contraseña actual requerida para cambiar contraseña",
            });
          }

          const passwordOk = await verifyPassword(
            currentPassword,
            usuario.passwordHash
          );
          if (!passwordOk) {
            return reply.code(401).send({
              error: "Contraseña actual incorrecta",
            });
          }

          if (nuevaPassword.length < 8) {
            return reply.code(400).send({
              error: "Nueva contraseña debe tener mínimo 8 caracteres",
            });
          }
        }

        // El correo nuevo se guarda normalizado y no puede repetir otro (ni el del dueño), aunque
        // cambien las mayúsculas.
        let emailFinal = usuario.email;
        if (nuevoEmail !== undefined && nuevoEmail !== null && String(nuevoEmail).trim() !== "") {
          if (String(nuevoEmail).trim().toLowerCase() !== usuario.email) {
            const revision = await validarCorreoNuevo(nuevoEmail, usuario.id);
            if (!revision.ok) return reply.code(revision.codigo).send({ error: revision.error });
            emailFinal = revision.email;
          }
        }

        // Actualizar perfil
        const usuarioActualizado = await prisma.usuario.update({
          where: { id: request.user.usuarioId },
          data: {
            email: emailFinal,
            passwordHash: nuevaPassword
              ? await hashPassword(nuevaPassword)
              : usuario.passwordHash,
          },
        });

        return reply.send({
          success: true,
          message: "Perfil actualizado exitosamente",
          usuario: {
            id: usuarioActualizado.id,
            email: usuarioActualizado.email,
            nombre: usuarioActualizado.nombre,
          },
        });
      } catch (error: any) {
        console.error("Error actualizando perfil:", error);
        return reply.code(500).send({
          error: "Error actualizando perfil",
        });
      }
    }
  );

  // TODO: Analytics Dashboard para Super Admin (desactivado temporalmente)
  // Será re-habilitado una vez que la migración de Prisma se ejecute en Railway
  // y los campos zonaHoraria, idioma, dispositivo existan en la BD
  /*
  app.get("/admin/analytics", { preHandler: [app.authenticate] }, async (request, reply) => {
    // ... analytics implementation ...
  });
  */
}
