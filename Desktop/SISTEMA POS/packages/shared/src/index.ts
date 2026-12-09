import { z } from "zod";

// ---------- Enums (mirror Prisma enums) ----------

export const RolUsuario = z.enum(["ADMIN", "GERENTE", "SUPERVISOR", "CAJERO", "BODEGA"]);
export type RolUsuario = z.infer<typeof RolUsuario>;

// ---------- Permisos ----------

export const PERMISOS = [
  "ventas.ver",
  "ventas.crear",
  "ventas.editar",
  "ventas.eliminar",
  "ventas.sin_stock",
  "productos.administrar",
  "inventario.administrar",
  "reportes.ver",
  "clientes.administrar",
  "creditos.administrar",
  "gastos.administrar",
  "configuracion.administrar",
  "sucursales.administrar",
  "usuarios.administrar",
  "devoluciones.realizar",
  "descuentos.aplicar",
  "facturas.anular",
  "caja.administrar",
  "contabilidad.ver",
  "contabilidad.administrar",
  "cotizaciones.crear",
  "cotizaciones.editar",
  "cotizaciones.eliminar",
  "mensajes.atender",
  "nomina.administrar",
] as const;
export type Permiso = (typeof PERMISOS)[number];

export const ETIQUETAS_PERMISOS: Record<Permiso, string> = {
  "ventas.ver": "Ver ventas",
  "ventas.crear": "Crear ventas",
  "ventas.editar": "Editar ventas",
  "ventas.eliminar": "Eliminar ventas",
  "productos.administrar": "Administrar productos",
  "inventario.administrar": "Administrar inventario",
  "reportes.ver": "Ver reportes",
  "clientes.administrar": "Administrar clientes",
  "creditos.administrar": "Administrar creditos",
  "gastos.administrar": "Gestionar gastos",
  "configuracion.administrar": "Configuracion del sistema",
  "sucursales.administrar": "Administrar sucursales",
  "usuarios.administrar": "Administrar usuarios",
  "devoluciones.realizar": "Realizar devoluciones",
  "descuentos.aplicar": "Aplicar descuentos",
  "mensajes.atender": "Ver y responder mensajes (Messenger, Instagram, WhatsApp)",
  "nomina.administrar": "Administrar nómina (empleados y liquidaciones)",
  "facturas.anular": "Anular facturas",
  "ventas.sin_stock": "Vender sin existencias",
  "caja.administrar": "Abrir y cerrar caja",
  "contabilidad.ver": "Ver contabilidad",
  "contabilidad.administrar": "Administrar contabilidad",
  "cotizaciones.crear": "Crear cotizaciones",
  "cotizaciones.editar": "Editar cotizaciones",
  "cotizaciones.eliminar": "Eliminar cotizaciones",
};

// Roles predefinidos con sus permisos por defecto. "GERENTE" se mantiene solo
// por compatibilidad con cuentas creadas antes de este cambio (equivale a
// SUPERVISOR); ya no se ofrece al crear usuarios nuevos.
export const PERMISOS_POR_ROL: Record<RolUsuario, Permiso[]> = {
  ADMIN: [...PERMISOS],
  GERENTE: [
    "ventas.ver",
    "ventas.crear",
    "ventas.editar",
    "productos.administrar",
    "inventario.administrar",
    "reportes.ver",
    "clientes.administrar",
    "creditos.administrar",
    "gastos.administrar",
    "devoluciones.realizar",
    "descuentos.aplicar",
    "caja.administrar",
    "ventas.sin_stock",
    "contabilidad.ver",
    "contabilidad.administrar",
    "cotizaciones.crear",
    "cotizaciones.editar",
    "cotizaciones.eliminar",
    "mensajes.atender",
  ],
  SUPERVISOR: [
    "ventas.ver",
    "ventas.crear",
    "ventas.editar",
    "productos.administrar",
    "inventario.administrar",
    "reportes.ver",
    "clientes.administrar",
    "creditos.administrar",
    "gastos.administrar",
    "devoluciones.realizar",
    "descuentos.aplicar",
    "caja.administrar",
    "ventas.sin_stock",
    "contabilidad.ver",
    "contabilidad.administrar",
    "cotizaciones.crear",
    "cotizaciones.editar",
    "cotizaciones.eliminar",
    "mensajes.atender",
  ],
  CAJERO: [
    "ventas.ver",
    "ventas.crear",
    "clientes.administrar",
    "creditos.administrar",
    "descuentos.aplicar",
    "caja.administrar",
    "mensajes.atender",
  ],
  BODEGA: ["inventario.administrar", "productos.administrar", "reportes.ver"],
};

export const TipoSucursal = z.enum(["FISICA", "ECOMMERCE"]);
export type TipoSucursal = z.infer<typeof TipoSucursal>;

export const TipoMovimiento = z.enum(["ENTRADA", "SALIDA", "TRASLADO", "AJUSTE", "VENTA"]);
export type TipoMovimiento = z.infer<typeof TipoMovimiento>;

export const MetodoPago = z.enum(["EFECTIVO", "TARJETA", "TRANSFERENCIA", "CREDITO", "OTRO"]);
export type MetodoPago = z.infer<typeof MetodoPago>;

