import type { FastifyInstance } from "fastify";
import { prisma } from "../lib/prisma.js";
import { registrarAuditoria } from "../lib/auditoria.js";
import { esSuperAdmin } from "../lib/super-admin.js";
import {
  configMeta,
  cifrar,
  ErrorMeta,
  graph,
  GRAPH_VERSION,
  PERMISOS_META,
  REDIRECT_META,
  URL_PLATAFORMA,
  WEBHOOK_META,
} from "../lib/meta-mensajeria.js";
import {
  enviarAdjuntoMeta,
  enviarTextoMeta,
  ErrorMetaLocal,
  importarHistorial,
  resumenDe,
  VENTANA_RESPUESTA_MS,
} from "../lib/mensajeria.js";
import { convertirAudio, guardarAdjunto, TAMANO_MAX_ENVIO, TAMANO_MAX_IMAGEN, tipoDeMime } from "../lib/mensajeria-medios.js";
import { dentroDeHorario, type Horario } from "../lib/mensajeria-automatizaciones.js";
import {
  buscarProductosChat,
  comprasDeConversacion,
  conversacionAbierta,
  conversacionDeVenta,
  enviarFacturaChat,
  enviarProductoChat,
  enviarResumenCompraChat,
  ErrorChat,
  fichaProducto,
} from "../lib/mensajeria-modulos.js";
import { ErrorFacturacion, saldoFacturacion, solicitarFacturaVenta } from "../lib/facturacion.js";

const MIMES_PERMITIDOS = /^(image\/(jpeg|png|webp|gif)|audio\/(webm|ogg|mpeg|mp4|aac|wav|x-m4a)|video\/mp4|application\/pdf)$/;
import { emitMensajeNuevo } from "../lib/ws.js";

const CANALES = ["MESSENGER", "INSTAGRAM", "WHATSAPP"] as const;

// Regreso de Facebook después de que la tienda autoriza su página e Instagram. No lleva sesión de
// CENTRALA (viene de Facebook): la empresa sale del "state" firmado al iniciar la conexión.
// Guarda (o actualiza) el canal de WhatsApp de un negocio y lo suscribe al webhook de CENTRALA.
async function guardarCanalWhatsapp(
  empresaId: string,
  usuarioId: string,
  d: { phoneNumberId: string; wabaId: string; token: string; numero: { display_phone_number?: string; verified_name?: string } }
): Promise<{ nombre: string; numero: string | null; canalId: string } | { error: string }> {
  // Recibir los mensajes de esta cuenta de WhatsApp en el webhook de CENTRALA.
  await graph(`${d.wabaId}/subscribed_apps`, { metodo: "POST", token: d.token });
  const existente = await prisma.canalMensajeria.findUnique({
    where: { tipo_externoId: { tipo: "WHATSAPP", externoId: d.phoneNumberId } },
  });
  if (existente && existente.empresaId !== empresaId && existente.activo) {
    return { error: "Ese número ya está conectado en otra cuenta de CENTRALA" };
  }
  const datos = {
    empresaId,
    tipo: "WHATSAPP",
    externoId: d.phoneNumberId,
    paginaId: d.wabaId,
    nombre: d.numero.verified_name || "WhatsApp",
    usuario: d.numero.display_phone_number ?? null,
    tokenCifrado: cifrar(d.token),
    activo: true,
  };
  const canal = existente
    ? await prisma.canalMensajeria.update({ where: { id: existente.id }, data: datos })
    : await prisma.canalMensajeria.create({ data: datos });
  registrarAuditoria({
    empresaId,
    usuarioId,
    accion: "MENSAJERIA_CONECTAR_WHATSAPP",
    entidad: "CanalMensajeria",
    entidadId: canal.id,
    detalle: d.numero.display_phone_number ?? d.phoneNumberId,
  });
  return { nombre: datos.nombre, numero: datos.usuario, canalId: canal.id };
}

