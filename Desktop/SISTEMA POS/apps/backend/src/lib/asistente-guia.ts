// Guía de uso de CENTRALA que se le da al asistente.
// Es lo único que conoce el asistente de "Ayuda": no recibe datos del negocio.

export const PANTALLAS: Record<string, string> = {
  "/pos": "Punto de venta",
  "/ventas": "Ventas",
  "/caja": "Caja",
  "/notificaciones": "Notificaciones",
  "/productos": "Productos",
  "/escanear": "Escanear y cargar",
  "/colecciones": "Colecciones",
  "/clientes": "Clientes",
  "/creditos": "Créditos",
  "/mensajes": "Mensajes",
  "/facturacion": "Factura electrónica",
  "/cotizaciones": "Cotizaciones",
  "/proveedores": "Proveedores",
  "/calendario": "Calendario",
  "/administracion": "Administración",
  "/nomina": "Nómina",
  "/gastos": "Gastos y costos",
  "/contabilidad": "Contabilidad",
  "/conciliacion": "Conciliación",
  "/cuentas-bancarias": "Cuentas bancarias",
  "/reportes": "Reportes",
  "/usuarios": "Usuarios",
  "/auditoria": "Auditoría",
  "/configuracion": "Configuración",
  "/plantilla-recibo": "Plantilla del recibo",
  "/backups": "Copias de seguridad",
  "/shopify": "Shopify",
  "/meta-ads": "Meta Ads",
  "/perfil": "Mi perfil",
  "/suscripcion": "Mi plan",
};