export const CanalVenta = z.enum(["POS", "SHOPIFY", "WHATSAPP", "OTRO"]);
export type CanalVenta = z.infer<typeof CanalVenta>;

export const ETIQUETAS_CANAL: Record<CanalVenta, string> = {
  POS: "Punto de venta",
  SHOPIFY: "Shopify",
  WHATSAPP: "WhatsApp",
  OTRO: "Otro",
};

// ---------- Auth ----------

export const RegistroEmpresaSchema = z.object({
  empresaNombre: z.string().min(2),
  adminNombre: z.string().min(2),
  adminEmail: z.string().email(),
  adminPassword: z.string().min(8),
});
export type RegistroEmpresaInput = z.infer<typeof RegistroEmpresaSchema>;

export const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});
export type LoginInput = z.infer<typeof LoginSchema>;

// ---------- Sucursales ----------

export const CrearSucursalSchema = z.object({
  nombre: z.string().min(1),
  tipo: TipoSucursal.default("FISICA"),
  direccion: z.string().optional(),
});
export type CrearSucursalInput = z.infer<typeof CrearSucursalSchema>;

// ---------- Productos ----------

export const CrearProductoSchema = z.object({
  sku: z.string().min(1),
  nombre: z.string().min(1),
  // null = sin categoría / sin código (antes null era rechazado y no dejaba guardar el producto).
  categoria: z.string().nullable().optional(),
  marca: z.string().nullable().optional(),
  descripcion: z.string().nullable().optional(),
  impuestoPorcentaje: z.number().min(0).max(100).optional(),
  precio: z.number().nonnegative(),
  costo: z.number().nonnegative().default(0),
  // Precio al por mayor (null = no se vende al por mayor).
  precioMayorista: z.number().nonnegative().nullable().optional(),
  codigoBarras: z.string().nullable().optional(),
  activo: z.boolean().optional(),
  proveedorId: z.string().nullable().optional(),
  // Stock minimo para el recordatorio de reposicion (0 = sin aviso).
  stockMinimo: z.number().int().nonnegative().optional(),
  // undefined u [] = disponible en todas las sucursales.
  sucursalIds: z.array(z.string()).optional(),
});
export type CrearProductoInput = z.infer<typeof CrearProductoSchema>;

export const DuplicarProductoSchema = z.object({
  nombre: z.string().min(1),
  sku: z.string().min(1),
  codigoBarras: z.string().min(1).nullable().optional(),
  precio: z.number().nonnegative().optional(),
  costo: z.number().nonnegative().optional(),
  inventarioInicial: z
    .array(z.object({ sucursalId: z.string().min(1), cantidad: z.number().int().min(0) }))
    .default([]),
});
export type DuplicarProductoInput = z.infer<typeof DuplicarProductoSchema>;

// Creacion "inteligente": un producto base + combinaciones de variantes
// generadas desde grupos (ej. Color x Talla). Si no hay variantes, se crea un
// solo producto. La imagen va como dataUrl (base64) y Shopify/local la hostea.
export const VarianteCombinadaSchema = z.object({
  titulo: z.string().min(1), // ej. "Negro / 38"
  sku: z.string().min(1),
  codigoBarras: z.string().optional(),
  precio: z.number().nonnegative().optional(), // si difiere del base
  stockInicial: z.number().int().nonnegative().optional(),
  imagenDataUrl: z.string().optional(),
});

export const CrearProductoCompletoSchema = z.object({
  sku: z.string().min(1),
  nombre: z.string().min(1),
  categoria: z.string().optional(),
  marca: z.string().optional(),
  descripcion: z.string().optional(),
  impuestoPorcentaje: z.number().min(0).max(100).optional(),
  precio: z.number().nonnegative(),
  costo: z.number().nonnegative().default(0),
  codigoBarras: z.string().optional(),
  activo: z.boolean().optional(),
  proveedorId: z.string().nullable().optional(),
  sucursalIds: z.array(z.string()).optional(),
  stockInicial: z.number().int().nonnegative().optional(), // para el sucursal activo, sin variantes
  sucursalStockId: z.string().optional(),
  imagenesDataUrl: z.array(z.string()).optional(), // la primera = principal
  // Nombres de las opciones en el orden en que aparecen en el titulo de cada
  // variante (ej. ["Color", "Talla"] para un titulo "Negro / 38"). Se usan para
  // nombrar las opciones del producto en Shopify.
  nombresOpciones: z.array(z.string()).optional(),
  // Si es false, el producto se crea en Shopify como borrador (no visible en la
  // tienda). Por defecto se publica.
  publicarEnShopify: z.boolean().optional(),
  variantes: z.array(VarianteCombinadaSchema).optional(),
});
export type CrearProductoCompletoInput = z.infer<typeof CrearProductoCompletoSchema>;

