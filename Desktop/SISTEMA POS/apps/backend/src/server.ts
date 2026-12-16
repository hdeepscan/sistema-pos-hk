// Servidor principal de la app web CENTRALA (desplegada en Railway desde la rama main).
import "dotenv/config";
import Fastify from "fastify";
import cors from "@fastify/cors";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { execSync } from "node:child_process";
import { registerJwt } from "./lib/jwt.js";
import { initWebSocket } from "./lib/ws.js";
import { authRoutes } from "./routes/auth.js";
import { sucursalesRoutes } from "./routes/sucursales.js";
import { productosRoutes } from "./routes/productos.js";
import { inventarioRoutes } from "./routes/inventario.js";
import { ventasRoutes } from "./routes/ventas.js";
import { clientesRoutes } from "./routes/clientes.js";
import { proveedoresRoutes } from "./routes/proveedores.js";
import { gastosRoutes } from "./routes/gastos.js";
import { reportesRoutes } from "./routes/reportes.js";
import { clientesAnalisisRoutes } from "./routes/clientes-analisis.js";
import { shopifyRoutes } from "./routes/shopify.js";
import { webhooksShopifyRoutes } from "./routes/webhooks-shopify.js";
import { coleccionesRoutes } from "./routes/colecciones.js";
import { metaRoutes } from "./routes/meta.js";
import { creditosRoutes } from "./routes/creditos.js";
import { creditosManualesRoutes } from "./routes/creditos-manuales.js";
import { cuentasBancariasRoutes } from "./routes/cuentas-bancarias.js";
import { calendarioRoutes } from "./routes/calendario.js";
import { usuariosRoutes } from "./routes/usuarios.js";
import { plantillaReciboRoutes } from "./routes/plantilla-recibo.js";
import { pedidosShopifyRoutes } from "./routes/pedidos-shopify.js";
import { backupRoutes } from "./routes/backup.js";
import { cajaRoutes } from "./routes/caja.js";
import { fidelizacionRoutes } from "./routes/fidelizacion.js";
import { contabilidadRoutes } from "./routes/contabilidad.js";
import { conciliacionRoutes } from "./routes/conciliacion.js";
import { asistenteRoutes } from "./routes/asistente.js";
import { referidosRoutes } from "./routes/referidos.js";
import { cotizacionesRoutes } from "./routes/cotizaciones.js";
import { rutasPagos } from "./routes/pagos.js";
import { rutasValidar } from "./routes/validar.js";
import { rutasWebhook } from "./routes/webhook.js";
import { diagnosticRoutes } from "./routes/diagnostic.js";
import { mensajeriaRoutes, mensajeriaCallbackRoutes } from "./routes/mensajeria.js";
import { webhooksMetaRoutes } from "./routes/webhooks-meta.js";
import adminRoutes from "./routes/admin.js";
import { adminSuscripcionesRoutes } from "./routes/admin-suscripciones.js";
import { adminPlataformaRoutes } from "./routes/admin-plataforma.js";
import { soporteRoutes } from "./routes/soporte.js";
import { plataformaPublicaRoutes } from "./routes/plataforma-publica.js";
import { cobranzaRoutes } from "./routes/cobranza.js";
import { registrarErrorPlataforma } from "./lib/plataforma.js";
import { iniciarRecordatorios } from "./lib/recordatorios.js";
import { aplicarPreciosNuevos } from "./lib/precios-planes.js";
import { iniciarPollerShopify } from "./lib/poller.js";
import { facturacionRoutes } from "./routes/facturacion.js";
import { nominaRoutes } from "./routes/nomina.js";
import { iniciarFacturacionElectronica } from "./lib/facturacion.js";
import { revisarCorreoDueno } from "./lib/correos.js";
import { iniciarBackupAutomatico } from "./lib/auto-backup.js";
import { iniciarShopifyQueueWorker } from "./lib/shopify-queue-worker.js";
// bodyLimit ampliado para permitir subir imagenes de producto en base64 y
// restaurar backups (.sql) de varios negocios/años de historial.
const app = Fastify({ logger: true, bodyLimit: 200 * 1024 * 1024 });

