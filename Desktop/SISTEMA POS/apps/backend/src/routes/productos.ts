import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  CrearProductoSchema,
  DuplicarProductoSchema,
  CrearProductoCompletoSchema,
  CrearVarianteSchema,
  EdicionMasivaProductosSchema,
} from "@sistema-pos/shared";
import { prisma } from "../lib/prisma.js";
import {
  empujarProductoAShopify,
  subirImagenAShopify,
  crearVarianteEnShopify,
  crearProductoConVariantesEnShopify,
  crearProductoEnShopify,
  fijarInventarioEnShopify,
  asegurarUbicacionEcommerce,
  eliminarProductoEnShopify,
  eliminarVarianteEnShopify,
  subirImagenGaleria,
  eliminarImagenEnShopify,
  obtenerOpcionesShopifyProducto,
} from "../lib/shopify.js";
import { registrarAuditoria } from "../lib/auditoria.js";
import { buscarSugerencia } from "../lib/catalogo-codigos.js";
import { escribirPrecioMayoristaEnShopify } from "../lib/shopify-precio-mayorista.js";
import { mensajeDeValidacion } from "../lib/errores.js";
import {
  actualizarVarianteEnShopify,
  codigoBarrasEnUso,
  codigoBarrasNuevo,
  ShopifyRechazoVariante,
  skuConNuevosValores,
  skuDisponible,
  skuParaVariante,
} from "../lib/variante-edicion.js";

const EditarVarianteSchema = z.object({
  valores: z.array(z.string().trim().min(1, "Completa el valor de cada opción").max(80)).min(1).max(3).optional(),
  sku: z.string().trim().min(1, "El SKU no puede quedar vacío").max(64).optional(),
  codigoBarras: z.string().trim().max(64).nullable().optional(),
  precio: z.number().nonnegative().optional(),
});

// Qué historial tienen estos productos (ventas, compras, cotizaciones). Si tienen alguno no se
// pueden borrar: la base de datos lo impide para no perder ese historial.
async function historialDeProductos(ids: string[]): Promise<string[]> {
  const [ventas, compras, cotizaciones] = await Promise.all([
    prisma.ventaItem.count({ where: { productoId: { in: ids } } }),
    prisma.compraItem.count({ where: { productoId: { in: ids } } }),
    prisma.lineaCotizacion.count({ where: { productoId: { in: ids } } }),
  ]);
  return [ventas > 0 && "ventas", compras > 0 && "compras", cotizaciones > 0 && "cotizaciones"].filter(
    (x): x is string => !!x
  );
}