// Edicion masiva: solo los campos incluidos se actualizan, en todos los
// productos de la lista.
export const EdicionMasivaProductosSchema = z.object({
  productoIds: z.array(z.string()).min(1),
  categoria: z.string().optional(),
  proveedorId: z.string().nullable().optional(),
  activo: z.boolean().optional(),
});
export type EdicionMasivaProductosInput = z.infer<typeof EdicionMasivaProductosSchema>;

// Ajuste directo de stock (fija la cantidad absoluta, en vez de un delta por
// movimiento) desde la edicion rapida de Inventario.
export const AjustarStockDirectoSchema = z.object({
  productoId: z.string(),
  sucursalId: z.string(),
  cantidad: z.number().int().nonnegative(),
  motivo: z.string().optional(),
});
export type AjustarStockDirectoInput = z.infer<typeof AjustarStockDirectoSchema>;

// ---------- Inventario ----------

export const RegistrarMovimientoSchema = z.object({
  productoId: z.string(),
  sucursalId: z.string(),
  tipo: TipoMovimiento,
  cantidad: z.number().int().positive(),
  motivo: z.string().optional(),
  sucursalDestinoId: z.string().optional(),
});
export type RegistrarMovimientoInput = z.infer<typeof RegistrarMovimientoSchema>;

// ---------- Ventas ----------

// Un item de venta es un producto del inventario (productoId) o una "venta
// libre": un concepto suelto con su descripcion, que no descuenta stock.
export const VentaItemSchema = z
  .object({
    productoId: z.string().optional().or(z.null()),
    descripcionLibre: z.string().optional().or(z.null()),
    cantidad: z.number().int().positive(),
    precioUnitario: z.number().nonnegative(),
  })
  .refine((i) => !!(i.productoId && i.productoId.trim()) || !!(i.descripcionLibre && i.descripcionLibre.trim()), {
    message: "Cada item debe tener un producto o una descripción",
  });
export type VentaItemInput = z.infer<typeof VentaItemSchema>;

export const ContactoClienteSchema = z.object({
  nombre: z.string().optional(),
  email: z.string().email().optional().or(z.literal("")),
  telefono: z.string().optional(),
  cedula: z.string().optional(),
});
export type ContactoClienteInput = z.infer<typeof ContactoClienteSchema>;

export const DescuentoVentaSchema = z.object({
  tipo: z.enum(["PORCENTAJE", "VALOR"]),
  valor: z.number().positive(),
});
export type DescuentoVentaInput = z.infer<typeof DescuentoVentaSchema>;

export const CrearVentaSchema = z.object({
  clienteUuid: z.string().uuid(), // generated client-side, used for offline dedupe
  sucursalId: z.string(),
  clienteId: z.string().optional(),
  contactoCliente: ContactoClienteSchema.optional(),
  metodoPago: MetodoPago,
  // Cuenta bancaria que recibio el pago (para tarjeta/transferencia/QR).
  cuentaBancariaId: z.string().optional(),
  items: z.array(VentaItemSchema).min(1),
  // Solo aplica (y se guarda) cuando metodoPago = EFECTIVO.
  dineroRecibido: z.number().nonnegative().optional(),
  // Requiere permiso descuentos.aplicar; el backend calcula el monto final.
  descuento: DescuentoVentaSchema.optional(),
  // Requiere cliente seleccionado y programa de fidelizacion configurado.
  puntosARedimir: z.number().int().positive().optional(),
  // Nota libre de la venta (se guarda y sale en el historial).
  observaciones: z.string().optional(),
  // Solo para ventas a credito: numero de cuotas y plazo en meses.
  numeroCuotas: z.number().int().positive().optional(),
  plazoMeses: z.number().int().positive().optional(),
});
export type CrearVentaInput = z.infer<typeof CrearVentaSchema>;

export const DevolucionParcialSchema = z.object({
  items: z.array(z.object({ productoId: z.string(), cantidad: z.number().int().positive() })).min(1),
  motivo: z.string().optional(),
});
export type DevolucionParcialInput = z.infer<typeof DevolucionParcialSchema>;

// ---------- Clientes / cobranza ----------

export const CrearClienteSchema = z.object({
  nombre: z.string().min(1),
  telefono: z.string().optional(),
  email: z.string().email().optional().or(z.literal("")),
  direccion: z.string().optional(),
  cedula: z.string().optional(),
  ciudad: z.string().optional(),
  // Factura electrónica: tipo de documento TFactura (3 cédula, 6 NIT...), 1 jurídica / 2 natural,
  // y responsabilidad fiscal (13, 23, 15, 47, 99 o ZZ).
  tipoDocumento: z.number().int().min(1).max(11).nullable().optional(),
  tipoPersona: z.number().int().min(1).max(2).nullable().optional(),
  categoriaImpositiva: z.enum(["13", "23", "15", "47", "99", "ZZ"]).nullable().optional(),
});
export type CrearClienteInput = z.infer<typeof CrearClienteSchema>;

export const RegistrarAbonoSchema = z.object({
  clienteId: z.string(),
  monto: z.number().positive(),
  metodoPago: MetodoPago.default("EFECTIVO"),
});
export type RegistrarAbonoInput = z.infer<typeof RegistrarAbonoSchema>;

// ---------- Creditos ----------