// Los errores 500 quedan registrados para el centro de alertas del panel de CENTRALA.
app.setErrorHandler((errorCrudo, request, reply) => {
  const error = errorCrudo as Error;
  const estado = (error as any).statusCode ?? 500;
  if (estado >= 500) {
    registrarErrorPlataforma({
      origen: "SERVIDOR",
      mensaje: error.message || "Error interno",
      detalle: error.stack,
      ruta: `${request.method} ${request.url.split("?")[0]}`,
      empresaId: (request as any).user?.empresaId ?? null,
    });
  }
  reply.status(estado).send(error);
});
process.on("unhandledRejection", (motivo) => {
  console.error("[servidor] Promesa rechazada sin manejar:", motivo);
  registrarErrorPlataforma({ origen: "SERVIDOR", mensaje: `Promesa sin manejar: ${motivo instanceof Error ? motivo.message : String(motivo)}`, detalle: motivo instanceof Error ? motivo.stack : undefined });
});

await app.register(cors, { origin: process.env.CORS_ORIGIN ?? "*" });
await registerJwt(app);

await app.register(authRoutes);
await app.register(sucursalesRoutes);
await app.register(productosRoutes);
await app.register(inventarioRoutes);
await app.register(ventasRoutes);
await app.register(clientesRoutes);
await app.register(proveedoresRoutes);
await app.register(gastosRoutes);
await app.register(reportesRoutes);
await app.register(clientesAnalisisRoutes);
await app.register(shopifyRoutes);
await app.register(webhooksShopifyRoutes);
await app.register(coleccionesRoutes);
await app.register(metaRoutes);
await app.register(creditosRoutes);
await app.register(creditosManualesRoutes);
await app.register(cuentasBancariasRoutes);
await app.register(calendarioRoutes);
await app.register(usuariosRoutes);
await app.register(plantillaReciboRoutes);
await app.register(pedidosShopifyRoutes);
await app.register(backupRoutes);
await app.register(cajaRoutes);
await app.register(fidelizacionRoutes);
await app.register(contabilidadRoutes);
await app.register(conciliacionRoutes);
await app.register(asistenteRoutes);
await app.register(referidosRoutes);
await app.register(cotizacionesRoutes);
await app.register(rutasPagos);
await app.register(rutasValidar);
await app.register(rutasWebhook);
await app.register(diagnosticRoutes);
await app.register(mensajeriaRoutes);
await app.register(mensajeriaCallbackRoutes);
await app.register(webhooksMetaRoutes);
await app.register(facturacionRoutes);
await app.register(nominaRoutes);
await app.register(adminRoutes, { prefix: "/admin" });
await app.register(adminSuscripcionesRoutes, { prefix: "/admin" });
await app.register(adminPlataformaRoutes, { prefix: "/admin" });
await app.register(soporteRoutes);
await app.register(plataformaPublicaRoutes);
await app.register(cobranzaRoutes);

app.get("/health", async () => ({ ok: true }));

// Servir frontend web estático y SPA routing (DEBE SER LA ÚLTIMA RUTA)
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Búsqueda inteligente de la carpeta pública (A prueba de fallos)
let publicDir = join(__dirname, "public"); // 1. Asume que corre desde dist/ (Producción Docker)

if (!existsSync(publicDir)) {
  // 2. Si no existe, asume que corre desde src/ (Desarrollo local)
  publicDir = join(__dirname, "..", "dist", "public");
}

if (!existsSync(publicDir)) {
  // 3. Fallback absoluto de rescate para Docker (Toma la raíz del contenedor)
  publicDir = join(process.cwd(), "apps", "backend", "dist", "public");
}

const indexHtmlPath = join(publicDir, "index.html");

// Log seguro para la consola de Railway (no en disco C:\)
app.log.info(`[INIT] Directorio estático configurado en: ${publicDir}`);
app.log.info(`[INIT] ¿Existe index.html allí?: ${existsSync(indexHtmlPath)}`);