// Texto para buscar: sin tildes y en minúsculas ("Mórela" → "morela").
function normalizarBusqueda(texto: string): string {
  return texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function valoresDeTitulo(titulo: string | null): string[] {
  return titulo ? titulo.split("/").map((v) => v.trim()).filter(Boolean) : [];
}

// Genera un SKU corto aleatorio (8 caracteres: 4 letras + 4 números)
// Mucho más compacto que EAN-13 - ideal para etiquetas térmicas
// Ejemplo: "ABC12345", "XYZ98765"
function generarSKUCorto(): string {
  const letras = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let sku = "";
  // 4 letras aleatorias
  for (let i = 0; i < 4; i++) {
    sku += letras.charAt(Math.floor(Math.random() * letras.length));
  }
  // 4 números aleatorios
  for (let i = 0; i < 4; i++) {
    sku += Math.floor(Math.random() * 10);
  }
  return sku;
}

// Genera un SKU único aleatorio (garantiza que no exista en la base de datos)
async function generarSKUUnico(tx: Prisma.TransactionClient, empresaId: string): Promise<string> {
  let intento = 0;
  const maxIntentos = 100;
  while (intento < maxIntentos) {
    const sku = generarSKUCorto();
    const existe = await tx.producto.findUnique({
      where: { empresaId_sku: { empresaId, sku } },
    });
    if (!existe) return sku;
    intento++;
  }
  throw new Error("No se pudo generar un SKU único después de 100 intentos");
}

// Sin filas en ProductoSucursal = disponible en todas las sucursales.
// sucursalIds=[] limpia la restriccion (vuelve a "disponible en todas").
async function sincronizarDisponibilidad(
  tx: Prisma.TransactionClient,
  empresaId: string,
  productoIds: string[],
  sucursalIds: string[]
) {
  await tx.productoSucursal.deleteMany({ where: { productoId: { in: productoIds } } });
  if (sucursalIds.length === 0) return;
  const validas = await tx.sucursal.findMany({ where: { empresaId, id: { in: sucursalIds } }, select: { id: true } });
  const data = productoIds.flatMap((productoId) => validas.map((s) => ({ productoId, sucursalId: s.id })));
  if (data.length > 0) await tx.productoSucursal.createMany({ data });
}

export async function productosRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  // Categorias ya usadas por la empresa, para sugerirlas al crear/editar.
  app.get("/productos/categorias", async (request) => {
    const { empresaId } = request.user;
    const filas = await prisma.producto.findMany({
      where: { empresaId, categoria: { not: null } },
      distinct: ["categoria"],
      select: { categoria: true },
      orderBy: { categoria: "asc" },
    });
    return filas.map((f) => f.categoria).filter((c): c is string => !!c && c.trim().length > 0);
  });

  app.get("/productos", async (request) => {
    const { empresaId } = request.user;
    const { q, sucursalId } = request.query as { q?: string; sucursalId?: string };
    // Cada palabra debe aparecer en algún campo: "blusa negro m" encuentra esa variante exacta.
    // Se compara sin tildes ni mayúsculas, y "sesgos" encuentra "sesgo": antes "morela" no
    // encontraba "Mórela" y parecía que el producto no existía.
    const terminos = (q ?? "").trim().split(/\s+/).filter(Boolean).map(normalizarBusqueda);
    const productosTodos = await prisma.producto.findMany({
      where: {
        empresaId,
        activo: true,
        AND: [
          ...(sucursalId
            ? [{ OR: [{ sucursalesDisponibles: { none: {} } }, { sucursalesDisponibles: { some: { sucursalId } } }] }]
            : []),
        ],
      },
      include: sucursalId ? { inventario: { where: { sucursalId } } } : undefined,
      orderBy: { nombre: "asc" },
    });
    const productos =
      terminos.length === 0
        ? productosTodos
        : productosTodos.filter((p) => {
            const texto = normalizarBusqueda(
              [p.nombre, p.sku, p.codigoBarras, p.categoria, p.varianteTitulo, p.marca].filter(Boolean).join(" ")
            );
            return terminos.every(
              (t) => texto.includes(t) || (t.length > 3 && t.endsWith("s") && texto.includes(t.slice(0, -1)))
            );
          });
    // stockSucursal solo viene cuando se pide con sucursalId (lo usa el POS
    // para avisar de falta de existencias antes de cobrar).
    return productos.map((p) => {
      const { inventario, ...resto } = p as typeof p & { inventario?: { cantidad: number }[] };
      return { ...resto, stockSucursal: sucursalId ? inventario?.[0]?.cantidad ?? 0 : undefined };
    });
  });

  // Usado por el lector de código de barras en el POS: busca coincidencia exacta.
  // Si se pasa sucursalId, solo encuentra el producto si esta disponible ahi.
  app.get("/productos/buscar", async (request, reply) => {
    const { empresaId } = request.user;
    const { codigo, sucursalId } = request.query as { codigo?: string; sucursalId?: string };
    if (!codigo) return reply.code(400).send({ error: "Falta el parametro codigo" });

    const producto = await prisma.producto.findFirst({
      where: {
        empresaId,
        activo: true,
        OR: [{ codigoBarras: codigo }, { sku: codigo }],
      },
      include: {
        sucursalesDisponibles: true,
        ...(sucursalId ? { inventario: { where: { sucursalId } } } : {}),
      },
    });
    if (!producto) return reply.code(404).send({ error: "Producto no encontrado" });
    if (sucursalId && producto.sucursalesDisponibles.length > 0) {
      const disponibleAqui = producto.sucursalesDisponibles.some((d) => d.sucursalId === sucursalId);
      if (!disponibleAqui) {
        return reply.code(404).send({ error: "Este producto no esta disponible en esta sucursal" });
      }
    }
    const { sucursalesDisponibles, inventario, ...resto } = producto as typeof producto & {
      inventario?: { cantidad: number }[];
    };
    return { ...resto, stockSucursal: sucursalId ? inventario?.[0]?.cantidad ?? 0 : undefined };
  });

  // "Escanear y cargar": dice si el código ya es de un producto del negocio (con su stock)
  // y, si no, sugiere el nombre buscando el código en el catálogo público de productos.
  app.get("/productos/codigo-info", async (request, reply) => {
    const { empresaId } = request.user;
    const codigo = String((request.query as { codigo?: string }).codigo ?? "").trim();
    if (!codigo || codigo.length > 64) return reply.code(400).send({ error: "Código de barras inválido" });
    const producto = await prisma.producto.findFirst({
      where: { empresaId, OR: [{ codigoBarras: codigo }, { sku: codigo }] },
      orderBy: { activo: "desc" },
      select: {
        id: true, sku: true, nombre: true, precio: true, costo: true, categoria: true, marca: true,
        codigoBarras: true, imagenUrl: true, activo: true, varianteTitulo: true,
        inventario: { select: { sucursalId: true, cantidad: true } },
      },
    });
    if (producto) return { producto, sugerencia: null };
    return { producto: null, sugerencia: await buscarSugerencia(codigo) };
  });

  app.get("/productos/:id", async (request, reply) => {
    const { empresaId } = request.user;
    const { id } = request.params as { id: string };
    const producto = await prisma.producto.findFirst({
      where: { id, empresaId },
      include: { colecciones: { include: { coleccion: true } }, sucursalesDisponibles: true },
    });
    if (!producto) return reply.code(404).send({ error: "Producto no encontrado" });

    // Las variantes son las otras filas del mismo producto: comparten el
    // producto de Shopify o, si es local, el mismo grupoVariantes.
    const variantes =
      producto.shopifyProductId || producto.grupoVariantes
        ? await prisma.producto.findMany({
            where: {
              empresaId,
              id: { not: producto.id },
              ...(producto.shopifyProductId
                ? { shopifyProductId: producto.shopifyProductId }
                : { grupoVariantes: producto.grupoVariantes }),
            },
            orderBy: { varianteTitulo: "asc" },
          })
        : [];

    const { sucursalesDisponibles, ...resto } = producto;
    return {
      ...resto,
      colecciones: producto.colecciones.map((pc) => pc.coleccion),
      sucursalIds: sucursalesDisponibles.map((d) => d.sucursalId),
      variantes,
    };
  });

  // Stock por sucursal de un producto y todas sus variantes, para editarlo
  // desde la pantalla de producto.
  app.get("/productos/:id/inventario", async (request, reply) => {
    const { empresaId } = request.user;
    const { id } = request.params as { id: string };
    const producto = await prisma.producto.findFirst({ where: { id, empresaId } });
    if (!producto) return reply.code(404).send({ error: "Producto no encontrado" });

    const unidades = await prisma.producto.findMany({
      where: {
        empresaId,
        ...(producto.shopifyProductId
          ? { shopifyProductId: producto.shopifyProductId }
          : producto.grupoVariantes
            ? { grupoVariantes: producto.grupoVariantes }
            : { id }),
      },
      include: { inventario: true },
      orderBy: { varianteTitulo: "asc" },
    });
    // Tallas en orden numérico (6, 10, 14), no como texto (10, 14, 6).
    unidades.sort((a, b) => (a.varianteTitulo ?? "").localeCompare(b.varianteTitulo ?? "", "es", { numeric: true }));
    const sucursales = await prisma.sucursal.findMany({
      where: { empresaId, activo: true },
      select: { id: true, nombre: true },
      orderBy: { nombre: "asc" },
    });

    return {
      sucursales,
      unidades: unidades.map((u) => ({
        id: u.id,
        sku: u.sku,
        nombre: u.nombre,
        varianteTitulo: u.varianteTitulo,
        grupoOpciones: u.grupoOpciones,
        stock: sucursales.map((s) => ({
          sucursalId: s.id,
          cantidad: u.inventario.find((i) => i.sucursalId === s.id)?.cantidad ?? 0,
        })),
      })),
    };
  });

  app.post("/productos", async (request, reply) => {
    const { empresaId } = request.user;
    if (!request.user.permisos.includes("productos.administrar")) {
      return reply.code(403).send({ error: "No tienes permiso para administrar productos" });
    }
    const parsed = CrearProductoSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: mensajeDeValidacion(parsed.error) });
    }
    const { sucursalIds, ...datosProducto } = parsed.data;

    // Si no viene SKU, generar uno automáticamente (corto y único)
    let sku = datosProducto.sku;
    if (!sku) {
      sku = await prisma.$transaction(async (tx) => generarSKUUnico(tx, empresaId));
      datosProducto.sku = sku;
    } else {
      // Si viene SKU, validar que no exista
      const existente = await prisma.producto.findUnique({
        where: { empresaId_sku: { empresaId, sku: parsed.data.sku } },
      });
      if (existente) {
        return reply.code(409).send({ error: "Ya existe un producto con ese SKU" });
      }
    }

    const producto = await prisma.$transaction(async (tx) => {
      const producto = await tx.producto.create({ data: { empresaId, ...datosProducto } as Prisma.ProductoUncheckedCreateInput });
      const sucursales = await tx.sucursal.findMany({ where: { empresaId, activo: true } });
      if (sucursales.length > 0) {
        await tx.inventarioSucursal.createMany({
          data: sucursales.map((s) => ({ productoId: producto.id, sucursalId: s.id, cantidad: 0 })),
        });
      }
      if (sucursalIds && sucursalIds.length > 0) {
        await sincronizarDisponibilidad(tx, empresaId, [producto.id], sucursalIds);
      }
      return producto;
    });
    registrarAuditoria({
      empresaId,
      usuarioId: request.user.usuarioId,
      accion: "CREAR_PRODUCTO",
      entidad: "Producto",
      entidadId: producto.id,
      detalle: producto.nombre,
    });

    const conShopify = await empujarProductoAShopify(producto);
    let productoFinal = producto;
    if (conShopify.shopifyProductId !== producto.shopifyProductId) {
      productoFinal = await prisma.producto.update({
        where: { id: producto.id },
        data: {
          shopifyProductId: conShopify.shopifyProductId,
          shopifyVariantId: conShopify.shopifyVariantId,
          shopifyInventoryItemId: conShopify.shopifyInventoryItemId,
        },
      });
    }

    return reply.code(201).send(productoFinal);
  });

  // Duplica un producto (sin variantes ni stock del origen). El stock inicial se
  // registra por sucursal como ENTRADA auditada.
  app.post("/productos/:id/duplicar", async (request, reply) => {
    const { empresaId, usuarioId } = request.user;
    if (!request.user.permisos.includes("productos.administrar")) {
      return reply.code(403).send({ error: "No tienes permiso para administrar productos" });
    }
    const { id } = request.params as { id: string };
    const parsed = DuplicarProductoSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: mensajeDeValidacion(parsed.error) });
    const { inventarioInicial, codigoBarras, sku, nombre, precio, costo } = parsed.data;

    const origen = await prisma.producto.findFirst({
      where: { id, empresaId },
      include: { colecciones: true, sucursalesDisponibles: true },
    });
    if (!origen) return reply.code(404).send({ error: "Producto no encontrado" });

    if (await prisma.producto.findUnique({ where: { empresaId_sku: { empresaId, sku } } })) {
      return reply.code(409).send({ error: "Ya existe un producto con ese SKU" });
    }
    if (codigoBarras && (await prisma.producto.findFirst({ where: { empresaId, codigoBarras } }))) {
      return reply.code(409).send({ error: "Ya existe un producto con ese código de barras" });
    }

    const sucursales = await prisma.sucursal.findMany({
      where: { empresaId, activo: true },
      select: { id: true },
    });
    const idsSucursales = new Set(sucursales.map((s) => s.id));
    if (inventarioInicial.some((i) => !idsSucursales.has(i.sucursalId))) {
      return reply.code(400).send({ error: "Hay sucursales que no pertenecen a tu empresa" });
    }
    const cantidadPorSucursal = new Map(inventarioInicial.map((i) => [i.sucursalId, i.cantidad]));

    const producto = await prisma.$transaction(async (tx) => {
      const nuevo = await tx.producto.create({
        data: {
          empresaId,
          sku,
          nombre,
          categoria: origen.categoria,
          marca: origen.marca,
          descripcion: origen.descripcion,
          impuestoPorcentaje: origen.impuestoPorcentaje,
          precio: precio ?? origen.precio,
          costo: costo ?? origen.costo,
          codigoBarras: codigoBarras ?? null,
          activo: origen.activo,
          imagenUrl: origen.imagenUrl,
          proveedorId: origen.proveedorId,
          stockMinimo: origen.stockMinimo,
        },
      });

      if (origen.colecciones.length > 0) {
        await tx.productoColeccion.createMany({
          data: origen.colecciones.map((c) => ({ productoId: nuevo.id, coleccionId: c.coleccionId })),
        });
      }
      if (origen.sucursalesDisponibles.length > 0) {
        await tx.productoSucursal.createMany({
          data: origen.sucursalesDisponibles.map((s) => ({ productoId: nuevo.id, sucursalId: s.sucursalId })),
        });
      }

      await tx.inventarioSucursal.createMany({
        data: sucursales.map((s) => ({
          productoId: nuevo.id,
          sucursalId: s.id,
          cantidad: cantidadPorSucursal.get(s.id) ?? 0,
        })),
      });

      for (const { sucursalId, cantidad } of inventarioInicial) {
        if (cantidad > 0) {
          await tx.movimientoInventario.create({
            data: {
              productoId: nuevo.id,
              sucursalId,
              tipo: "ENTRADA",
              cantidad,
              motivo: `Stock inicial por duplicación de ${origen.sku}`,
              usuarioId,
            },
          });
        }
      }

      return nuevo;
    });

    registrarAuditoria({
      empresaId,
      usuarioId,
      accion: "DUPLICAR_PRODUCTO",
      entidad: "Producto",
      entidadId: producto.id,
      detalle: `${producto.nombre} (copia de ${origen.sku})`,
    });

    const conShopify = await empujarProductoAShopify(producto);
    const productoFinal =
      conShopify.shopifyProductId !== producto.shopifyProductId
        ? await prisma.producto.update({
            where: { id: producto.id },
            data: {
              shopifyProductId: conShopify.shopifyProductId,
              shopifyVariantId: conShopify.shopifyVariantId,
              shopifyInventoryItemId: conShopify.shopifyInventoryItemId,
            },
          })
        : producto;

    return reply.code(201).send(productoFinal);
  });

  // Creacion "inteligente": crea un producto y, si trae combinaciones de
  // variantes (ej. Color x Talla), crea una fila por combinacion agrupada por
  // grupoVariantes, con su propio SKU/codigo/precio/stock/imagen. Las imagenes
  // llegan como data URL y se guardan tal cual (el POS/frontend las renderiza);
  // si Shopify esta conectado, el empuje se hace best-effort despues.
  app.post("/productos/completo", async (request, reply) => {
    const { empresaId } = request.user;
    if (!request.user.permisos.includes("productos.administrar")) {
      return reply.code(403).send({ error: "No tienes permiso para administrar productos" });
    }
    const parsed = CrearProductoCompletoSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: mensajeDeValidacion(parsed.error) });

    const {
      variantes,
      imagenesDataUrl,
      nombresOpciones,
      publicarEnShopify = true,
      stockInicial,
      sucursalStockId,
      sucursalIds,
      ...base
    } = parsed.data;

    const tieneVariantes = !!variantes && variantes.length > 0;
    const imagenPrincipal = imagenesDataUrl?.[0];

    // Verificar SKUs unicos: entre las variantes y contra la base de datos.
    const skus = tieneVariantes ? variantes!.map((v) => v.sku) : [base.sku];
    const repetido = skus.find((s, i) => skus.indexOf(s) !== i);
    if (repetido) return reply.code(400).send({ error: `El SKU "${repetido}" esta repetido entre las variantes` });
    const yaExisten = await prisma.producto.findMany({
      where: { empresaId, sku: { in: skus } },
      select: { sku: true },
    });
    if (yaExisten.length > 0) {
      return reply.code(409).send({ error: `Ya existe un producto con el SKU "${yaExisten[0].sku}"` });
    }

    const grupo = tieneVariantes ? randomUUID() : null;

    const creados = await prisma.$transaction(async (tx) => {
      const sucursales = await tx.sucursal.findMany({ where: { empresaId, activo: true }, select: { id: true } });
      // Sucursal donde entra el stock inicial (por defecto, la primera activa).
      const sucStock = sucursalStockId ?? sucursales[0]?.id;

      const filas: { id: string; sku: string; stock: number }[] = [];

      async function crearFila(datos: {
        sku: string;
        codigoBarras?: string | null;
        precio: number;
        varianteTitulo?: string | null;
        imagenUrl?: string | null;
        stock: number;
      }) {
        const producto = await tx.producto.create({
          data: {
            empresaId,
            nombre: base.nombre,
            categoria: base.categoria,
            marca: base.marca,
            descripcion: base.descripcion,
            impuestoPorcentaje: base.impuestoPorcentaje,
            costo: base.costo,
            activo: base.activo,
            proveedorId: base.proveedorId,
            grupoVariantes: grupo,
            grupoOpciones: tieneVariantes && nombresOpciones && nombresOpciones.length > 0 ? nombresOpciones.join("|") : null,
            sku: datos.sku,
            codigoBarras: datos.codigoBarras,
            precio: datos.precio,
            varianteTitulo: datos.varianteTitulo,
            imagenUrl: datos.imagenUrl,
          },
        });
        if (sucursales.length > 0) {
          await tx.inventarioSucursal.createMany({
            data: sucursales.map((s) => ({
              productoId: producto.id,
              sucursalId: s.id,
              cantidad: s.id === sucStock ? datos.stock : 0,
            })),
          });
          if (datos.stock > 0 && sucStock) {
            await tx.movimientoInventario.create({
              data: {
                productoId: producto.id,
                sucursalId: sucStock,
                tipo: "ENTRADA",
                cantidad: datos.stock,
                motivo: "Stock inicial",
                usuarioId: request.user.usuarioId,
              },
            });
          }
        }
        filas.push({ id: producto.id, sku: producto.sku, stock: datos.stock });
      }

      if (tieneVariantes) {
        for (const v of variantes!) {
          await crearFila({
            sku: v.sku,
            codigoBarras: v.codigoBarras,
            precio: v.precio ?? base.precio,
            varianteTitulo: v.titulo,
            imagenUrl: v.imagenDataUrl ?? imagenPrincipal,
            stock: v.stockInicial ?? 0,
          });
        }
      } else {
        await crearFila({
          sku: base.sku,
          codigoBarras: base.codigoBarras,
          precio: base.precio,
          imagenUrl: imagenPrincipal,
          stock: stockInicial ?? 0,
        });
      }

      // Disponibilidad por sucursal (compartida por todas las filas del grupo).
      if (sucursalIds && sucursalIds.length > 0) {
        await sincronizarDisponibilidad(tx, empresaId, filas.map((f) => f.id), sucursalIds);
      }

      return filas;
    });

    registrarAuditoria({
      empresaId,
      usuarioId: request.user.usuarioId,
      accion: "CREAR_PRODUCTO",
      entidad: "Producto",
      entidadId: creados[0]?.id,
      detalle: tieneVariantes ? `${base.nombre} (${creados.length} variantes)` : base.nombre,
    });

    // Empuje a Shopify best-effort (no bloquea la creacion local si falla).
    // Se captura el error para informarlo al frontend y permitir reintentar.
    const config = await prisma.shopifyConfig.findUnique({ where: { empresaId } });
    let shopifySync: { intentado: boolean; ok: boolean; error?: string } = { intentado: false, ok: false };
    if (config) {
      shopifySync = { intentado: true, ok: false };
      try {
        const rows = await prisma.producto.findMany({ where: { id: { in: creados.map((f) => f.id) } } });
        const locationId = await asegurarUbicacionEcommerce(empresaId, config.sucursalEcommerceId);

        async function subirImagenFila(shopifyProductId: string, row: (typeof rows)[number]) {
          if (!row.imagenUrl?.startsWith("data:")) return;
          try {
            const base64 = row.imagenUrl.replace(/^data:image\/\w+;base64,/, "");
            const variantIds = row.shopifyVariantId && tieneVariantes ? [row.shopifyVariantId] : undefined;
            const imagenUrl = await subirImagenAShopify(empresaId, shopifyProductId, base64, variantIds);
            await prisma.producto.update({ where: { id: row.id }, data: { imagenUrl } });
          } catch (errImg) {
            request.log.error(errImg);
          }
        }

        // Empuja a Shopify el inventario de la sucursal ecommerce para esa fila.
        async function empujarInventarioFila(row: (typeof rows)[number]) {
          if (!row.shopifyInventoryItemId || !locationId) return;
          const inv = await prisma.inventarioSucursal.findUnique({
            where: { productoId_sucursalId: { productoId: row.id, sucursalId: config!.sucursalEcommerceId } },
          });
          await fijarInventarioEnShopify(empresaId, row.shopifyInventoryItemId, locationId, inv?.cantidad ?? 0);
        }

        if (tieneVariantes) {
          const res = await crearProductoConVariantesEnShopify(
            empresaId,
            { nombre: base.nombre, categoria: base.categoria },
            nombresOpciones ?? [],
            variantes!.map((v) => ({
              titulo: v.titulo,
              sku: v.sku,
              precio: v.precio ?? base.precio,
              codigoBarras: v.codigoBarras,
            })),
            publicarEnShopify
          );
          const porSku = new Map(res.variantes.map((v) => [v.sku, v]));
          for (const row of rows) {
            const v = porSku.get(row.sku);
            const actualizado = await prisma.producto.update({
              where: { id: row.id },
              data: {
                shopifyProductId: res.shopifyProductId,
                shopifyVariantId: v?.shopifyVariantId ?? null,
                shopifyInventoryItemId: v?.shopifyInventoryItemId ?? null,
              },
            });
            await subirImagenFila(res.shopifyProductId, actualizado);
            await empujarInventarioFila(actualizado);
          }
        } else {
          const row = rows[0];
          if (row) {
            const ids = await crearProductoEnShopify(row, publicarEnShopify);
            const actualizado = await prisma.producto.update({
              where: { id: row.id },
              data: {
                shopifyProductId: ids.shopifyProductId,
                shopifyVariantId: ids.shopifyVariantId,
                shopifyInventoryItemId: ids.shopifyInventoryItemId,
              },
            });
            await subirImagenFila(actualizado.shopifyProductId!, actualizado);
            await empujarInventarioFila(actualizado);
          }
        }
        shopifySync.ok = true;
      } catch (err) {
        request.log.error(err);
        shopifySync.error = err instanceof Error ? err.message : "Error sincronizando con Shopify";
      }
    }

    return reply
      .code(201)
      .send({ creados: creados.length, grupoVariantes: grupo, productoIds: creados.map((f) => f.id), shopifySync });
  });

  // Elimina un producto y todas sus variantes (del POS y de Shopify). Si el
  // producto tiene ventas asociadas no se puede borrar sin perder el historial,
  // asi que en ese caso se archiva (activo=false) pero igual se quita de Shopify.
  app.delete("/productos/:id", async (request, reply) => {
    const { empresaId } = request.user;
    if (!request.user.permisos.includes("productos.administrar")) {
      return reply.code(403).send({ error: "No tienes permiso para administrar productos" });
    }
    const { id } = request.params as { id: string };
    const producto = await prisma.producto.findFirst({ where: { id, empresaId } });
    if (!producto) return reply.code(404).send({ error: "Producto no encontrado" });

    // Todas las filas del mismo producto (sus variantes).
    const grupo = await prisma.producto.findMany({
      where: {
        empresaId,
        ...(producto.shopifyProductId
          ? { shopifyProductId: producto.shopifyProductId }
          : producto.grupoVariantes
            ? { grupoVariantes: producto.grupoVariantes }
            : { id }),
      },
      select: { id: true, shopifyProductId: true, nombre: true },
    });
    const ids = grupo.map((g) => g.id);
    const shopifyProductIds = [...new Set(grupo.map((g) => g.shopifyProductId).filter((s): s is string => !!s))];

    // 1) Eliminar de Shopify (si aplica). El error se informa pero no impide el
    //    borrado local.
    let shopifyError: string | undefined;
    for (const spid of shopifyProductIds) {
      try {
        await eliminarProductoEnShopify(empresaId, spid);
      } catch (err) {
        request.log.error(err);
        shopifyError = err instanceof Error ? err.message : "Error eliminando en Shopify";
      }
    }

    // 2) Borrado local. Si aparece en ventas, compras o cotizaciones se archiva en vez de
    //    borrar (borrarlo dañaría ese historial y la base de datos lo rechaza).
    const historial = await historialDeProductos(ids);
    let archivado = historial.length > 0;
    if (!archivado) {
      try {
        await prisma.$transaction([
          prisma.movimientoInventario.deleteMany({ where: { productoId: { in: ids } } }),
          prisma.producto.deleteMany({ where: { id: { in: ids }, empresaId } }),
        ]);
      } catch (err: any) {
        // Otra referencia que no conocemos: se archiva en vez de fallar.
        if (err?.code !== "P2003") throw err;
        request.log.warn(err, "[productos] No se pudo borrar; se archiva");
        archivado = true;
      }
    }
    if (archivado) {
      await prisma.producto.updateMany({ where: { id: { in: ids } }, data: { activo: false } });
    }

    registrarAuditoria({
      empresaId,
      usuarioId: request.user.usuarioId,
      accion: archivado ? "ARCHIVAR_PRODUCTO" : "ELIMINAR_PRODUCTO",
      entidad: "Producto",
      entidadId: id,
      detalle: `${producto.nombre}${ids.length > 1 ? ` (${ids.length} variantes)` : ""}`,
    });

    return {
      ok: true,
      archivado,
      variantesEliminadas: ids.length,
      shopifyError,
      mensaje: archivado
        ? `El producto tiene ${historial.length > 0 ? historial.join(", ") : "historial"} asociado(s): se archivó (queda inactivo y ya no aparece en el punto de venta) para no perder ese historial.`
        : "Producto eliminado.",
    };
  });

  // Reintenta la sincronizacion con Shopify de un producto (y sus variantes):
  // si aun no existe alla lo crea, y en todo caso empuja el inventario de la
  // sucursal ecommerce. Sirve cuando la sync fallo al crear el producto.
  app.post("/productos/:id/sincronizar-shopify", async (request, reply) => {
    const { empresaId } = request.user;
    if (!request.user.permisos.includes("productos.administrar")) {
      return reply.code(403).send({ error: "No tienes permiso para administrar productos" });
    }
    const { id } = request.params as { id: string };
    const producto = await prisma.producto.findFirst({ where: { id, empresaId } });
    if (!producto) return reply.code(404).send({ error: "Producto no encontrado" });

    const config = await prisma.shopifyConfig.findUnique({ where: { empresaId } });
    if (!config) return reply.code(400).send({ error: "Conecta Shopify primero (Configuracion → Shopify)" });

    // Filas del grupo (variantes).
    const rows = await prisma.producto.findMany({
      where: {
        empresaId,
        ...(producto.shopifyProductId
          ? { shopifyProductId: producto.shopifyProductId }
          : producto.grupoVariantes
            ? { grupoVariantes: producto.grupoVariantes }
            : { id }),
      },
      orderBy: { varianteTitulo: "asc" },
    });
    const tieneVariantes = rows.length > 1 || rows.some((r) => r.varianteTitulo);

    try {
      const locationId = await asegurarUbicacionEcommerce(empresaId, config.sucursalEcommerceId);

      async function empujarInventario(row: (typeof rows)[number]) {
        if (!row.shopifyInventoryItemId || !locationId) return;
        const inv = await prisma.inventarioSucursal.findUnique({
          where: { productoId_sucursalId: { productoId: row.id, sucursalId: config!.sucursalEcommerceId } },
        });
        await fijarInventarioEnShopify(empresaId, row.shopifyInventoryItemId, locationId, inv?.cantidad ?? 0);
      }

      async function subirImagen(shopifyProductId: string, row: (typeof rows)[number]) {
        if (!row.imagenUrl?.startsWith("data:")) return;
        const base64 = row.imagenUrl.replace(/^data:image\/\w+;base64,/, "");
        const variantIds = row.shopifyVariantId && tieneVariantes ? [row.shopifyVariantId] : undefined;
        const imagenUrl = await subirImagenAShopify(empresaId, shopifyProductId, base64, variantIds);
        await prisma.producto.update({ where: { id: row.id }, data: { imagenUrl } });
      }

      const yaVinculado = rows.some((r) => r.shopifyProductId);
      if (!yaVinculado) {
        if (tieneVariantes) {
          const nombresOpciones = rows[0].grupoOpciones ? rows[0].grupoOpciones.split("|") : [];
          const res = await crearProductoConVariantesEnShopify(
            empresaId,
            { nombre: rows[0].nombre, categoria: rows[0].categoria },
            nombresOpciones,
            rows.map((r) => ({
              titulo: r.varianteTitulo ?? r.sku,
              sku: r.sku,
              precio: Number(r.precio),
              codigoBarras: r.codigoBarras,
            }))
          );
          const porSku = new Map(res.variantes.map((v) => [v.sku, v]));
          for (const row of rows) {
            const v = porSku.get(row.sku);
            const act = await prisma.producto.update({
              where: { id: row.id },
              data: {
                shopifyProductId: res.shopifyProductId,
                shopifyVariantId: v?.shopifyVariantId ?? null,
                shopifyInventoryItemId: v?.shopifyInventoryItemId ?? null,
              },
            });
            await subirImagen(res.shopifyProductId, act).catch((e) => request.log.error(e));
            await empujarInventario(act);
          }
        } else {
          const ids = await crearProductoEnShopify(rows[0]);
          const act = await prisma.producto.update({
            where: { id: rows[0].id },
            data: {
              shopifyProductId: ids.shopifyProductId,
              shopifyVariantId: ids.shopifyVariantId,
              shopifyInventoryItemId: ids.shopifyInventoryItemId,
            },
          });
          await subirImagen(act.shopifyProductId!, act).catch((e) => request.log.error(e));
          await empujarInventario(act);
        }
      } else {
        // Ya existe en Shopify: solo re-empujar inventario.
        for (const row of rows) await empujarInventario(row);
      }

      return { ok: true, mensaje: "Sincronizado con Shopify correctamente." };
    } catch (err) {
      request.log.error(err);
      return reply.code(502).send({ error: err instanceof Error ? err.message : "No se pudo sincronizar con Shopify" });
    }
  });

  // Elimina UNA variante de un producto (una fila), del POS y de Shopify.
  app.delete("/productos/:id/variante", async (request, reply) => {
    const { empresaId } = request.user;
    if (!request.user.permisos.includes("productos.administrar")) {
      return reply.code(403).send({ error: "No tienes permiso para administrar productos" });
    }
    const { id } = request.params as { id: string };
    const variante = await prisma.producto.findFirst({ where: { id, empresaId } });
    if (!variante) return reply.code(404).send({ error: "Variante no encontrada" });

    // ¿Cuantas filas tiene el grupo? Si es la unica, es borrar el producto entero.
    const hermanos = await prisma.producto.count({
      where: {
        empresaId,
        ...(variante.shopifyProductId
          ? { shopifyProductId: variante.shopifyProductId }
          : variante.grupoVariantes
            ? { grupoVariantes: variante.grupoVariantes }
            : { id }),
      },
    });
    if (hermanos <= 1) {
      return reply.code(400).send({ error: "Es la unica variante: usa 'Eliminar producto' para borrar el producto completo." });
    }

    const historialVariante = await historialDeProductos([id]);
    if (historialVariante.length > 0) {
      return reply.code(409).send({
        error: `Esta variante tiene ${historialVariante.join(", ")} asociado(s) y no se puede eliminar sin perder ese historial. Puedes desactivarla.`,
      });
    }

    // Eliminar la variante en Shopify (si aplica).
    let shopifyError: string | undefined;
    if (variante.shopifyProductId && variante.shopifyVariantId) {
      try {
        await eliminarVarianteEnShopify(empresaId, variante.shopifyProductId, variante.shopifyVariantId);
      } catch (err) {
        request.log.error(err);
        shopifyError = err instanceof Error ? err.message : "Error eliminando la variante en Shopify";
      }
    }

    await prisma.$transaction([
      prisma.movimientoInventario.deleteMany({ where: { productoId: id } }),
      prisma.producto.delete({ where: { id } }),
    ]);

    registrarAuditoria({
      empresaId,
      usuarioId: request.user.usuarioId,
      accion: "ELIMINAR_VARIANTE",
      entidad: "Producto",
      entidadId: id,
      detalle: `${variante.nombre} - ${variante.varianteTitulo ?? variante.sku}`,
    });

    return { ok: true, shopifyError, mensaje: "Variante eliminada del POS y de Shopify." };
  });

  // Edita UNA variante: sus valores (talla/color), SKU, código de barras y precio. Si el SKU se
  // armó con los valores viejos se actualiza solo; el SKU y el código nunca quedan repetidos.
  app.patch("/productos/:id/variante", async (request, reply) => {
    const { empresaId } = request.user;
    if (!request.user.permisos.includes("productos.administrar")) {
      return reply.code(403).send({ error: "No tienes permiso para administrar productos" });
    }
    const { id } = request.params as { id: string };
    const parsed = EditarVarianteSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: mensajeDeValidacion(parsed.error) });
    const cuerpo = parsed.data;

    const variante = await prisma.producto.findFirst({ where: { id, empresaId } });
    if (!variante) return reply.code(404).send({ error: "Variante no encontrada" });

    const avisos: string[] = [];
    const valoresViejos = valoresDeTitulo(variante.varianteTitulo);
    const valoresNuevos = cuerpo.valores?.map((v) => v.trim());
    const tituloNuevo = valoresNuevos ? valoresNuevos.join(" / ") : variante.varianteTitulo;
    const cambiaTitulo = !!valoresNuevos && tituloNuevo !== variante.varianteTitulo;

    if (cambiaTitulo && (variante.shopifyProductId || variante.grupoVariantes)) {
      const hermanos = await prisma.producto.findMany({
        where: {
          empresaId,
          id: { not: id },
          ...(variante.shopifyProductId
            ? { shopifyProductId: variante.shopifyProductId }
            : { grupoVariantes: variante.grupoVariantes }),
        },
        select: { varianteTitulo: true },
      });
      if (hermanos.some((h) => (h.varianteTitulo ?? "").toLowerCase() === tituloNuevo!.toLowerCase())) {
        return reply.code(409).send({ error: `Ya existe otra variante "${tituloNuevo}" en este producto.` });
      }
    }

    // SKU: el que escribió el usuario; si no lo tocó, se ajusta solo cuando venía de los valores viejos.
    let sku = variante.sku;
    if (cuerpo.sku && cuerpo.sku !== variante.sku) {
      sku = cuerpo.sku;
    } else if (cambiaTitulo) {
      sku = skuConNuevosValores(variante.sku, valoresViejos, valoresNuevos!) ?? variante.sku;
    }
    if (sku !== variante.sku) {
      const libre = await skuDisponible(empresaId, sku, id);
      if (libre !== sku) avisos.push(`El SKU ${sku} ya lo usa otro producto; se guardó como ${libre}.`);
      sku = libre;
    } else if (await prisma.producto.findFirst({ where: { empresaId, sku, id: { not: id } }, select: { id: true } })) {
      sku = await skuDisponible(empresaId, sku, id);
    }

    // Código de barras: si el usuario escribe uno que ya existe se le avisa (va impreso en etiquetas);
    // si el que ya tenía está repetido con otro producto, se genera uno nuevo.
    let codigoBarras = variante.codigoBarras;
    if (cuerpo.codigoBarras !== undefined && (cuerpo.codigoBarras || null) !== variante.codigoBarras) {
      codigoBarras = cuerpo.codigoBarras || null;
      if (codigoBarras) {
        const otro = await codigoBarrasEnUso(empresaId, codigoBarras, id);
        if (otro) {
          return reply.code(409).send({
            error: `El código de barras ${codigoBarras} ya lo usa ${otro.nombre}${otro.varianteTitulo ? ` (${otro.varianteTitulo})` : ""}. Usa otro o deja el anterior.`,
            codigo: "CODIGO_BARRAS_DUPLICADO",
          });
        }
      }
    } else if (codigoBarras && (await codigoBarrasEnUso(empresaId, codigoBarras, id))) {
      const anterior = codigoBarras;
      codigoBarras = await codigoBarrasNuevo(empresaId, id);
      avisos.push(`El código de barras ${anterior} estaba repetido con otro producto; se cambió por ${codigoBarras}.`);
    }

    const precio = cuerpo.precio ?? Number(variante.precio);

    let shopifyError: string | null = null;
    if (variante.shopifyProductId && variante.shopifyVariantId) {
      try {
        await actualizarVarianteEnShopify(empresaId, variante.shopifyProductId, variante.shopifyVariantId, {
          valores: cambiaTitulo ? valoresNuevos : undefined,
          sku,
          codigoBarras,
          precio,
        });
      } catch (err) {
        request.log.error(err);
        // Si Shopify rechaza el cambio no se guarda nada, para no dejar los dos lados distintos.
        if (err instanceof ShopifyRechazoVariante) {
          return reply.code(409).send({ error: `Shopify no aceptó el cambio: ${err.message}` });
        }
        shopifyError = err instanceof Error ? err.message : "No se pudo actualizar en Shopify";
      }
    }

    let actualizada;
    try {
      actualizada = await prisma.producto.update({
        where: { id },
        data: { varianteTitulo: tituloNuevo, sku, codigoBarras, precio },
      });
    } catch (err: any) {
      if (err?.code === "P2002") return reply.code(409).send({ error: "Ese SKU acaba de ser usado por otro producto. Intenta de nuevo." });
      throw err;
    }

    registrarAuditoria({
      empresaId,
      usuarioId: request.user.usuarioId,
      accion: "EDITAR_VARIANTE",
      entidad: "Producto",
      entidadId: id,
      detalle: `${variante.nombre}: ${variante.varianteTitulo ?? "-"} → ${tituloNuevo ?? "-"} · SKU ${variante.sku} → ${sku}`,
    });

    if (shopifyError) avisos.push(`Se guardó en CENTRALA, pero no se pudo actualizar en Shopify: ${shopifyError}`);
    return { ...actualizada, avisos };
  });

  // Opciones del producto en Shopify (Color, Talla...), con sus valores
  // actuales, para que el formulario de "agregar variante" pida un valor por
  // cada opcion y no falle con "You need to add option values".
  app.get("/productos/:id/opciones-shopify", async (request, reply) => {
    const { empresaId } = request.user;
    const { id } = request.params as { id: string };
    const producto = await prisma.producto.findFirst({ where: { id, empresaId } });
    if (!producto) return reply.code(404).send({ error: "Producto no encontrado" });
    if (!producto.shopifyProductId) return { opciones: [] };
    try {
      const opciones = await obtenerOpcionesShopifyProducto(empresaId, producto.shopifyProductId);
      return { opciones };
    } catch (err) {
      request.log.error(err);
      return { opciones: [] };
    }
  });

  // ---------- Galeria de imagenes del producto ----------
  function grupoClaveDe(p: { shopifyProductId: string | null; grupoVariantes: string | null; id: string }): string {
    return p.shopifyProductId ?? p.grupoVariantes ?? p.id;
  }

  app.get("/productos/:id/imagenes", async (request, reply) => {
    const { empresaId } = request.user;
    const { id } = request.params as { id: string };
    const producto = await prisma.producto.findFirst({ where: { id, empresaId } });
    if (!producto) return reply.code(404).send({ error: "Producto no encontrado" });
    return prisma.productoImagen.findMany({
      where: { empresaId, grupoClave: grupoClaveDe(producto) },
      orderBy: [{ esPrincipal: "desc" }, { orden: "asc" }, { creadoEn: "asc" }],
    });
  });

  app.post("/productos/:id/imagenes", async (request, reply) => {
    const { empresaId } = request.user;
    if (!request.user.permisos.includes("productos.administrar")) {
      return reply.code(403).send({ error: "No tienes permiso para administrar productos" });
    }
    const { id } = request.params as { id: string };
    const { imagenesDataUrl } = request.body as { imagenesDataUrl?: string[] };
    if (!imagenesDataUrl || imagenesDataUrl.length === 0) return reply.code(400).send({ error: "No hay imagenes" });

    const producto = await prisma.producto.findFirst({ where: { id, empresaId } });
    if (!producto) return reply.code(404).send({ error: "Producto no encontrado" });
    const grupoClave = grupoClaveDe(producto);

    const config = await prisma.shopifyConfig.findUnique({ where: { empresaId } });
    const existentes = await prisma.productoImagen.count({ where: { empresaId, grupoClave } });

    let ordenBase = existentes;
    const creadas = [];
    for (const dataUrl of imagenesDataUrl) {
      let url = dataUrl;
      let shopifyImageId: string | null = null;
      // Subir a Shopify si el producto esta vinculado.
      if (config && producto.shopifyProductId && dataUrl.startsWith("data:")) {
        try {
          const base64 = dataUrl.replace(/^data:image\/\w+;base64,/, "");
          const r = await subirImagenGaleria(empresaId, producto.shopifyProductId, base64);
          url = r.url;
          shopifyImageId = r.shopifyImageId;
        } catch (err) {
          request.log.error(err);
        }
      }
      const esPrincipal = existentes === 0 && ordenBase === 0;
      const img = await prisma.productoImagen.create({
        data: { empresaId, grupoClave, url, shopifyImageId, orden: ordenBase, esPrincipal },
      });
      if (esPrincipal) {
        await prisma.producto.update({ where: { id: producto.id }, data: { imagenUrl: url } });
      }
      creadas.push(img);
      ordenBase++;
    }
    return reply.code(201).send(creadas);
  });

  app.patch("/productos/:id/imagenes/:imgId/principal", async (request, reply) => {
    const { empresaId } = request.user;
    if (!request.user.permisos.includes("productos.administrar")) {
      return reply.code(403).send({ error: "No tienes permiso para administrar productos" });
    }
    const { id, imgId } = request.params as { id: string; imgId: string };
    const producto = await prisma.producto.findFirst({ where: { id, empresaId } });
    if (!producto) return reply.code(404).send({ error: "Producto no encontrado" });
    const grupoClave = grupoClaveDe(producto);
    const img = await prisma.productoImagen.findFirst({ where: { id: imgId, empresaId, grupoClave } });
    if (!img) return reply.code(404).send({ error: "Imagen no encontrada" });

    await prisma.$transaction([
      prisma.productoImagen.updateMany({ where: { empresaId, grupoClave }, data: { esPrincipal: false } }),
      prisma.productoImagen.update({ where: { id: imgId }, data: { esPrincipal: true } }),
    ]);
    // La imagen principal se refleja en todas las filas del grupo.
    await prisma.producto.updateMany({
      where: {
        empresaId,
        ...(producto.shopifyProductId
          ? { shopifyProductId: producto.shopifyProductId }
          : producto.grupoVariantes
            ? { grupoVariantes: producto.grupoVariantes }
            : { id }),
      },
      data: { imagenUrl: img.url },
    });
    return { ok: true };
  });

  app.delete("/productos/:id/imagenes/:imgId", async (request, reply) => {
    const { empresaId } = request.user;
    if (!request.user.permisos.includes("productos.administrar")) {
      return reply.code(403).send({ error: "No tienes permiso para administrar productos" });
    }
    const { id, imgId } = request.params as { id: string; imgId: string };
    const producto = await prisma.producto.findFirst({ where: { id, empresaId } });
    if (!producto) return reply.code(404).send({ error: "Producto no encontrado" });
    const img = await prisma.productoImagen.findFirst({ where: { id: imgId, empresaId } });
    if (!img) return reply.code(404).send({ error: "Imagen no encontrada" });

    if (producto.shopifyProductId && img.shopifyImageId) {
      try {
        await eliminarImagenEnShopify(empresaId, producto.shopifyProductId, img.shopifyImageId);
      } catch (err) {
        request.log.error(err);
      }
    }
    await prisma.productoImagen.delete({ where: { id: imgId } });
    // Si era principal, promover la siguiente.
    if (img.esPrincipal) {
      const otra = await prisma.productoImagen.findFirst({
        where: { empresaId, grupoClave: img.grupoClave },
        orderBy: [{ orden: "asc" }, { creadoEn: "asc" }],
      });
      if (otra) {
        await prisma.productoImagen.update({ where: { id: otra.id }, data: { esPrincipal: true } });
        await prisma.producto.updateMany({
          where: {
            empresaId,
            ...(producto.shopifyProductId
              ? { shopifyProductId: producto.shopifyProductId }
              : producto.grupoVariantes
                ? { grupoVariantes: producto.grupoVariantes }
                : { id }),
          },
          data: { imagenUrl: otra.url },
        });
      }
    }
    return reply.code(204).send();
  });

  // Edicion masiva: aplica los mismos cambios (categoria/proveedor/activo) a
  // varios productos a la vez, desde la seleccion multiple en Inventario.
  app.patch("/productos/bulk", async (request, reply) => {
    const { empresaId } = request.user;
    if (!request.user.permisos.includes("productos.administrar")) {
      return reply.code(403).send({ error: "No tienes permiso para administrar productos" });
    }
    const parsed = EdicionMasivaProductosSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: mensajeDeValidacion(parsed.error) });
    const { productoIds, ...cambios } = parsed.data;
    if (Object.keys(cambios).length === 0) {
      return reply.code(400).send({ error: "No hay cambios para aplicar" });
    }

    const resultado = await prisma.producto.updateMany({
      where: { id: { in: productoIds }, empresaId },
      data: cambios,
    });

    registrarAuditoria({
      empresaId,
      usuarioId: request.user.usuarioId,
      accion: "EDICION_MASIVA_PRODUCTOS",
      entidad: "Producto",
      detalle: `${resultado.count} producto(s): ${Object.keys(cambios).join(", ")}`,
    });

    return { actualizados: resultado.count };
  });

  app.patch("/productos/:id", async (request, reply) => {
    const { empresaId } = request.user;
    if (!request.user.permisos.includes("productos.administrar")) {
      return reply.code(403).send({ error: "No tienes permiso para administrar productos" });
    }
    const { id } = request.params as { id: string };
    const parsed = CrearProductoSchema.partial().safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: mensajeDeValidacion(parsed.error) });
    }
    const producto = await prisma.producto.findFirst({ where: { id, empresaId } });
    if (!producto) return reply.code(404).send({ error: "Producto no encontrado" });

    const { sucursalIds, ...datosProducto } = parsed.data;

    // Validar SKU único
    if (datosProducto.sku && datosProducto.sku !== producto.sku) {
      const choca = await prisma.producto.findUnique({
        where: { empresaId_sku: { empresaId, sku: datosProducto.sku } },
      });
      if (choca) return reply.code(409).send({ error: "Ya existe otro producto con ese SKU" });
    }

    // ✅ NUEVO: Validar código de barras único
    if (datosProducto.codigoBarras && datosProducto.codigoBarras !== producto.codigoBarras) {
      const codigoExistente = await prisma.producto.findFirst({
        where: {
          empresaId,
          codigoBarras: datosProducto.codigoBarras,
          id: { not: id }, // Excluir el producto actual
        },
      });
      if (codigoExistente) {
        console.warn(`⚠️ Intento de código de barras duplicado: ${datosProducto.codigoBarras} (empresa: ${empresaId})`);
        return reply.code(409).send({
          error: "El código de barras ingresado ya está en uso por otro producto o variante.",
          codigo: "CODIGO_BARRAS_DUPLICADO",
        });
      }
    }

    let actualizado = await prisma.producto.update({ where: { id }, data: datosProducto });

    // El precio mayorista es del producto (igual para todas sus variantes), como el metacampo de
    // Shopify: se copia a las hermanas y se escribe en Shopify.
    let avisoMayorista: string | undefined;
    const mayoristaAntes = producto.precioMayorista === null ? null : Number(producto.precioMayorista);
    if (datosProducto.precioMayorista !== undefined && datosProducto.precioMayorista !== mayoristaAntes) {
      if (producto.shopifyProductId || producto.grupoVariantes) {
        await prisma.producto.updateMany({
          where: {
            empresaId,
            ...(producto.shopifyProductId
              ? { shopifyProductId: producto.shopifyProductId }
              : { grupoVariantes: producto.grupoVariantes }),
          },
          data: { precioMayorista: datosProducto.precioMayorista },
        });
      }
      if (producto.shopifyProductId) {
        try {
          await escribirPrecioMayoristaEnShopify(empresaId, producto.shopifyProductId, datosProducto.precioMayorista ?? null);
        } catch (err) {
          request.log.error(err);
          avisoMayorista = `El precio mayorista se guardó en CENTRALA, pero no se pudo escribir en Shopify: ${
            err instanceof Error ? err.message : "error desconocido"
          }`;
        }
      }
    }

    if (sucursalIds !== undefined) {
      // La disponibilidad se comparte entre todas las variantes del mismo
      // producto de Shopify (misma prenda, distintos talle/color).
      const idsHermanos = producto.shopifyProductId
        ? (
            await prisma.producto.findMany({
              where: { empresaId, shopifyProductId: producto.shopifyProductId },
              select: { id: true },
            })
          ).map((p) => p.id)
        : [id];
      await prisma.$transaction((tx) => sincronizarDisponibilidad(tx, empresaId, idsHermanos, sucursalIds));
      registrarAuditoria({
        empresaId,
        usuarioId: request.user.usuarioId,
        accion: "ACTUALIZAR_DISPONIBILIDAD_PRODUCTO",
        entidad: "Producto",
        entidadId: id,
        detalle: sucursalIds.length > 0 ? `restringido a ${sucursalIds.length} sucursal(es)` : "disponible en todas",
      });
    }

    // Precio, SKU o código cambiados en CENTRALA: se escriben en la variante de Shopify revisando
    // la respuesta. Antes se enviaban sin revisar y, si Shopify no los aceptaba, nadie se enteraba
    // y los precios quedaban distintos en cada lado.
    let avisoVariante: string | undefined;
    const cambioVariante =
      (datosProducto.precio !== undefined && datosProducto.precio !== Number(producto.precio)) ||
      (datosProducto.sku !== undefined && datosProducto.sku !== producto.sku) ||
      (datosProducto.codigoBarras !== undefined && (datosProducto.codigoBarras || null) !== producto.codigoBarras);
    if (cambioVariante && actualizado.shopifyProductId && actualizado.shopifyVariantId) {
      try {
        await actualizarVarianteEnShopify(empresaId, actualizado.shopifyProductId, actualizado.shopifyVariantId, {
          sku: actualizado.sku,
          codigoBarras: actualizado.codigoBarras,
          precio: Number(actualizado.precio),
        });
      } catch (err) {
        request.log.error(err);
        avisoVariante = `Se guardó en CENTRALA, pero Shopify no aceptó el cambio de precio/SKU/código: ${
          err instanceof Error ? err.message : "error desconocido"
        }. Revisa el producto en Shopify.`;
      }
    }

    const conShopify = await empujarProductoAShopify(actualizado);
    if (conShopify.shopifyProductId !== actualizado.shopifyProductId) {
      actualizado = await prisma.producto.update({
        where: { id },
        data: {
          shopifyProductId: conShopify.shopifyProductId,
          shopifyVariantId: conShopify.shopifyVariantId,
          shopifyInventoryItemId: conShopify.shopifyInventoryItemId,
        },
      });
    }

    // ✅ NUEVO: Sincronizar cambios de producto con Shopify (nombre, precio, código)
    if (actualizado.shopifyProductId && Object.keys(datosProducto).length > 0) {
      try {
        const { ShopifySyncService } = await import("../lib/shopify-sync-service.js");
        const syncService = new ShopifySyncService(empresaId);

        // Detectar qué campos cambiaron y fueron editados
        const cambios = Object.keys(datosProducto).reduce(
          (acc, key) => {
            if (datosProducto[key] !== (producto as any)[key]) {
              acc[key] = datosProducto[key];
            }
            return acc;
          },
          {} as Record<string, any>
        );

        if (Object.keys(cambios).length > 0) {
          console.log(`[Sync] Producto editado, encolando sincronización: ${cambios}`);
          await syncService.actualizarProductoEnShopify({
            shopifyProductId: actualizado.shopifyProductId,
            shopifyVariantId: actualizado.shopifyVariantId || undefined,
            nombre: actualizado.nombre,
            precio: Number(actualizado.precio),
            codigoBarras: actualizado.codigoBarras || undefined,
          });
        }
      } catch (error) {
        console.warn(`[Sync] No se pudo encolar sincronización de producto:`, error);
        // No fallar la solicitud si falla la sincronización
      }
    }

    const avisos = [avisoVariante, avisoMayorista].filter(Boolean).join(" ");
    return avisos ? { ...actualizado, _warning: avisos } : actualizado;
  });

  // Sube una imagen (JSON: { dataUrl: "data:image/png;base64,...." }) y la
  // asocia al producto en Shopify (si esta configurado); Shopify hostea la
  // imagen y devuelve la URL publica que guardamos localmente.
  app.post("/productos/:id/imagen", async (request, reply) => {
    const { empresaId } = request.user;
    const { id } = request.params as { id: string };
    const { dataUrl } = request.body as { dataUrl?: string };
    if (!dataUrl) return reply.code(400).send({ error: "Falta la imagen" });

    const producto = await prisma.producto.findFirst({ where: { id, empresaId } });
    if (!producto) return reply.code(404).send({ error: "Producto no encontrado" });

    const config = await prisma.shopifyConfig.findUnique({ where: { empresaId } });
    // Sin Shopify: guardamos la imagen localmente (data URL) para que el
    // catalogo la muestre igual. Con Shopify: la subimos y usamos su URL.
    if (!config) {
      const actualizado = await prisma.producto.update({ where: { id }, data: { imagenUrl: dataUrl } });
      return actualizado;
    }

    let shopifyProductId = producto.shopifyProductId;
    if (!shopifyProductId) {
      const conShopify = await empujarProductoAShopify(producto);
      shopifyProductId = conShopify.shopifyProductId;
      if (shopifyProductId) {
        await prisma.producto.update({
          where: { id },
          data: {
            shopifyProductId: conShopify.shopifyProductId,
            shopifyVariantId: conShopify.shopifyVariantId,
            shopifyInventoryItemId: conShopify.shopifyInventoryItemId,
          },
        });
      }
    }
    if (!shopifyProductId) {
      return reply.code(502).send({ error: "No se pudo vincular el producto con Shopify" });
    }

    const base64 = dataUrl.replace(/^data:image\/\w+;base64,/, "");
    try {
      const imagenUrl = await subirImagenAShopify(empresaId, shopifyProductId, base64);
      const actualizado = await prisma.producto.update({ where: { id }, data: { imagenUrl } });
      return actualizado;
    } catch (err) {
      request.log.error(err);
      return reply.code(502).send({ error: err instanceof Error ? err.message : "No se pudo subir la imagen" });
    }
  });

  // Agrega una nueva variante (ej. otro color) al mismo producto de Shopify.
  // Requiere que el producto ya este vinculado a Shopify (tenga shopifyProductId).
  app.post("/productos/:id/variantes", async (request, reply) => {
    const { empresaId } = request.user;
    const { id } = request.params as { id: string };
    const parsed = CrearVarianteSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: mensajeDeValidacion(parsed.error) });

    const producto = await prisma.producto.findFirst({ where: { id, empresaId } });
    if (!producto) return reply.code(404).send({ error: "Producto no encontrado" });

    // SKU: si no lo escriben se arma solo; si ya lo usa otro producto se le agrega -2, -3...
    const avisos: string[] = [];
    const skuPedido =
      parsed.data.sku ||
      skuParaVariante(producto.sku, valoresDeTitulo(producto.varianteTitulo), valoresDeTitulo(parsed.data.opcionValor));
    const skuFinal = await skuDisponible(empresaId, skuPedido, "");
    if (parsed.data.sku && skuFinal !== parsed.data.sku) {
      avisos.push(`El SKU ${parsed.data.sku} ya lo usa otro producto; se guardó como ${skuFinal}.`);
    }
    const codigoBarras = parsed.data.codigoBarras?.trim() || undefined;
    if (codigoBarras) {
      const otro = await codigoBarrasEnUso(empresaId, codigoBarras, "");
      if (otro) {
        return reply.code(409).send({
          error: `El código de barras ${codigoBarras} ya lo usa ${otro.nombre}${otro.varianteTitulo ? ` (${otro.varianteTitulo})` : ""}. Usa otro.`,
          codigo: "CODIGO_BARRAS_DUPLICADO",
        });
      }
    }
    const datosVariante = {
      opcionValor: parsed.data.opcionValor as string,
      sku: skuFinal,
      precio: parsed.data.precio as number,
      codigoBarras,
    };

    // Intentar crear en Shopify solo si el producto está vinculado
    let ids: { shopifyVariantId: string; shopifyInventoryItemId: string } | null = null;
    let shopifyError: string | null = null;

    if (producto.shopifyProductId) {
      try {
        ids = await crearVarianteEnShopify(empresaId, producto.shopifyProductId, datosVariante);
      } catch (err) {
        request.log.error(err);
        const mensaje = err instanceof Error ? err.message : "";
        if (mensaje.includes("already exists")) {
          return reply.code(409).send({
            error: `Esa combinacion (${parsed.data.opcionValor}) ya existe en este producto. Elige una talla/color diferente.`,
          });
        }
        if (mensaje.includes("linked to a metafield")) {
          return reply.code(502).send({
            error:
              "Este producto usa opciones vinculadas a un metafield en Shopify (por ejemplo, un color estandarizado con muestra de color). " +
              "Shopify no permite crear valores nuevos para ese tipo de opcion desde la API; el valor debe existir ya en la lista de opciones " +
              "definida en Shopify, o tienes que agregarlo primero desde el admin de Shopify.",
          });
        }
        // Si falla, guardar localmente pero avisar del error
        shopifyError = mensaje || "No se pudo sincronizar con Shopify";
        request.log.warn(`[variante] Creando localmente pero Shopify falló: ${shopifyError}`);
      }
    }

    const nuevaVariante = await prisma.$transaction(async (tx) => {
      const nueva = await tx.producto.create({
        data: {
          empresaId,
          sku: skuFinal,
          nombre: producto.nombre,
          categoria: producto.categoria,
          precio: parsed.data.precio,
          costo: producto.costo,
          codigoBarras: codigoBarras ?? null,
          varianteTitulo: parsed.data.opcionValor,
          grupoOpciones: producto.grupoOpciones,
          grupoVariantes: producto.grupoVariantes,
          shopifyProductId: producto.shopifyProductId,
          shopifyVariantId: ids?.shopifyVariantId ?? null,
          shopifyInventoryItemId: ids?.shopifyInventoryItemId ?? null,
          imagenUrl: producto.imagenUrl,
        },
      });
      const sucursales = await tx.sucursal.findMany({ where: { empresaId, activo: true } });
      if (sucursales.length > 0) {
        await tx.inventarioSucursal.createMany({
          data: sucursales.map((s) => ({ productoId: nueva.id, sucursalId: s.id, cantidad: 0 })),
        });
      }
      // La nueva variante hereda la disponibilidad por sucursal del producto padre.
      const disponibilidadPadre = await tx.productoSucursal.findMany({ where: { productoId: producto.id } });
      if (disponibilidadPadre.length > 0) {
        await tx.productoSucursal.createMany({
          data: disponibilidadPadre.map((d) => ({ productoId: nueva.id, sucursalId: d.sucursalId })),
        });
      }
      return nueva;
    });

    // Si hay error de Shopify pero la variante se creó localmente, informar al cliente
    if (shopifyError) {
      return reply.code(201).send({
        ...nuevaVariante,
        avisos,
        _warning: `Variante creada localmente, pero no se pudo sincronizar con Shopify: ${shopifyError}. Se sincronizará cuando conectes este producto.`,
      });
    }

    return reply.code(201).send({ ...nuevaVariante, avisos });
  });

  // Importar productos desde CSV
  app.post("/productos/importar", async (request, reply) => {
    const { empresaId } = request.user;
    const { productos } = request.body as {
      productos: Array<{
        sku: string;
        nombre: string;
        categoria?: string;
        precio?: number;
        costo?: number;
        codigoBarras?: string;
      }>;
    };

    if (!Array.isArray(productos) || productos.length === 0) {
      return reply.code(400).send({ error: "Se requiere un array de productos" });
    }

    const resultados = {
      creados: 0,
      actualizados: 0,
      errores: [] as string[],
    };

    try {
      for (const prod of productos) {
        if (!prod.sku || !prod.nombre) {
          resultados.errores.push(`Falta SKU o nombre en producto`);
          continue;
        }

        try {
          const existente = await prisma.producto.findUnique({
            where: { empresaId_sku: { empresaId, sku: prod.sku } },
          });

          if (existente) {
            // Actualizar producto existente
            await prisma.producto.update({
              where: { id: existente.id },
              data: {
                nombre: prod.nombre,
                categoria: prod.categoria || undefined,
                precio: prod.precio ?? undefined,
                costo: prod.costo ?? undefined,
                codigoBarras: prod.codigoBarras || undefined,
              },
            });
            resultados.actualizados++;
          } else {
            // Crear nuevo producto
            await prisma.producto.create({
              data: {
                id: randomUUID(),
                empresaId,
                sku: prod.sku,
                nombre: prod.nombre,
                categoria: prod.categoria || null,
                precio: prod.precio ?? 0,
                costo: prod.costo ?? 0,
                codigoBarras: prod.codigoBarras || null,
                activo: true,
              },
            });
            resultados.creados++;
          }
        } catch (err) {
          resultados.errores.push(`Error procesando SKU ${prod.sku}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      return reply.code(200).send(resultados);
    } catch (err) {
      request.log.error(err, "Error importando productos");
      return reply.code(500).send({
        error: "Error procesando importación",
        detalles: process.env.NODE_ENV === "development" ? String(err) : undefined,
      });
    }
  });

  // Regenerar SKUs cortos para productos que tengan SKU largos (EAN-13)
  app.post("/productos/regenerar-skus", async (request, reply) => {
    const { empresaId } = request.user;
    if (!request.user.permisos.includes("productos.administrar")) {
      return reply.code(403).send({ error: "No tienes permiso" });
    }

    try {
      // Encontrar todos los productos (luego filtrar por SKU de 13 dígitos)
      const todos = await prisma.producto.findMany({
        where: { empresaId },
        select: { id: true, sku: true, nombre: true },
      });

      // Filtrar solo los que tienen SKU de 13 dígitos (EAN-13 antiguo)
      const productosAntiguos = todos.filter((p) => /^\d{13}$/.test(p.sku));

      if (productosAntiguos.length === 0) {
        return reply.code(200).send({
          mensaje: "No hay productos con SKU antiguos para regenerar",
          regenerados: 0,
        });
      }

      const regenerados = await prisma.$transaction(async (tx) => {
        let contador = 0;
        for (const producto of productosAntiguos) {
          const nuevoSKU = await generarSKUUnico(tx, empresaId);
          await tx.producto.update({
            where: { id: producto.id },
            data: { sku: nuevoSKU },
          });
          contador++;
        }
        return contador;
      });

      registrarAuditoria({
        empresaId,
        usuarioId: request.user.usuarioId,
        accion: "REGENERAR_SKUS",
        entidad: "Producto",
        entidadId: "",
        detalle: `Regenerados ${regenerados} SKUs de productos`,
      });

      return reply.code(200).send({
        mensaje: `✅ SKUs regenerados correctamente`,
        regenerados,
      });
    } catch (err) {
      request.log.error(err, "Error regenerando SKUs");
      return reply.code(500).send({
        error: "Error regenerando SKUs",
        detalles: process.env.NODE_ENV === "development" ? String(err) : undefined,
      });
    }
  });
}