export const EstadoCredito = z.enum(["VIGENTE", "PROXIMO_A_VENCER", "VENCIDO", "PAGADO", "ABANDONADO"]);
export type EstadoCredito = z.infer<typeof EstadoCredito>;

export const ActualizarConfigCreditoSchema = z.object({
  diasVencimientoCredito: z.number().int().positive(),
});
export type ActualizarConfigCreditoInput = z.infer<typeof ActualizarConfigCreditoSchema>;

// ---------- Caja ----------

// Saldo de una cuenta bancaria capturado al abrir/cerrar el turno.
export const SaldoCuentaTurnoSchema = z.object({
  cuentaId: z.string(),
  saldo: z.number(),
});

export const AbrirCajaSchema = z.object({
  sucursalId: z.string(),
  montoInicial: z.number().nonnegative(),
  saldosIniciales: z.array(SaldoCuentaTurnoSchema).optional(),
});
export type AbrirCajaInput = z.infer<typeof AbrirCajaSchema>;

export const CerrarCajaSchema = z.object({
  sucursalId: z.string(),
  montoContado: z.number().nonnegative(),
  // Saldo final (contado) de cada cuenta bancaria al cerrar el turno.
  saldosFinales: z.array(SaldoCuentaTurnoSchema).optional(),
});
export type CerrarCajaInput = z.infer<typeof CerrarCajaSchema>;

// ---------- Cuentas bancarias ----------
export const CrearCuentaBancariaSchema = z.object({
  nombre: z.string().min(1),
  banco: z.string().optional(),
  numeroCuenta: z.string().optional(),
  tipoCuenta: z.string().optional(),
  saldoInicial: z.number().default(0),
  activa: z.boolean().optional(),
});
export type CrearCuentaBancariaInput = z.infer<typeof CrearCuentaBancariaSchema>;

// ---------- Calendario / Agenda ----------
export const PrioridadEvento = z.enum(["BAJA", "MEDIA", "ALTA"]);
export type PrioridadEvento = z.infer<typeof PrioridadEvento>;
export const EstadoEvento = z.enum(["PENDIENTE", "EN_PROCESO", "COMPLETADO"]);
export type EstadoEvento = z.infer<typeof EstadoEvento>;
export const TipoEvento = z.enum(["TAREA", "RECORDATORIO", "EVENTO", "REUNION", "SEGUIMIENTO"]);
export type TipoEvento = z.infer<typeof TipoEvento>;

export const CrearEventoSchema = z.object({
  titulo: z.string().min(1),
  descripcion: z.string().optional(),
  fecha: z.string(), // ISO date
  hora: z.string().optional(),
  prioridad: PrioridadEvento.optional(),
  estado: EstadoEvento.optional(),
  tipo: TipoEvento.optional(),
  responsableId: z.string().nullable().optional(),
});
export type CrearEventoInput = z.infer<typeof CrearEventoSchema>;

// ---------- Fidelizacion ----------

export const FidelizacionConfigSchema = z.object({
  // null = programa desactivado
  pesosPorPunto: z.number().positive().nullable(),
  valorPunto: z.number().positive().nullable(),
});
export type FidelizacionConfigInput = z.infer<typeof FidelizacionConfigSchema>;

// ---------- Proveedores / compras ----------

export const CrearProveedorSchema = z.object({
  nombre: z.string().min(1),
  telefono: z.string().optional(),
  email: z.string().email().optional().or(z.literal("")),
  direccion: z.string().optional(),
});
export type CrearProveedorInput = z.infer<typeof CrearProveedorSchema>;

export const CompraItemSchema = z.object({
  productoId: z.string(),
  cantidad: z.number().int().positive(),
  costoUnitario: z.number().nonnegative(),
});
export type CompraItemInput = z.infer<typeof CompraItemSchema>;

export const CrearCompraSchema = z.object({
  proveedorId: z.string(),
  sucursalId: z.string(),
  items: z.array(CompraItemSchema).min(1),
});
export type CrearCompraInput = z.infer<typeof CrearCompraSchema>;

// ---------- Gastos ----------

export const CrearGastoSchema = z.object({
  sucursalId: z.string().optional(),
  categoria: z.string().min(1),
  descripcion: z.string().optional(),
  monto: z.number().positive(),
  // COSTO (insumos, fletes...) o GASTO (arriendo, nomina...).
  clasificacion: z.enum(["COSTO", "GASTO"]).optional(),
  // Como se pago: define si sale de la caja o de un banco en la contabilidad.
  metodoPago: z.enum(["EFECTIVO", "TARJETA", "TRANSFERENCIA", "BANCO"]).optional(),
});
export type CrearGastoInput = z.infer<typeof CrearGastoSchema>;

// ---------- Shopify ----------

export const GuardarShopifyConfigSchema = z.object({
  shopDomain: z.string().min(1),
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  sucursalEcommerceId: z.string(),
});
export type GuardarShopifyConfigInput = z.infer<typeof GuardarShopifyConfigSchema>;

// ---------- Colecciones ----------

export const CrearColeccionSchema = z.object({
  titulo: z.string().min(1),
  descripcion: z.string().optional(),
});
export type CrearColeccionInput = z.infer<typeof CrearColeccionSchema>;