app.get("/*", async (request, reply) => {
  // Captura la ruta completa incluyendo subcarpetas (ej: assets/index.js)
  const pathParam = (request.params as any)["*"];
  const path = pathParam && pathParam !== "" ? pathParam : "index.html";

  // Ignorar check de salud
  if (path === "health") {
    reply.code(404).send({ error: "Not Found" });
    return;
  }

  const filePath = join(publicDir, path);

  // Prevenir Directory Traversal (seguridad)
  if (filePath.includes("..")) {
    reply.code(403).send({ error: "Forbidden" });
    return;
  }

  // 1. Intentar servir archivo estático (.js, .css, .png, etc.)
  // Verificamos que exista Y que sea un archivo (no una carpeta)
  if (existsSync(filePath) && statSync(filePath).isFile()) {
    try {
      const content = await readFile(filePath);
      const ext = path.split(".").pop() || "html";
      const mimeTypes: Record<string, string> = {
        html: "text/html",
        js: "application/javascript",
        css: "text/css",
        png: "image/png",
        jpg: "image/jpeg",
        gif: "image/gif",
        svg: "image/svg+xml",
        json: "application/json",
        webmanifest: "application/manifest+json",
        wasm: "application/wasm",
        ico: "image/x-icon",
        webp: "image/webp",
        mp3: "audio/mpeg",
        woff: "font/woff",
        woff2: "font/woff2",
        ttf: "font/ttf",
      };
      reply.header("Content-Type", mimeTypes[ext] || "application/octet-stream");
      // PWA: el service worker y el index nunca se cachean (cada deploy se ve de una);
      // los /assets/* llevan hash en el nombre, así que se pueden cachear por un año.
      if (path === "sw.js" || path === "index.html" || ext === "webmanifest") {
        reply.header("Cache-Control", "no-cache");
      } else if (path.startsWith("assets/")) {
        reply.header("Cache-Control", "public, max-age=31536000, immutable");
      }
      reply.send(content);
      return;
    } catch (err) {
      app.log.error(`[STATIC] Error reading ${filePath}: ${err}`);
    }
  }

  // 2. Si el archivo no existe (y es una ruta de navegación de la SPA), devolver index.html
  if (existsSync(indexHtmlPath)) {
    try {
      const content = await readFile(indexHtmlPath);
      reply.header("Content-Type", "text/html");
      reply.header("Cache-Control", "no-cache");
      reply.send(content);
      return;
    } catch (err) {
      app.log.error(`[STATIC] Error sirviendo index.html: ${err}`);
    }
  }

  app.log.error(`[STATIC] 404: File not found en ${filePath} y index.html tampoco existe.`);
  reply.code(404).send({ error: "Not Found" });
});

// 🔨 Sincronizar BD desde adentro de Node (porque Railway ignora el script start en package.json)
// Sin --accept-data-loss: Prisma aplica solo cambios que no pierden datos. Si un cambio
// borraría columnas/datos, se rechaza completo y el servidor arranca con el esquema anterior.
try {
  console.log("🔨 Sincronizando BD desde adentro de Node (sin pérdida de datos)...");
  execSync("npx prisma db push --skip-generate", { stdio: "inherit" });
  console.log("✅ Sincronización de BD completada.");
} catch (err) {
  console.error("💥💥💥 SINCRONIZACIÓN DE BD RECHAZADA: el esquema NO se aplicó a la base de datos.");
  console.error("💥 Posible cambio con pérdida de datos (columna/tabla eliminada, tipo cambiado o unique con duplicados).");
  console.error("💥 Revisa schema.prisma; el servidor sigue con el esquema anterior.", err);
}

const port = Number(process.env.PORT ?? 4000);
// "::" escucha por IPv6 e IPv4 a la vez: la red de Railway puede llegar por cualquiera de las dos.
// Si la máquina no tiene IPv6, se escucha solo por IPv4.
try {
  await app.listen({ port, host: "::" });
} catch (err: any) {
  if (err?.code !== "EAFNOSUPPORT" && err?.code !== "EADDRNOTAVAIL") throw err;
  await app.listen({ port, host: "0.0.0.0" });
}

initWebSocket(app.server);
iniciarPollerShopify();
iniciarFacturacionElectronica();
void revisarCorreoDueno();
iniciarRecordatorios();
void aplicarPreciosNuevos();
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error(
    "[seguridad] ⚠️⚠️ JWT_SECRET no está configurada o es muy corta: cualquiera podría fabricar sesiones. Configúrala en Railway con un valor largo y aleatorio."
  );
}
iniciarBackupAutomatico();
iniciarShopifyQueueWorker();
app.log.info("✅ Shopify Queue Worker iniciado en segundo plano");