export async function mensajeriaCallbackRoutes(app: FastifyInstance) {
  // Fotos, audios y documentos de la bandeja. Es público (sin sesión) porque Meta descarga de aquí
  // lo que se envía; el enlace lleva un identificador imposible de adivinar.
  app.get("/mensajeria/adjuntos/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!/^[0-9a-f-]{36}$/i.test(id)) return reply.code(404).send();
    const a = await prisma.adjuntoMensajeria.findUnique({ where: { id } });
    if (!a) return reply.code(404).send();
    const datos = Buffer.from(a.datos);
    // Solo fotos, audios, videos y PDF se muestran en el navegador. Lo que llega de clientes por
    // WhatsApp/Messenger trae el tipo que ellos digan: un HTML o SVG abierto aquí podría ejecutar
    // código dentro de CENTRALA, así que cualquier otro tipo se descarga como archivo.
    const mimeSeguro = /^(image\/(jpeg|png|webp|gif)|audio\/[\w.+-]+|video\/(mp4|3gpp|webm|quicktime)|application\/pdf)$/i.test(a.mime);
    reply.header("Content-Type", mimeSeguro ? a.mime : "application/octet-stream");
    reply.header("Cache-Control", "private, max-age=31536000, immutable");
    reply.header("Accept-Ranges", "bytes");
    reply.header("X-Content-Type-Options", "nosniff");
    const nombreArchivo = (a.nombre ?? "archivo").replace(/[^\w.\- ]/g, "_");
    if (!mimeSeguro) reply.header("Content-Disposition", `attachment; filename="${nombreArchivo}"`);
    else if (a.nombre) reply.header("Content-Disposition", `inline; filename="${nombreArchivo}"`);
    // Safari necesita poder pedir partes del audio para reproducirlo.
    const rango = /^bytes=(\d*)-(\d*)$/.exec(String(request.headers.range ?? ""));
    if (rango && (rango[1] || rango[2])) {
      const inicio = rango[1] ? Number(rango[1]) : Math.max(0, datos.length - Number(rango[2]));
      const fin = rango[1] && rango[2] ? Math.min(Number(rango[2]), datos.length - 1) : datos.length - 1;
      if (inicio >= datos.length || inicio > fin) return reply.code(416).header("Content-Range", `bytes */${datos.length}`).send();
      reply.code(206).header("Content-Range", `bytes ${inicio}-${fin}/${datos.length}`);
      return reply.send(datos.subarray(inicio, fin + 1));
    }
    return reply.send(datos);
  });

  app.get("/mensajeria/meta/callback", async (request, reply) => {
    const q = request.query as Record<string, string | undefined>;
    const volver = (params: Record<string, string>) =>
      reply.redirect(`${URL_PLATAFORMA}/#/mensajes?${new URLSearchParams(params).toString()}`);

    if (q.error) return volver({ error: q.error_description || "Se canceló la conexión con Facebook" });
    if (!q.code || !q.state) return volver({ error: "Faltan datos de Facebook" });

    let empresaId: string;
    let usuarioId: string;
    try {
      const estado = app.jwt.verify<{ empresaId: string; usuarioId: string }>(q.state);
      empresaId = estado.empresaId;
      usuarioId = estado.usuarioId;
    } catch {
      return volver({ error: "La conexión venció. Vuelve a intentarlo." });
    }

    try {
      const { appId, appSecret } = configMeta();
      // Código → token corto del usuario → token largo (las claves de página que salen de él no vencen).
      const corto = await graph<{ access_token: string }>("oauth/access_token", {
        params: { client_id: appId, client_secret: appSecret, redirect_uri: REDIRECT_META, code: q.code },
      });
      const largo = await graph<{ access_token: string }>("oauth/access_token", {
        params: {
          grant_type: "fb_exchange_token",
          client_id: appId,
          client_secret: appSecret,
          fb_exchange_token: corto.access_token,
        },
      });

      const paginas = await graph<{
        data: {
          id: string;
          name: string;
          access_token: string;
          picture?: { data?: { url?: string } };
          instagram_business_account?: { id: string; username?: string; name?: string; profile_picture_url?: string };
        }[];
      }>("me/accounts", {
        token: largo.access_token,
        params: {
          fields: "id,name,access_token,picture{url},instagram_business_account{id,username,name,profile_picture_url}",
          limit: "100",
        },
      });

      let conectados = 0;
      const avisos: string[] = [];
      for (const p of paginas.data ?? []) {
        // Recibir los mensajes de esta página (y de su Instagram) en el webhook de CENTRALA.
        try {
          await graph(`${p.id}/subscribed_apps`, {
            metodo: "POST",
            token: p.access_token,
            params: { subscribed_fields: "messages,messaging_postbacks,message_echoes,message_reads" },
          });
        } catch (err) {
          avisos.push(`${p.name}: ${err instanceof Error ? err.message : "no se pudo suscribir"}`);
          continue;
        }

        const canales = [
          { tipo: "MESSENGER", externoId: p.id, paginaId: null, nombre: p.name, usuario: null, fotoUrl: p.picture?.data?.url ?? null },
          ...(p.instagram_business_account
            ? [
                {
                  tipo: "INSTAGRAM",
                  externoId: p.instagram_business_account.id,
                  paginaId: p.id,
                  nombre: p.instagram_business_account.name || p.instagram_business_account.username || p.name,
                  usuario: p.instagram_business_account.username ? `@${p.instagram_business_account.username}` : null,
                  fotoUrl: p.instagram_business_account.profile_picture_url ?? null,
                },
              ]
            : []),
        ];
        for (const c of canales) {
          const existente = await prisma.canalMensajeria.findUnique({
            where: { tipo_externoId: { tipo: c.tipo, externoId: c.externoId } },
          });
          // Una página solo puede estar en una empresa de CENTRALA.
          if (existente && existente.empresaId !== empresaId && existente.activo) {
            avisos.push(`${c.nombre} ya está conectada en otra cuenta de CENTRALA`);
            continue;
          }
          const datos = { ...c, empresaId, tokenCifrado: cifrar(p.access_token), activo: true };
          if (existente) await prisma.canalMensajeria.update({ where: { id: existente.id }, data: datos });
          else await prisma.canalMensajeria.create({ data: datos });
          conectados++;
        }
      }

      // Trae en segundo plano las conversaciones que ya existían (la pantalla se actualiza sola).
      void (async () => {
        const canales = await prisma.canalMensajeria.findMany({ where: { empresaId, activo: true } });
        for (const c of canales) {
          await importarHistorial(c.id).catch((err) =>
            console.error(`[mensajeria] No se pudo traer el historial de ${c.nombre}:`, err instanceof Error ? err.message : err)
          );
        }
      })();

      registrarAuditoria({
        empresaId,
        usuarioId,
        accion: "MENSAJERIA_CONECTAR_META",
        entidad: "CanalMensajeria",
        detalle: `${conectados} canal(es) conectados`,
      });
      return volver({ conectados: String(conectados), ...(avisos.length ? { aviso: avisos.join(" · ") } : {}) });
    } catch (err) {
      request.log.error(err);
      return volver({ error: err instanceof Error ? err.message : "No se pudo conectar con Facebook" });
    }
  });
}