export const AgregarProductoColeccionSchema = z.object({
  productoId: z.string(),
});
export type AgregarProductoColeccionInput = z.infer<typeof AgregarProductoColeccionSchema>;

// ---------- Variantes ----------

export const CrearVarianteSchema = z.object({
  opcionValor: z.string().min(1),
  // Opcional: si no viene, el sistema lo arma con el SKU del producto y los valores de la variante.
  sku: z.string().trim().optional(),
  precio: z.number().nonnegative(),
  codigoBarras: z.string().optional(),
});
export type CrearVarianteInput = z.infer<typeof CrearVarianteSchema>;

// ---------- Meta Ads ----------

export const GuardarMetaConfigSchema = z.object({
  accessToken: z.string().min(1),
  adAccountId: z.string().min(1),
  pixelId: z.string().optional(),
  sucursalEcommerceId: z.string().optional(),
});
export type GuardarMetaConfigInput = z.infer<typeof GuardarMetaConfigSchema>;

// ---------- Usuarios y permisos ----------

export const CrearUsuarioSchema = z.object({
  nombre: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(8),
  rol: RolUsuario,
  // Si se omite, se usan los permisos por defecto de PERMISOS_POR_ROL[rol].
  permisos: z.array(z.enum(PERMISOS)).optional(),
});
export type CrearUsuarioInput = z.infer<typeof CrearUsuarioSchema>;

export const ActualizarUsuarioSchema = z.object({
  nombre: z.string().min(2).optional(),
  password: z.string().min(8).optional(),
  rol: RolUsuario.optional(),
  permisos: z.array(z.enum(PERMISOS)).optional(),
  activo: z.boolean().optional(),
});
export type ActualizarUsuarioInput = z.infer<typeof ActualizarUsuarioSchema>;

// ---------- Plantilla del recibo ----------

export const GuardarPlantillaReciboSchema = z.object({
  nombre: z.string().min(1).optional(),
  esPredeterminada: z.boolean().optional(),
  logoUrl: z.string().nullable().optional(),
  nombreNegocio: z.string().nullable().optional(),
  direccion: z.string().nullable().optional(),
  telefono: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  redesSociales: z.string().nullable().optional(),
  mensajeAgradecimiento: z.string().nullable().optional(),
  politicasCambios: z.string().nullable().optional(),
  piePagina: z.string().nullable().optional(),
  mostrarQr: z.boolean().optional(),
  qrContenido: z.string().nullable().optional(),
  imagenPromocionalUrl: z.string().nullable().optional(),
  cuponDescuento: z.string().nullable().optional(),
  promociones: z.string().nullable().optional(),
});
export type GuardarPlantillaReciboInput = z.infer<typeof GuardarPlantillaReciboSchema>;

// ---------- Creditos manuales ----------

export const FrecuenciaPago = z.enum(["DIARIA", "SEMANAL", "QUINCENAL", "MENSUAL"]);
export type FrecuenciaPago = z.infer<typeof FrecuenciaPago>;

export const EstadoCuota = z.enum(["PENDIENTE", "PAGADA", "VENCIDA", "PARCIAL"]);
export type EstadoCuota = z.infer<typeof EstadoCuota>;

export const CrearCreditoManualSchema = z.object({
  clienteId: z.string().min(1),
  valorTotal: z.number().positive(),
  fechaInicio: z.string(), // ISO date: fecha en que se otorga el credito
  fechaPrimerPago: z.string(), // ISO date: vencimiento de la primera cuota
  numeroCuotas: z.number().int().positive(),
  frecuencia: FrecuenciaPago,
  // Si se envia, se usa como valor de cada cuota (editable); si no, se calcula
  // valorTotal / numeroCuotas y el residuo se ajusta en la ultima cuota.
  valorCuota: z.number().positive().optional(),
  observaciones: z.string().optional(),
});
export type CrearCreditoManualInput = z.infer<typeof CrearCreditoManualSchema>;

export const RegistrarPagoCreditoManualSchema = z.object({
  monto: z.number().positive(),
});
export type RegistrarPagoCreditoManualInput = z.infer<typeof RegistrarPagoCreditoManualSchema>;

// ---------- WebSocket events ----------

export interface InventarioActualizadoEvent {
  productoId: string;
  sucursalId: string;
  cantidad: number;
}

export interface VentaCreadaEvent {
  ventaId: string;
  sucursalId: string;
  total: number;
  fecha: string;
}

export interface PedidoShopifyEvent {
  id: string;
  ordenId: string;
  nombre: string;
  clienteNombre: string | null;
  total: number;
  productos: { nombre: string; cantidad: number }[];
  fecha: string;
}

// ---------- Utilidades para formatear variantes ----------

/**
 * Formatea varianteTitulo limpiando JSON y devolviendo texto legible.
 * Maneja múltiples formatos:
 * - JSON: [{"name":"Color","value":"Negro"}] → "Color: Negro"
 * - String con separadores: "Rojo / M" → "Rojo / M"
 * - Texto plano: "UNICA" → "UNICA"
 */