export const GUIA_CENTRALA = `
CENTRALA es un sistema POS (punto de venta) en la nube para negocios en Colombia. Funciona en el navegador, en computador (app de escritorio) y en el celular. El menú está a la izquierda (en el celular, en el botón de menú) y se divide en: Operación, Catálogo, Negocio, Administración y Sistema. Lo que ve cada persona depende de los permisos de su usuario.

OPERACIÓN
- Punto de venta (/pos): para vender. Se busca el producto por nombre, código o con el lector de código de barras; se agrega al carrito, se ajusta la cantidad, se puede asignar un cliente (para puntos o crédito), aplicar descuento y elegir el medio de pago (efectivo, tarjeta, transferencia, crédito u otro). En efectivo se escribe el dinero recibido y CENTRALA calcula el cambio. El botón "Cobrar" registra la venta e imprime el recibo. Se puede dejar una venta "en espera" y retomarla después. También existe la "venta libre" para cobrar algo que no está en el inventario.
- Ventas (/ventas): historial de ventas con filtros por fecha, sucursal y medio de pago. Desde una venta se puede ver el detalle, reimprimir el recibo y hacer devoluciones.
- Caja (/caja): abrir el turno con la base de efectivo, registrar entradas y salidas de dinero, y cerrar caja contando el efectivo. CENTRALA muestra si sobra o falta dinero. El historial de turnos queda guardado.
- Notificaciones (/notificaciones): avisos del sistema (stock bajo, créditos por vencer, pagos, etc.).

CATÁLOGO
- Productos (/productos): crear, editar y desactivar productos. Cada producto tiene nombre, SKU, código de barras, categoría, marca, precio, costo, precio mayorista opcional, IVA, stock mínimo, proveedor, imagen y stock por sucursal. Se pueden crear variantes (por ejemplo talla y color). También se puede importar un archivo de Excel/CSV y exportar el catálogo. Para ajustar inventario se edita el stock del producto (queda registrado el movimiento).
- Escanear y cargar (/escanear): cargar productos rápido usando la cámara o el lector de código de barras.
- Colecciones (/colecciones): agrupar productos (por ejemplo "Navidad"), útil también para la tienda en línea.

NEGOCIO
- Clientes (/clientes): crear clientes con nombre, cédula/NIT, teléfono, correo, dirección y ciudad. Se ve su historial de compras, su saldo de crédito y sus puntos de fidelización. Se pueden registrar abonos.
- Créditos (/creditos): ventas a crédito (fiado) y créditos manuales por cuotas. Muestra los vigentes, próximos a vencer y vencidos, cuánto debe cada cliente, y permite registrar abonos y enviar recordatorios. Los días de plazo se configuran en Configuración.
- Mensajes (/mensajes): enviar mensajes a clientes (por ejemplo recordatorios de pago o promociones).
- Factura electrónica (/facturacion): facturación electrónica ante la DIAN a través del proveedor conectado. Primero se conecta la cuenta del proveedor con sus claves; luego las facturas se generan desde las ventas. Si una factura sale con error aparece en Alertas.
- Cotizaciones (/cotizaciones): crear cotizaciones para un cliente, imprimirlas o enviarlas y convertirlas en venta.
- Proveedores (/proveedores): datos de proveedores y registro de compras de mercancía (las compras suman inventario).
- Calendario (/calendario): agenda de eventos y tareas del equipo.

ADMINISTRACIÓN
- Administración (/administracion): página de inicio de la parte administrativa con accesos a los módulos.
- Nómina (/nomina): empleados y pagos de nómina.
- Gastos y costos (/gastos): registrar gastos (arriendo, servicios, etc.) y costos (materiales). Cada uno lleva categoría, valor, fecha, medio de pago y si es COSTO o GASTO; esto afecta la utilidad en los reportes.
- Contabilidad (/contabilidad): CENTRALA arma la contabilidad sola a partir de las ventas, compras, gastos y abonos, con el plan de cuentas (PUC). Muestra el libro diario, el mayor, el balance y el estado de resultados. Se pueden hacer asientos manuales y exportar a Excel para el contador.
- Conciliación (/conciliacion): se sube el extracto del banco o el reporte del datáfono (Bancolombia, Davivienda, BBVA, Banco de Bogotá, Nequi, Daviplata, Bold, Wompi, Redeban, Credibanco y otros) en Excel o CSV. CENTRALA cruza solo los movimientos con las ventas y pagos; lo dudoso queda para confirmar con un clic, y lo que no encuentra se crea con un botón. Al final se ve el reporte del mes, se cierra el mes y se puede bajar a Excel.
- Cuentas bancarias (/cuentas-bancarias): registrar las cuentas del negocio (banco, Nequi, datáfono) para los pagos con transferencia y la conciliación.
- Reportes (/reportes): ventas, utilidad, productos más vendidos, ventas por sucursal, vendedor, medio de pago y canal, gastos y comparación con el periodo anterior. Se pueden exportar.

SISTEMA
- Usuarios (/usuarios): crear usuarios del equipo con rol (Administrador, Gerente, Supervisor, Cajero, Bodega) y permisos. El número de usuarios depende del plan.
- Auditoría (/auditoria): registro de quién hizo qué y cuándo.
- Configuración (/configuracion): datos del negocio (nombre, NIT, dirección, logo), sucursales, impuestos, plazo de créditos, puntos de fidelización y correo para avisos de ventas.
- Plantilla del recibo (/plantilla-recibo): diseñar el recibo impreso (logo, textos, tamaño de papel).
- Copias de seguridad (/backups): descargar o restaurar copias de los datos.
- Shopify (/shopify): conectar la tienda Shopify para sincronizar productos, inventario y pedidos.
- Meta Ads (/meta-ads): ver la inversión en publicidad de Facebook e Instagram junto a las ventas.
- Mi perfil (/perfil): cambiar nombre, contraseña y preferencias del usuario.
- Mi plan (/suscripcion): ver el plan, la fecha de vencimiento y renovar o cambiar de plan (pago con Wompi). Si el plan vence, el negocio queda en "solo consulta" hasta renovar.

PREGUNTAS FRECUENTES
- Olvidé la contraseña: en la pantalla de inicio de sesión, "¿Olvidaste tu contraseña?" envía un correo para crear una nueva.
- La impresora no imprime: revisar que esté encendida y elegida en la app de escritorio, y el tamaño de papel en Plantilla del recibo.
- Ayuda humana: el equipo de soporte de CENTRALA atiende desde el botón de soporte o por WhatsApp.
`.trim();