export async function mensajeriaRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  const puedeAtender = (permisos: string[]) => permisos.includes("mensajes.atender");
  const puedeConfigurar = (permisos: string[]) => permisos.includes("configuracion.administrar");

  // Datos para configurar la app de Meta (solo el dueño de la plataforma).
  app.get("/mensajeria/meta/info", async (request, reply) => {
    const usuario = await prisma.usuario.findUnique({ where: { id: request.user.usuarioId }, select: { email: true } });
    if (!usuario || !esSuperAdmin(usuario)) return reply.code(403).send({ error: "Solo el administrador de la plataforma" });
    return {
      webhookUrl: WEBHOOK_META,
      redirectUri: REDIRECT_META,
      appIdConfigurado: !!process.env.META_APP_ID,
      appSecretConfigurado: !!process.env.META_APP_SECRET,
      verifyTokenConfigurado: !!process.env.META_WEBHOOK_VERIFY_TOKEN,
    };
  });

  // Enlace a Facebook para que la tienda autorice su página e Instagram.
  app.get("/mensajeria/meta/conectar-url", async (request, reply) => {
    if (!puedeConfigurar(request.user.permisos)) {
      return reply.code(403).send({ error: "No tienes permiso para conectar canales" });
    }
    let appId: string;
    try {
      appId = configMeta().appId;
    } catch (err) {
      return reply.code(503).send({ error: err instanceof Error ? err.message : "Meta no está configurado" });
    }
    const state = app.jwt.sign(
      { usuarioId: request.user.usuarioId, empresaId: request.user.empresaId, rol: request.user.rol },
      { expiresIn: "15m" }
    );
    const url = new URL("https://www.facebook.com/v23.0/dialog/oauth");
    url.searchParams.set("client_id", appId);
    url.searchParams.set("redirect_uri", REDIRECT_META);
    url.searchParams.set("state", state);
    url.searchParams.set("scope", PERMISOS_META.join(","));
    url.searchParams.set("response_type", "code");
    return { url: url.toString() };
  });

  // Conectar WhatsApp con QR (coexistencia oficial de Meta): el negocio sigue usando su app de
  // WhatsApp Business en el celular y los mensajes también llegan a CENTRALA. Se activa cuando
  // está la variable META_WHATSAPP_CONFIG_ID (configuración de "Embedded Signup" de la app de Meta).
  app.get("/mensajeria/whatsapp/qr-config", async () => {
    const configId = process.env.META_WHATSAPP_CONFIG_ID?.trim();
    const appId = process.env.META_APP_ID?.trim();
    return configId && appId ? { disponible: true, appId, configId, version: GRAPH_VERSION } : { disponible: false };
  });

  app.post("/mensajeria/whatsapp/qr-conectar", async (request, reply) => {
    if (!puedeConfigurar(request.user.permisos)) {
      return reply.code(403).send({ error: "No tienes permiso para conectar canales" });
    }
    const body = (request.body ?? {}) as { code?: string; wabaId?: string; phoneNumberId?: string };
    const code = String(body.code ?? "").trim();
    const wabaId = String(body.wabaId ?? "").trim();
    let phoneNumberId = String(body.phoneNumberId ?? "").trim();
    if (!code || !/^\d+$/.test(wabaId) || (phoneNumberId && !/^\d+$/.test(phoneNumberId))) {
      return reply.code(400).send({ error: "Faltan datos de la conexión con WhatsApp. Vuelve a intentarlo." });
    }
    try {
      const { appId, appSecret } = configMeta();
      // El código del registro de Meta se cambia por la clave del negocio (dura mientras siga conectado).
      const { access_token: token } = await graph<{ access_token: string }>("oauth/access_token", {
        params: { client_id: appId, client_secret: appSecret, code },
      });
      const numeros = await graph<{ data: { id: string; display_phone_number?: string; verified_name?: string }[] }>(
        `${wabaId}/phone_numbers`,
        { token, params: { fields: "id,display_phone_number,verified_name" } }
      );
      const numero = (numeros.data ?? []).find((n) => n.id === phoneNumberId) ?? numeros.data?.[0];
      if (!numero) return reply.code(502).send({ error: "Meta no devolvió el número de WhatsApp de la cuenta" });
      phoneNumberId = numero.id;

      const r = await guardarCanalWhatsapp(request.user.empresaId, request.user.usuarioId, { phoneNumberId, wabaId, token, numero });
      if ("error" in r) return reply.code(409).send({ error: r.error });

      // Traer contactos y hasta 6 meses de chats del celular (Meta solo lo permite en las primeras 24 horas).
      let historial = true;
      for (const tipo of ["smb_app_state_sync", "history"]) {
        try {
          await graph(`${phoneNumberId}/smb_app_data`, { metodo: "POST", token, cuerpo: { messaging_product: "whatsapp", sync_type: tipo } });
        } catch (err) {
          historial = false;
          request.log.warn({ err }, `No se pudo pedir ${tipo} a Meta`);
        }
      }
      return { ok: true, nombre: r.nombre, numero: r.numero, historial };
    } catch (err) {
      request.log.error(err);
      return reply.code(502).send({ error: `Meta no completó la conexión: ${err instanceof Error ? err.message : "error"}` });
    }
  });

  // Conectar un número de WhatsApp a mano (pruebas, mientras Meta aprueba el botón de conexión):
  // id del número, id de la cuenta de WhatsApp Business y la clave de acceso (se guarda cifrada).
  app.post("/mensajeria/whatsapp/conectar", async (request, reply) => {
    if (!puedeConfigurar(request.user.permisos)) {
      return reply.code(403).send({ error: "No tienes permiso para conectar canales" });
    }
    const body = (request.body ?? {}) as { phoneNumberId?: string; wabaId?: string; token?: string };
    const phoneNumberId = String(body.phoneNumberId ?? "").trim();
    const wabaId = String(body.wabaId ?? "").trim();
    const token = String(body.token ?? "").trim();
    if (!/^\d+$/.test(phoneNumberId) || !/^\d+$/.test(wabaId) || token.length < 20) {
      return reply.code(400).send({ error: "Revisa el identificador del número, el de la cuenta y la clave de acceso" });
    }
    try {
      const numero = await graph<{ display_phone_number?: string; verified_name?: string }>(phoneNumberId, {
        token,
        params: { fields: "display_phone_number,verified_name" },
      });
      const r = await guardarCanalWhatsapp(request.user.empresaId, request.user.usuarioId, { phoneNumberId, wabaId, token, numero });
      if ("error" in r) return reply.code(409).send({ error: r.error });
      return { ok: true, nombre: r.nombre, numero: r.numero };
    } catch (err) {
      request.log.error(err);
      return reply.code(502).send({ error: `Meta no aceptó los datos: ${err instanceof Error ? err.message : "error"}` });
    }
  });

  app.get("/mensajeria/canales", async (request, reply) => {
    if (!puedeAtender(request.user.permisos) && !puedeConfigurar(request.user.permisos)) {
      return reply.code(403).send({ error: "No tienes permiso para ver los mensajes" });
    }
    return prisma.canalMensajeria.findMany({
      where: { empresaId: request.user.empresaId, activo: true },
      select: { id: true, tipo: true, nombre: true, usuario: true, fotoUrl: true, creadoEn: true },
      orderBy: [{ tipo: "asc" }, { nombre: "asc" }],
    });
  });

  app.delete("/mensajeria/canales/:id", async (request, reply) => {
    if (!puedeConfigurar(request.user.permisos)) {
      return reply.code(403).send({ error: "No tienes permiso para desconectar canales" });
    }
    const { id } = request.params as { id: string };
    const r = await prisma.canalMensajeria.updateMany({
      where: { id, empresaId: request.user.empresaId },
      data: { activo: false },
    });
    if (r.count === 0) return reply.code(404).send({ error: "Canal no encontrado" });
    registrarAuditoria({
      empresaId: request.user.empresaId,
      usuarioId: request.user.usuarioId,
      accion: "MENSAJERIA_DESCONECTAR",
      entidad: "CanalMensajeria",
      entidadId: id,
    });
    return { ok: true };
  });

  // Trae las conversaciones recientes de todos los canales conectados (historial).
  app.post("/mensajeria/canales/importar", async (request, reply) => {
    if (!puedeAtender(request.user.permisos)) return reply.code(403).send({ error: "No tienes permiso" });
    const canales = await prisma.canalMensajeria.findMany({
      where: { empresaId: request.user.empresaId, activo: true, tipo: { in: ["MESSENGER", "INSTAGRAM"] } },
    });
    // Con el historial completo puede tardar varios minutos: se hace en segundo plano y la
    // bandeja se va llenando sola (cada conversación avisa en tiempo real).
    const empresaId = request.user.empresaId;
    void (async () => {
      for (const c of canales) {
        try {
          const r = await importarHistorial(c.id);
          console.log(`[mensajeria] Historial de ${c.usuario || c.nombre}: ${r.conversaciones} conversaciones, ${r.mensajes} mensajes nuevos`);
        } catch (err) {
          console.error(`[mensajeria] No se pudo traer el historial de ${c.nombre}:`, err instanceof Error ? err.message : err);
        }
      }
      emitMensajeNuevo(empresaId, { conversacionId: "", mensajeId: "", tipoCanal: "HISTORIAL" });
    })();
    return { enProceso: true, canales: canales.length };
  });

  // No leídos por canal (para las pestañas y el menú).
  app.get("/mensajeria/resumen", async (request) => {
    if (!puedeAtender(request.user.permisos)) return { total: 0, porCanal: {} };
    const filas = await prisma.conversacionMensajeria.findMany({
      where: { empresaId: request.user.empresaId, noLeidos: { gt: 0 }, canal: { activo: true } },
      select: { noLeidos: true, canal: { select: { tipo: true } } },
    });
    const porCanal: Record<string, number> = {};
    for (const f of filas) porCanal[f.canal.tipo] = (porCanal[f.canal.tipo] ?? 0) + 1;
    return { total: filas.length, porCanal };
  });

  app.get("/mensajeria/conversaciones", async (request, reply) => {
    if (!puedeAtender(request.user.permisos)) return reply.code(403).send({ error: "No tienes permiso para ver los mensajes" });
    const q = request.query as { tipo?: string; buscar?: string };
    const tipo = CANALES.includes(q.tipo as (typeof CANALES)[number]) ? q.tipo : undefined;
    const buscar = q.buscar?.trim();
    const conversaciones = await prisma.conversacionMensajeria.findMany({
      where: {
        empresaId: request.user.empresaId,
        canal: { activo: true, ...(tipo ? { tipo } : {}) },
        ...(buscar
          ? {
              OR: [
                { contactoNombre: { contains: buscar, mode: "insensitive" } },
                { contactoUsuario: { contains: buscar, mode: "insensitive" } },
                { ultimoMensajeTexto: { contains: buscar, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      include: { canal: { select: { tipo: true, nombre: true, usuario: true } } },
      orderBy: { ultimoMensajeEn: "desc" },
      take: 200,
    });
    return conversaciones.map(({ canal, ...c }) => ({
      ...c,
      tipoCanal: canal.tipo,
      canalNombre: canal.usuario || canal.nombre,
      ventanaAbierta: !!c.ultimoEntranteEn && Date.now() - c.ultimoEntranteEn.getTime() < VENTANA_RESPUESTA_MS,
    }));
  });

  // Mensajes de una conversación (al abrirla queda leída).
  app.get("/mensajeria/conversaciones/:id/mensajes", async (request, reply) => {
    if (!puedeAtender(request.user.permisos)) return reply.code(403).send({ error: "No tienes permiso para ver los mensajes" });
    const { id } = request.params as { id: string };
    const conversacion = await prisma.conversacionMensajeria.findFirst({
      where: { id, empresaId: request.user.empresaId },
    });
    if (!conversacion) return reply.code(404).send({ error: "Conversación no encontrada" });
    if (conversacion.noLeidos > 0) {
      await prisma.conversacionMensajeria.update({ where: { id }, data: { noLeidos: 0 } });
    }
    const mensajes = await prisma.mensajeMensajeria.findMany({
      where: { conversacionId: id },
      orderBy: { creadoEn: "desc" },
      take: 300,
    });
    const cliente = conversacion.clienteId
      ? await prisma.cliente.findFirst({
          where: { id: conversacion.clienteId, empresaId: request.user.empresaId },
          select: { id: true, nombre: true, telefono: true, email: true, cedula: true, puntos: true },
        })
      : null;
    return { mensajes: mensajes.reverse(), cliente };
  });

  app.post("/mensajeria/conversaciones/:id/mensajes", async (request, reply) => {
    if (!puedeAtender(request.user.permisos)) return reply.code(403).send({ error: "No tienes permiso para responder" });
    const { id } = request.params as { id: string };
    const texto = String((request.body as { texto?: string })?.texto ?? "").trim();
    if (!texto) return reply.code(400).send({ error: "Escribe un mensaje" });
    if (texto.length > 1000) return reply.code(400).send({ error: "El mensaje es muy largo (máximo 1000 caracteres)" });

    const conversacion = await prisma.conversacionMensajeria.findFirst({
      where: { id, empresaId: request.user.empresaId },
      include: { canal: true },
    });
    if (!conversacion || !conversacion.canal.activo) return reply.code(404).send({ error: "Conversación no encontrada" });

    // Meta solo deja responder libremente durante 24 horas después del último mensaje del cliente.
    const abierta =
      !!conversacion.ultimoEntranteEn && Date.now() - conversacion.ultimoEntranteEn.getTime() < VENTANA_RESPUESTA_MS;
    if (!abierta) {
      return reply.code(409).send({
        error: "Pasaron más de 24 horas desde el último mensaje del cliente: Meta no permite responder hasta que vuelva a escribir.",
      });
    }

    try {
      const externoId = await enviarTextoMeta(conversacion.canal, conversacion.contactoExternoId, texto);
      const mensaje = await prisma.mensajeMensajeria.create({
        data: {
          empresaId: conversacion.empresaId,
          conversacionId: id,
          direccion: "SALIENTE",
          texto,
          externoId,
          usuarioId: request.user.usuarioId,
        },
      });
      await prisma.conversacionMensajeria.update({
        where: { id },
        data: { ultimoMensajeEn: mensaje.creadoEn, ultimoMensajeTexto: texto, noLeidos: 0 },
      });
      emitMensajeNuevo(conversacion.empresaId, {
        conversacionId: id,
        mensajeId: mensaje.id,
        tipoCanal: conversacion.canal.tipo,
        direccion: "SALIENTE",
      });
      return mensaje;
    } catch (err) {
      request.log.error(err);
      const msg = err instanceof ErrorMeta ? err.message : "No se pudo enviar el mensaje";
      return reply.code(502).send({ error: `Meta no aceptó el mensaje: ${msg}` });
    }
  });

  // Enviar una foto, nota de voz, video o documento (llega en base64 desde el navegador).
  app.post("/mensajeria/conversaciones/:id/adjuntos", { bodyLimit: 30 * 1024 * 1024 }, async (request, reply) => {
    if (!puedeAtender(request.user.permisos)) return reply.code(403).send({ error: "No tienes permiso para responder" });
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { mime?: string; nombre?: string; datos?: string; texto?: string };
    const mime = String(body.mime ?? "").split(";")[0].trim().toLowerCase();
    if (!MIMES_PERMITIDOS.test(mime)) {
      return reply.code(400).send({ error: "Ese tipo de archivo no se puede enviar. Usa fotos (JPG, PNG), audios o PDF." });
    }
    let datos: Buffer = Buffer.from(String(body.datos ?? ""), "base64");
    if (datos.length === 0) return reply.code(400).send({ error: "El archivo está vacío" });
    const tipo = tipoDeMime(mime);
    const limite = tipo === "IMAGEN" ? TAMANO_MAX_IMAGEN : TAMANO_MAX_ENVIO;
    if (datos.length > limite) {
      return reply.code(400).send({ error: `El archivo pesa más de ${Math.round(limite / 1024 / 1024)} MB` });
    }
    const texto = String(body.texto ?? "").trim().slice(0, 1000) || null;

    const conversacion = await prisma.conversacionMensajeria.findFirst({
      where: { id, empresaId: request.user.empresaId },
      include: { canal: true },
    });
    if (!conversacion || !conversacion.canal.activo) return reply.code(404).send({ error: "Conversación no encontrada" });
    const abierta =
      !!conversacion.ultimoEntranteEn && Date.now() - conversacion.ultimoEntranteEn.getTime() < VENTANA_RESPUESTA_MS;
    if (!abierta) {
      return reply.code(409).send({
        error: "Pasaron más de 24 horas desde el último mensaje del cliente: Meta no permite responder hasta que vuelva a escribir.",
      });
    }

    let mimeFinal = mime;
    let nombre = body.nombre?.slice(0, 120) || null;
    if (tipo === "AUDIO") {
      try {
        const c = await convertirAudio(datos, mime, conversacion.canal.tipo);
        datos = c.datos;
        mimeFinal = c.mime;
        nombre = `nota-de-voz.${c.ext}`;
      } catch (err) {
        request.log.error(err);
        return reply.code(500).send({ error: err instanceof Error ? err.message : "No se pudo preparar el audio" });
      }
    }

    const guardado = await guardarAdjunto(conversacion.empresaId, datos, mimeFinal, nombre);
    try {
      const externoId = await enviarAdjuntoMeta(conversacion.canal, conversacion.contactoExternoId, {
        tipo,
        url: guardado.url,
        nombre,
        texto,
      });
      const mensaje = await prisma.mensajeMensajeria.create({
        data: {
          empresaId: conversacion.empresaId,
          conversacionId: id,
          direccion: "SALIENTE",
          tipo,
          // En WhatsApp el texto va como pie de foto; en los demás canales se manda aparte.
          texto: conversacion.canal.tipo === "WHATSAPP" && tipo !== "AUDIO" ? texto : null,
          adjuntoUrl: guardado.url,
          externoId,
          usuarioId: request.user.usuarioId,
        },
      });
      let ultimo = mensaje;
      if (texto && !(conversacion.canal.tipo === "WHATSAPP" && tipo !== "AUDIO")) {
        const externoTexto = await enviarTextoMeta(conversacion.canal, conversacion.contactoExternoId, texto);
        ultimo = await prisma.mensajeMensajeria.create({
          data: {
            empresaId: conversacion.empresaId,
            conversacionId: id,
            direccion: "SALIENTE",
            texto,
            externoId: externoTexto,
            usuarioId: request.user.usuarioId,
          },
        });
      }
      await prisma.conversacionMensajeria.update({
        where: { id },
        data: { ultimoMensajeEn: ultimo.creadoEn, ultimoMensajeTexto: resumenDe(ultimo.tipo, ultimo.texto), noLeidos: 0 },
      });
      emitMensajeNuevo(conversacion.empresaId, {
        conversacionId: id,
        mensajeId: ultimo.id,
        tipoCanal: conversacion.canal.tipo,
        direccion: "SALIENTE",
      });
      return mensaje;
    } catch (err) {
      request.log.error(err);
      await prisma.adjuntoMensajeria.delete({ where: { id: guardado.id } }).catch(() => {});
      const msg = err instanceof ErrorMeta || err instanceof ErrorMetaLocal ? err.message : "No se pudo enviar el archivo";
      return reply.code(502).send({ error: `Meta no aceptó el archivo: ${msg}` });
    }
  });

  // ---------- Respuestas rápidas (mensajes predeterminados) ----------

  app.get("/mensajeria/respuestas", async (request, reply) => {
    if (!puedeAtender(request.user.permisos)) return reply.code(403).send({ error: "No tienes permiso" });
    return prisma.respuestaRapida.findMany({
      where: { empresaId: request.user.empresaId },
      orderBy: [{ orden: "asc" }, { atajo: "asc" }],
      select: { id: true, atajo: true, texto: true, orden: true },
    });
  });

  const leerRespuesta = (body: unknown) => {
    const b = (body ?? {}) as { atajo?: string; texto?: string };
    const atajo = String(b.atajo ?? "")
      .trim()
      .replace(/^\/+/, "")
      .toLowerCase()
      .replace(/\s+/g, "-")
      .slice(0, 30);
    const texto = String(b.texto ?? "").trim().slice(0, 1000);
    return { atajo, texto };
  };

  app.post("/mensajeria/respuestas", async (request, reply) => {
    if (!puedeAtender(request.user.permisos)) return reply.code(403).send({ error: "No tienes permiso" });
    const { atajo, texto } = leerRespuesta(request.body);
    if (!atajo || !texto) return reply.code(400).send({ error: "Escribe el atajo y el mensaje" });
    const total = await prisma.respuestaRapida.count({ where: { empresaId: request.user.empresaId } });
    if (total >= 200) return reply.code(400).send({ error: "Máximo 200 respuestas rápidas" });
    return prisma.respuestaRapida.create({
      data: { empresaId: request.user.empresaId, atajo, texto, orden: total },
      select: { id: true, atajo: true, texto: true, orden: true },
    });
  });

  app.put("/mensajeria/respuestas/:id", async (request, reply) => {
    if (!puedeAtender(request.user.permisos)) return reply.code(403).send({ error: "No tienes permiso" });
    const { id } = request.params as { id: string };
    const { atajo, texto } = leerRespuesta(request.body);
    if (!atajo || !texto) return reply.code(400).send({ error: "Escribe el atajo y el mensaje" });
    const r = await prisma.respuestaRapida.updateMany({ where: { id, empresaId: request.user.empresaId }, data: { atajo, texto } });
    if (r.count === 0) return reply.code(404).send({ error: "Respuesta no encontrada" });
    return { ok: true };
  });

  app.delete("/mensajeria/respuestas/:id", async (request, reply) => {
    if (!puedeAtender(request.user.permisos)) return reply.code(403).send({ error: "No tienes permiso" });
    const { id } = request.params as { id: string };
    await prisma.respuestaRapida.deleteMany({ where: { id, empresaId: request.user.empresaId } });
    return { ok: true };
  });

  // ---------- Automatizaciones (bienvenida y fuera de horario) ----------

  app.get("/mensajeria/automatizaciones", async (request, reply) => {
    if (!puedeAtender(request.user.permisos)) return reply.code(403).send({ error: "No tienes permiso" });
    const c = await prisma.automatizacionMensajeria.findUnique({ where: { empresaId: request.user.empresaId } });
    const config = {
      bienvenidaActiva: c?.bienvenidaActiva ?? false,
      bienvenidaTexto: c?.bienvenidaTexto ?? "",
      ausenciaActiva: c?.ausenciaActiva ?? false,
      ausenciaTexto: c?.ausenciaTexto ?? "",
      horario: (c?.horario as Horario | null) ?? null,
      zonaHoraria: c?.zonaHoraria ?? "America/Bogota",
    };
    return { ...config, abiertoAhora: dentroDeHorario(config.horario, config.zonaHoraria) };
  });

  app.put("/mensajeria/automatizaciones", async (request, reply) => {
    if (!puedeConfigurar(request.user.permisos)) {
      return reply.code(403).send({ error: "Solo el administrador puede cambiar los mensajes automáticos" });
    }
    const b = (request.body ?? {}) as Record<string, unknown>;
    const hora = /^([01]?\d|2[0-3]):[0-5]\d$/;
    let horario: Horario | null = null;
    if (b.horario && typeof b.horario === "object") {
      horario = {};
      for (const [dia, v] of Object.entries(b.horario as Record<string, any>)) {
        if (!/^[0-6]$/.test(dia)) continue;
        if (v && hora.test(String(v.abre)) && hora.test(String(v.cierra))) {
          (horario as any)[dia] = { abre: String(v.abre), cierra: String(v.cierra) };
        } else {
          (horario as any)[dia] = null;
        }
      }
    }
    const datos = {
      bienvenidaActiva: b.bienvenidaActiva === true,
      bienvenidaTexto: String(b.bienvenidaTexto ?? "").trim().slice(0, 1000) || null,
      ausenciaActiva: b.ausenciaActiva === true,
      ausenciaTexto: String(b.ausenciaTexto ?? "").trim().slice(0, 1000) || null,
      horario: (horario ?? undefined) as any,
    };
    if (datos.bienvenidaActiva && !datos.bienvenidaTexto) return reply.code(400).send({ error: "Escribe el mensaje de bienvenida" });
    if (datos.ausenciaActiva && (!datos.ausenciaTexto || !horario)) {
      return reply.code(400).send({ error: "Para el mensaje fuera de horario escribe el texto y el horario de atención" });
    }
    await prisma.automatizacionMensajeria.upsert({
      where: { empresaId: request.user.empresaId },
      create: { empresaId: request.user.empresaId, ...datos },
      update: datos,
    });
    registrarAuditoria({
      empresaId: request.user.empresaId,
      usuarioId: request.user.usuarioId,
      accion: "MENSAJERIA_AUTOMATIZACIONES",
      entidad: "AutomatizacionMensajeria",
      entidadId: request.user.empresaId,
      detalle: `Bienvenida ${datos.bienvenidaActiva ? "activa" : "apagada"}, fuera de horario ${datos.ausenciaActiva ? "activo" : "apagado"}`,
    });
    return { ok: true };
  });

  // ---------- Conexión con Productos, Ventas y Facturación electrónica ----------

  const responderError = (reply: any, err: unknown, respaldo: string) => {
    if (err instanceof ErrorChat || err instanceof ErrorFacturacion) return reply.code(err.status).send({ error: err.message });
    if (err instanceof ErrorMeta || err instanceof ErrorMetaLocal) return reply.code(502).send({ error: `Meta no aceptó el mensaje: ${err.message}` });
    app.log.error(err);
    return reply.code(500).send({ error: respaldo });
  };

  app.get("/mensajeria/productos", async (request, reply) => {
    if (!puedeAtender(request.user.permisos)) return reply.code(403).send({ error: "No tienes permiso" });
    const { q } = request.query as { q?: string };
    return buscarProductosChat(request.user.empresaId, String(q ?? ""));
  });

  app.get("/mensajeria/productos/:id/ficha", async (request, reply) => {
    if (!puedeAtender(request.user.permisos)) return reply.code(403).send({ error: "No tienes permiso" });
    const { id } = request.params as { id: string };
    try {
      const f = await fichaProducto(request.user.empresaId, id);
      return { texto: f.texto, imagen: f.imagen, variantes: f.grupo.variantes, stock: f.grupo.stock };
    } catch (err) {
      return responderError(reply, err, "No se pudo armar la ficha del producto");
    }
  });

  app.post("/mensajeria/conversaciones/:id/producto", async (request, reply) => {
    if (!puedeAtender(request.user.permisos)) return reply.code(403).send({ error: "No tienes permiso para responder" });
    const { id } = request.params as { id: string };
    const b = (request.body ?? {}) as { productoId?: string; texto?: string; conFoto?: boolean };
    if (!b.productoId) return reply.code(400).send({ error: "Elige un producto" });
    try {
      await enviarProductoChat(request.user.empresaId, id, b.productoId, {
        texto: b.texto,
        conFoto: b.conFoto,
        usuarioId: request.user.usuarioId,
      });
      return { ok: true };
    } catch (err) {
      return responderError(reply, err, "No se pudo enviar el producto");
    }
  });

  app.get("/mensajeria/conversaciones/:id/compras", async (request, reply) => {
    if (!puedeAtender(request.user.permisos)) return reply.code(403).send({ error: "No tienes permiso" });
    const { id } = request.params as { id: string };
    try {
      const [r, config, saldo] = await Promise.all([
        comprasDeConversacion(request.user.empresaId, id),
        prisma.facturacionConfig.findUnique({ where: { empresaId: request.user.empresaId }, select: { activo: true } }),
        saldoFacturacion(request.user.empresaId),
      ]);
      const conectada = !!config?.activo;
      return {
        ...r,
        facturacion: { conectada, disponibles: saldo.disponibles, puedeEmitir: conectada && saldo.disponibles > 0 },
      };
    } catch (err) {
      return responderError(reply, err, "No se pudieron cargar las compras");
    }
  });

  app.post("/mensajeria/conversaciones/:id/compras/:ventaId/resumen", async (request, reply) => {
    if (!puedeAtender(request.user.permisos)) return reply.code(403).send({ error: "No tienes permiso para responder" });
    const { id, ventaId } = request.params as { id: string; ventaId: string };
    try {
      await enviarResumenCompraChat(request.user.empresaId, id, ventaId, request.user.usuarioId);
      return { ok: true };
    } catch (err) {
      return responderError(reply, err, "No se pudo enviar el resumen");
    }
  });

  // Factura electrónica por el chat: si ya está emitida se envía el PDF; si no, se emite (gasta 1
  // del paquete) y el PDF sale solo apenas la DIAN la apruebe.
  app.post("/mensajeria/conversaciones/:id/compras/:ventaId/factura", async (request, reply) => {
    if (!puedeAtender(request.user.permisos)) return reply.code(403).send({ error: "No tienes permiso para responder" });
    const { id, ventaId } = request.params as { id: string; ventaId: string };
    const empresaId = request.user.empresaId;
    try {
      await conversacionAbierta(empresaId, id);
      const venta = await prisma.venta.findFirst({ where: { id: ventaId, empresaId }, select: { id: true } });
      if (!venta) return reply.code(404).send({ error: "Venta no encontrada" });
      const emitida = await prisma.comprobanteElectronico.findFirst({
        where: { ventaId, tipo: "FACTURA", estado: "EMITIDA" },
        orderBy: { creadoEn: "desc" },
      });
      if (emitida) {
        await enviarFacturaChat(empresaId, emitida.id, id, request.user.usuarioId);
        return { estado: "ENVIADA" };
      }
      if (!request.user.permisos.includes("ventas.crear") && !request.user.permisos.includes("ventas.editar")) {
        return reply.code(403).send({ error: "No tienes permiso para emitir facturas" });
      }
      const c = await solicitarFacturaVenta(empresaId, ventaId, { enviarAConversacionId: id });
      registrarAuditoria({
        empresaId,
        usuarioId: request.user.usuarioId,
        accion: "FACTURA_ELECTRONICA_SOLICITADA",
        entidad: "Venta",
        entidadId: ventaId,
        detalle: "Pedida desde Mensajes para enviarla por el chat",
      });
      return { estado: c.estado === "EMITIDA" ? "ENVIADA" : "EN_PROCESO" };
    } catch (err) {
      return responderError(reply, err, "No se pudo enviar la factura");
    }
  });

  // Desde el detalle de una venta: ¿con qué conversación se le puede escribir a ese cliente?
  app.get("/mensajeria/ventas/:ventaId/conversacion", async (request, reply) => {
    if (!puedeAtender(request.user.permisos)) return { conversacion: null };
    const { ventaId } = request.params as { ventaId: string };
    return { conversacion: await conversacionDeVenta(request.user.empresaId, ventaId) };
  });

  // Vincular un cliente de CENTRALA, asignar a un usuario o cerrar la conversación.
  app.patch("/mensajeria/conversaciones/:id", async (request, reply) => {
    if (!puedeAtender(request.user.permisos)) return reply.code(403).send({ error: "No tienes permiso" });
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { clienteId?: string | null; asignadoAId?: string | null; estado?: string };
    const data: Record<string, unknown> = {};
    if (body.clienteId !== undefined) {
      if (body.clienteId) {
        const cliente = await prisma.cliente.findFirst({ where: { id: body.clienteId, empresaId: request.user.empresaId } });
        if (!cliente) return reply.code(400).send({ error: "Cliente no encontrado" });
      }
      data.clienteId = body.clienteId || null;
    }
    if (body.asignadoAId !== undefined) data.asignadoAId = body.asignadoAId || null;
    if (body.estado === "ABIERTA" || body.estado === "CERRADA") data.estado = body.estado;
    const r = await prisma.conversacionMensajeria.updateMany({ where: { id, empresaId: request.user.empresaId }, data });
    if (r.count === 0) return reply.code(404).send({ error: "Conversación no encontrada" });
    return { ok: true };
  });
}