export function formatearVariante(varianteTitulo: string | null): string {
  if (!varianteTitulo) return "";

  // Intentar parsear como JSON de opciones
  try {
    const parsed = JSON.parse(varianteTitulo);
    if (Array.isArray(parsed) && parsed.length > 0) {
      const opciones = parsed
        .filter((opt: any) => opt.name && opt.value)
        .map((opt: any) => `${opt.name}: ${opt.value}`)
        .join(", ");
      if (opciones) return opciones;
    }
  } catch {
    // No es JSON, devolver como está
  }

  return varianteTitulo;
}

// =====================================================================
// Cálculo de nómina (Colombia). Lo usan el servidor (al guardar) y la pantalla (vista previa en vivo),
// así los dos siempre dan el mismo resultado.
//
// Reglas principales:
// - Mes comercial de 30 días; quincena de 15.
// - Salud 4% y pensión 4% del trabajador sobre el IBC: salario devengado + horas extra + recargos +
//   bonificaciones salariales (NO el auxilio de transporte ni las bonificaciones no salariales).
// - Fondo de solidaridad pensional si el IBC mensual es de 4 SMMLV o más (1% a 2%).
// - Auxilio de transporte para quien gana hasta 2 SMMLV, proporcional a los días trabajados.
// - Horas extra y recargos sobre el valor de la hora (salario / horas del mes).
// - Incapacidad por enfermedad general al 66,67% (nunca menos del mínimo diario); laboral y
//   licencias de maternidad/paternidad al 100%.
// - Prestaciones (cesantías, intereses, prima, vacaciones) y aportes del empleador se calculan como
//   costo de la empresa (no se descuentan al trabajador).
// Todos los valores (salario mínimo, auxilio, % de recargos) vienen de los parámetros de la empresa.

export interface ParametrosNomina {
  salarioMinimo: number;
  auxilioTransporte: number;
  horasMes: number; // jornada mensual para el valor de la hora: horas semanales × 5 (42 h/semana = 210)
  // Porcentaje adicional sobre la hora ordinaria (ej. 25 = +25%).
  extraDiurna: number;
  extraNocturna: number;
  recargoNocturno: number;
  recargoDominical: number;
  extraDominicalDiurna: number;
  extraDominicalNocturna: number;
  recargoDominicalNocturno: number;
  exoneradaAportes: boolean; // Art. 114-1 E.T.: sin salud 8,5%, SENA ni ICBF del empleador
}

export const PARAMETROS_POR_DEFECTO: Omit<ParametrosNomina, "salarioMinimo" | "auxilioTransporte"> = {
  horasMes: 210,
  extraDiurna: 25,
  extraNocturna: 75,
  recargoNocturno: 35,
  recargoDominical: 90,
  extraDominicalDiurna: 115,
  extraDominicalNocturna: 165,
  recargoDominicalNocturno: 125,
  exoneradaAportes: true,
};

export const TIPOS_HORA = [
  { clave: "extraDiurna", nombre: "Hora extra diurna", recargoSobreBase: false },
  { clave: "extraNocturna", nombre: "Hora extra nocturna", recargoSobreBase: false },
  { clave: "recargoNocturno", nombre: "Recargo nocturno", recargoSobreBase: true },
  { clave: "recargoDominical", nombre: "Recargo dominical/festivo", recargoSobreBase: true },
  { clave: "recargoDominicalNocturno", nombre: "Recargo dominical nocturno", recargoSobreBase: true },
  { clave: "extraDominicalDiurna", nombre: "Extra dominical/festiva diurna", recargoSobreBase: false },
  { clave: "extraDominicalNocturna", nombre: "Extra dominical/festiva nocturna", recargoSobreBase: false },
] as const;
export type TipoHora = (typeof TIPOS_HORA)[number]["clave"];

export type TipoIncapacidad = "GENERAL" | "LABORAL" | "MATERNIDAD";
export type TipoLicencia = "REMUNERADA" | "NO_REMUNERADA";

export interface NovedadesNomina {
  horas: Partial<Record<TipoHora, number>>;
  incapacidades: { tipo: TipoIncapacidad; dias: number }[];
  licencias: { tipo: TipoLicencia; dias: number; concepto?: string }[]; // permisos y licencias
  vacacionesDias: number; // vacaciones disfrutadas en el periodo
  ausenciasDias: number; // ausencias no justificadas (se descuentan)
  bonificaciones: { concepto: string; valor: number; salarial: boolean }[];
  deducciones: { concepto: string; valor: number; tipo?: "LIBRANZA" | "PRESTAMO" | "EMBARGO" | "RETENCION" | "OTRA" }[];
}

export const NOVEDADES_VACIAS: NovedadesNomina = {
  horas: {},
  incapacidades: [],
  licencias: [],
  vacacionesDias: 0,
  ausenciasDias: 0,
  bonificaciones: [],
  deducciones: [],
};

export interface EmpleadoNomina {
  salarioBasico: number; // mensual
  auxilioTransporte: "AUTO" | "SI" | "NO";
  arlClase: number; // 1 a 5
  tipoContrato: string; // APRENDIZAJE no aporta pensión; PRESTACION_SERVICIOS no se liquida aquí
}

