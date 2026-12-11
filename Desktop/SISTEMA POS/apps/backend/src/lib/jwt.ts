import fastifyJwt from "@fastify/jwt";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Permiso, RolUsuario } from "@sistema-pos/shared";
import { PERMISOS_POR_ROL } from "@sistema-pos/shared";
import { prisma } from "./prisma.js";
import { esSuperAdmin } from "./super-admin.js";
import { enSoloLectura } from "./cobranza.js";

// Con la suscripción vencida el negocio queda en "solo consulta": puede entrar y ver su
// información, pero no vender ni modificar nada, salvo lo necesario para renovar.
const METODOS_LECTURA = new Set(["GET", "HEAD", "OPTIONS"]);
const RUTAS_PERMITIDAS_VENCIDA = ["/auth/", "/pagos/", "/checkout/", "/usuarios/perfil", "/soporte/", "/push/", "/asistente/", "/referidos/"];

export interface JwtPayload {
  usuarioId: string;
  empresaId: string;
  rol: RolUsuario;
  // No se firma en el token: se completa en cada request en el hook
  // `authenticate` con datos frescos de la DB (ver mas abajo).
  permisos: Permiso[];
}

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: { usuarioId: string; empresaId: string; rol: RolUsuario };
    user: JwtPayload;
  }
}

declare module "fastify" {
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

export async function registerJwt(app: FastifyInstance) {
  await app.register(fastifyJwt, {
    secret: process.env.JWT_SECRET ?? "dev-secret-change-me",
  });

  // Ademas de validar la firma del token, resuelve el usuario fresco en cada
  // request: asi, desactivar un usuario o cambiar su rol/permisos aplica de
  // inmediato sin esperar a que expire o se renueve el token.
  app.decorate("authenticate", async (request: FastifyRequest, reply: FastifyReply) => {
    // SKIP: /shopify/callback no requiere autenticación de usuario (OAuth requiere state CSRF en BD)
    if (request.url.startsWith("/shopify/callback")) {
      return; // Sin autenticación, continúa normalmente
    }

    try {
      await request.jwtVerify();
    } catch (error: any) {
      console.error("🔴 JWT VERIFICATION FAILED:", {
        error: error.message,
        name: error.name,
        code: error.code,
        url: request.url,
        method: request.method,
        authHeader: request.headers.authorization ? "Presente" : "Ausente",
      });
      return reply.code(401).send({ error: "No autorizado - Token inválido" });
    }

    const usuario = await prisma.usuario.findUnique({
      where: { id: request.user.usuarioId },
      select: {
        activo: true,
        rol: true,
        permisos: true,
        email: true,
        empresa: { select: { activo: true, fechaVencimiento: true, planSuscripcion: true, bloqueada_por_admin: true, razon_bloqueo: true } },
      },
    });
    if (!usuario || !usuario.activo || !usuario.empresa.activo) {
      return reply.code(401).send({ error: "Usuario inactivo o no encontrado" });
    }

    // El dueño de la plataforma nunca queda bloqueado (necesita el panel para administrar).
    if (!esSuperAdmin(usuario)) {
      // Bloqueo desde el panel de CENTRALA: antes solo se marcaba y el negocio seguía entrando.
      if (usuario.empresa.bloqueada_por_admin) {
        return reply.code(401).send({
          error: `La cuenta de tu negocio está suspendida${usuario.empresa.razon_bloqueo ? `: ${usuario.empresa.razon_bloqueo}` : ""}. Comunícate con CENTRALA.`,
          codigo: "EMPRESA_BLOQUEADA",
        });
      }
      // Vencido pero en días de gracia: sigue funcionando normal. Pasada la gracia: solo lectura.
      if (!METODOS_LECTURA.has(request.method) && (await enSoloLectura(usuario.empresa.fechaVencimiento, usuario.empresa.planSuscripcion))) {
        const ruta = request.url.replace(/^\/api(?=\/)/, "");
        if (!RUTAS_PERMITIDAS_VENCIDA.some((r) => ruta.startsWith(r))) {
          return reply.code(402).send({
            error: "Tu plan venció y tu cuenta está en solo lectura. Puedes consultar tu información, pero para vender o hacer cambios debes renovar tu plan.",
            codigo: "SUSCRIPCION_VENCIDA",
            fechaVencimiento: usuario.empresa.fechaVencimiento,
          });
        }
      }
    }

    request.user.rol = usuario.rol;
    // Para roles administrativos (ADMIN, GERENTE, SUPERVISOR), siempre usa los permisos
    // del rol para garantizar sincronización automática cuando se agregan nuevos permisos.
    // Para CAJERO y BODEGA, permite personalizaciones.
    if (["ADMIN", "GERENTE", "SUPERVISOR"].includes(usuario.rol)) {
      request.user.permisos = PERMISOS_POR_ROL[usuario.rol] as Permiso[];
    } else {
      request.user.permisos = (
        usuario.permisos.length > 0 ? usuario.permisos : PERMISOS_POR_ROL[usuario.rol]
      ) as Permiso[];
    }
  });
}

// preHandler factory: exige que el usuario autenticado tenga un permiso
// puntual (ej. "usuarios.administrar"). Usar junto a app.authenticate.
export function requierePermiso(permiso: Permiso) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.user.permisos?.includes(permiso)) {
      return reply.code(403).send({ error: "No tienes permiso para realizar esta accion" });
    }
  };
}