export interface LineaCalculo {
  concepto: string;
  detalle?: string;
  valor: number;
}

export interface ResultadoNomina {
  diasPeriodo: number;
  diasTrabajados: number;
  valorDia: number;
  valorHora: number;
  devengados: LineaCalculo[];
  deducciones: LineaCalculo[];
  totalDevengado: number;
  totalDeducciones: number;
  neto: number;
  ibc: number; // base de salud y pensión del periodo
  aportesEmpleador: LineaCalculo[];
  provisiones: LineaCalculo[];
  costoEmpresa: number; // devengado + aportes + provisiones
}

const ARL: Record<number, number> = { 1: 0.522, 2: 1.044, 3: 2.436, 4: 4.35, 5: 6.96 };

const r = (n: number) => Math.round(n);

/** Porcentaje del fondo de solidaridad pensional según el IBC mensual en SMMLV. */
export function porcentajeSolidaridad(ibcMensual: number, smmlv: number): number {
  if (!smmlv) return 0;
  const veces = ibcMensual / smmlv;
  if (veces < 4) return 0;
  if (veces < 16) return 1;
  if (veces < 17) return 1.2;
  if (veces < 18) return 1.4;
  if (veces < 19) return 1.6;
  if (veces < 20) return 1.8;
  return 2;
}

export function calcularNomina(
  empleado: EmpleadoNomina,
  novedadesEntrada: Partial<NovedadesNomina>,
  p: ParametrosNomina,
  periodo: { dias: number } // 15 quincena, 30 mes
): ResultadoNomina {
  const n: NovedadesNomina = { ...NOVEDADES_VACIAS, ...novedadesEntrada, horas: { ...(novedadesEntrada.horas ?? {}) } };
  const diasPeriodo = periodo.dias;
  const salario = Math.max(0, empleado.salarioBasico);
  const valorDia = salario / 30;
  const valorHora = p.horasMes > 0 ? salario / p.horasMes : 0;
  const minimoDia = p.salarioMinimo / 30;
  const aprendiz = empleado.tipoContrato === "APRENDIZAJE";

  const diasIncapacidad = n.incapacidades.reduce((a, i) => a + Math.max(0, i.dias), 0);
  const diasLicRem = n.licencias.filter((l) => l.tipo === "REMUNERADA").reduce((a, l) => a + Math.max(0, l.dias), 0);
  const diasLicNoRem = n.licencias.filter((l) => l.tipo === "NO_REMUNERADA").reduce((a, l) => a + Math.max(0, l.dias), 0);
  const diasVacaciones = Math.max(0, n.vacacionesDias);
  const diasAusencia = Math.max(0, n.ausenciasDias);
  const diasTrabajados = Math.max(0, diasPeriodo - diasIncapacidad - diasLicRem - diasLicNoRem - diasVacaciones - diasAusencia);

  const devengados: LineaCalculo[] = [];
  const deducciones: LineaCalculo[] = [];

  // Salario por los días trabajados.
  const salarioDias = r(valorDia * diasTrabajados);
  devengados.push({ concepto: "Salario", detalle: `${diasTrabajados} día(s) × ${r(valorDia).toLocaleString("es-CO")}`, valor: salarioDias });

  // Vacaciones disfrutadas y licencias remuneradas: se pagan con el salario del día.
  if (diasVacaciones > 0) devengados.push({ concepto: "Vacaciones disfrutadas", detalle: `${diasVacaciones} día(s)`, valor: r(valorDia * diasVacaciones) });
  if (diasLicRem > 0) devengados.push({ concepto: "Licencias y permisos remunerados", detalle: `${diasLicRem} día(s)`, valor: r(valorDia * diasLicRem) });

  // Incapacidades.
  let valorIncapacidades = 0;
  for (const inc of n.incapacidades) {
    if (inc.dias <= 0) continue;
    const pct = inc.tipo === "GENERAL" ? 66.67 : 100;
    const diario = inc.tipo === "GENERAL" ? Math.max(valorDia * 0.6667, minimoDia) : valorDia;
    const v = r(diario * inc.dias);
    valorIncapacidades += v;
    devengados.push({
      concepto: inc.tipo === "GENERAL" ? "Incapacidad enfermedad general" : inc.tipo === "LABORAL" ? "Incapacidad laboral (ARL)" : "Licencia de maternidad/paternidad",
      detalle: `${inc.dias} día(s) al ${pct}%`,
      valor: v,
    });
  }

  // Horas extra y recargos.
  let valorHoras = 0;
  for (const t of TIPOS_HORA) {
    const horas = Number(n.horas[t.clave] ?? 0);
    if (!horas) continue;
    const pct = Number(p[t.clave]) || 0;
    // Recargo: solo el adicional (la hora ya está en el salario). Extra: hora completa + adicional.
    const factor = t.recargoSobreBase ? pct / 100 : 1 + pct / 100;
    const v = r(valorHora * horas * factor);
    valorHoras += v;
    devengados.push({ concepto: t.nombre, detalle: `${horas} h × ${(factor * 100).toFixed(0)}%`, valor: v });
  }

  // Bonificaciones.
  let bonosSalariales = 0;
  for (const b of n.bonificaciones) {
    if (!b.valor) continue;
    if (b.salarial) bonosSalariales += b.valor;
    devengados.push({ concepto: b.concepto || "Bonificación", detalle: b.salarial ? "salarial" : "no salarial", valor: r(b.valor) });
  }

  // Auxilio de transporte: hasta 2 SMMLV, por días efectivamente trabajados.
  const tieneAuxilio =
    empleado.auxilioTransporte === "SI" || (empleado.auxilioTransporte === "AUTO" && salario <= 2 * p.salarioMinimo && !aprendiz);
  const auxilio = tieneAuxilio ? r((p.auxilioTransporte / 30) * diasTrabajados) : 0;
  if (auxilio > 0) devengados.push({ concepto: "Auxilio de transporte", detalle: `${diasTrabajados} día(s)`, valor: auxilio });

  const totalDevengado = devengados.reduce((a, d) => a + d.valor, 0);

  // IBC: todo lo salarial (sin auxilio de transporte ni bonos no salariales).
  const ibc = Math.max(0, salarioDias + r(valorDia * (diasVacaciones + diasLicRem)) + valorIncapacidades + valorHoras + bonosSalariales);
  const ibcMensual = (ibc / diasPeriodo) * 30;

  if (!aprendiz) {
    deducciones.push({ concepto: "Salud", detalle: "4% del IBC", valor: r(ibc * 0.04) });
    deducciones.push({ concepto: "Pensión", detalle: "4% del IBC", valor: r(ibc * 0.04) });
    const fsp = porcentajeSolidaridad(ibcMensual, p.salarioMinimo);
    if (fsp > 0) deducciones.push({ concepto: "Fondo de solidaridad pensional", detalle: `${fsp}% del IBC`, valor: r((ibc * fsp) / 100) });
  }
  if (diasAusencia > 0 || diasLicNoRem > 0) {
    // Informativo: esos días ya no se pagaron en "Salario".
  }
  for (const d of n.deducciones) {
    if (!d.valor) continue;
    deducciones.push({ concepto: d.concepto || "Deducción", detalle: d.tipo ? d.tipo.toLowerCase() : undefined, valor: r(d.valor) });
  }
  const totalDeducciones = deducciones.reduce((a, d) => a + d.valor, 0);

  // Costo empresa: aportes y provisiones.
  const aportesEmpleador: LineaCalculo[] = [];
  const salarioAlto = ibcMensual >= 10 * p.salarioMinimo;
  if (!aprendiz) {
    if (!p.exoneradaAportes || salarioAlto) aportesEmpleador.push({ concepto: "Salud empleador", detalle: "8,5%", valor: r(ibc * 0.085) });
    aportesEmpleador.push({ concepto: "Pensión empleador", detalle: "12%", valor: r(ibc * 0.12) });
  } else {
    aportesEmpleador.push({ concepto: "Salud empleador (aprendiz)", detalle: "12,5%", valor: r(ibc * 0.125) });
  }
  const arl = ARL[empleado.arlClase] ?? ARL[1];
  aportesEmpleador.push({ concepto: `ARL clase ${empleado.arlClase || 1}`, detalle: `${arl}%`, valor: r((ibc * arl) / 100) });
  if (!aprendiz) {
    aportesEmpleador.push({ concepto: "Caja de compensación", detalle: "4%", valor: r(ibc * 0.04) });
    if (!p.exoneradaAportes || salarioAlto) {
      aportesEmpleador.push({ concepto: "ICBF", detalle: "3%", valor: r(ibc * 0.03) });
      aportesEmpleador.push({ concepto: "SENA", detalle: "2%", valor: r(ibc * 0.02) });
    }
  }

  const provisiones: LineaCalculo[] = [];
  if (!aprendiz) {
    const basePrestaciones = ibc + auxilio;
    const cesantias = r(basePrestaciones * 0.0833);
    provisiones.push({ concepto: "Cesantías", detalle: "8,33%", valor: cesantias });
    provisiones.push({ concepto: "Intereses de cesantías", detalle: "12% anual", valor: r(cesantias * 0.12) });
    provisiones.push({ concepto: "Prima de servicios", detalle: "8,33%", valor: r(basePrestaciones * 0.0833) });
    provisiones.push({ concepto: "Vacaciones", detalle: "4,17%", valor: r(salarioDias * 0.0417) });
  }

  const costoEmpresa =
    totalDevengado + aportesEmpleador.reduce((a, x) => a + x.valor, 0) + provisiones.reduce((a, x) => a + x.valor, 0);

  return {
    diasPeriodo,
    diasTrabajados,
    valorDia: r(valorDia),
    valorHora: r(valorHora),
    devengados,
    deducciones,
    totalDevengado,
    totalDeducciones,
    neto: totalDevengado - totalDeducciones,
    ibc,
    aportesEmpleador,
    provisiones,
    costoEmpresa,
  };
}
