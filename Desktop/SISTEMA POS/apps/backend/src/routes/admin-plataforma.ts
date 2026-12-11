import { leerDiasGracia, olvidarDiasGracia } from "../lib/cobranza.js";
import { configReferidos, guardarConfigReferidos, resumenPanel } from "../lib/referidos.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { MIME_PERMITIDOS, enlaceInterno, enlaceSeguro, videoExterno } from "../lib/anuncios.js";
import { prisma } from "../lib/prisma.js";
import { verificarSuperAdmin } from "./admin.js";
import { CORREO_DUENO } from "../lib/super-admin.js";
import { diasRestantes, estadoSuscripcion, NOMBRE_PLAN } from "../lib/suscripcion.js";
import { avisarDueno, guardarAjuste, leerAjuste } from "../lib/plataforma.js";
import { revisarRecordatorios } from "../lib/recordatorios.js";
import { negocioCentrala } from "../lib/facturacion-centrala.js";
import { configPruebaGratis, guardarConfigPruebaGratis, resumenPruebasGratis } from "../lib/prueba-gratis.js";

// Herramientas del panel de CENTRALA (solo el dueño): centro de alertas, métricas del negocio,
// clientes en riesgo, planes y cupones, anuncios, notas y etiquetas de clientes, reporte mensual
// para el contador y ajustes.

const DIA = 86400000;
const PLANES_PAGOS = ["MENSUAL", "TRIMESTRAL", "SEMESTRAL", "ANUAL"];
const MESES_PLAN: Record<string, number> = { MENSUAL: 1, TRIMESTRAL: 3, SEMESTRAL: 6, ANUAL: 12 };

/** Primer día (hora Colombia) del mes que contiene la fecha, desplazado `delta` meses. */
function inicioMesColombia(base: Date, delta = 0) {
  const co = new Date(base.getTime() - 5 * 3600000);
  return new Date(Date.UTC(co.getUTCFullYear(), co.getUTCMonth() + delta, 1, 5, 0, 0));
}
const claveMes = (f: Date) => new Date(f.getTime() - 5 * 3600000).toISOString().slice(0, 7);

async function empresasPropias() {
  const [duenos, emisor] = await Promise.all([
    prisma.usuario.findMany({ where: { email: CORREO_DUENO }, select: { empresaId: true } }),
    negocioCentrala().catch(() => null),
  ]);
  return new Set([...duenos.map((d) => d.empresaId), ...(emisor ? [emisor.empresaId] : [])]);
}

function auditar(request: FastifyRequest, accion: string, entidadId: string, detalles: unknown) {
  return prisma.adminAuditoria.create({
    data: { super_admin_id: (request as any).superAdmin.id, accion, entidad: "plataforma", entidad_id: entidadId, detalles: JSON.stringify(detalles) },
  });
}

export async function adminPlataformaRoutes(app: FastifyInstance) {
  const guardias = { preHandler: [app.authenticate, verificarSuperAdmin] };

  // ---------- Centro de alertas ----------
  app.get("/alertas", guardias, async () => {
    const ahora = new Date();
    const hace7 = new Date(ahora.getTime() - 7 * DIA);
    const [facturasError, facturasDemoradas, errores, soporte, canales, seguimientos, vencenHoy, pagosAtascados] = await Promise.all([
      prisma.comprobanteElectronico.findMany({
        where: { estado: "ERROR", actualizadoEn: { gte: hace7 } },
        orderBy: { actualizadoEn: "desc" },
        take: 50,
        select: { id: true, empresaId: true, tipo: true, ultimoError: true, actualizadoEn: true },
      }),
      prisma.comprobanteElectronico.findMany({
        where: { estado: { in: ["PENDIENTE", "ENVIANDO", "VALIDANDO"] }, creadoEn: { lt: new Date(ahora.getTime() - 6 * 3600000) } },
        take: 50,
        select: { id: true, empresaId: true, tipo: true, estado: true, creadoEn: true },
      }),
      prisma.errorPlataforma.findMany({ where: { creadoEn: { gte: new Date(ahora.getTime() - 2 * DIA) } }, orderBy: { creadoEn: "desc" }, take: 50 }),
      prisma.conversacionSoporte.findMany({ where: { noLeidosAdmin: { gt: 0 } }, orderBy: { ultimoMensajeEn: "asc" }, take: 50 }),
      prisma.canalMensajeria.findMany({ where: { activo: false }, select: { id: true, empresaId: true, tipo: true, nombre: true } }),
      prisma.notaCliente.findMany({ where: { hecho: false, recordarEn: { lte: ahora } }, orderBy: { recordarEn: "asc" }, take: 50 }),
      prisma.empresa.findMany({
        where: { bloqueada_por_admin: false, fechaVencimiento: { gte: new Date(ahora.getTime() - DIA), lte: ahora } },
        select: { id: true, nombre: true, fechaVencimiento: true },
      }),
      // Pagos aprobados que no quedaron aplicados (p. ej. un registro que falló).
      prisma.pago.findMany({
        where: { estado: "COMPLETADO", OR: [{ empresaId: null }, { empresaId: { startsWith: "temp-" } }] },
        select: { id: true, referenciaPago: true, monto: true, fechaPago: true },
        take: 20,
      }),
    ]);
    const ids = new Set<string>([
      ...facturasError.map((f) => f.empresaId),
      ...facturasDemoradas.map((f) => f.empresaId),
      ...soporte.map((s) => s.empresaId),
      ...canales.map((c) => c.empresaId),
      ...seguimientos.map((s) => s.empresaId),
      ...errores.flatMap((e) => (e.empresaId ? [e.empresaId] : [])),
    ]);
    const nombres = new Map(
      (await prisma.empresa.findMany({ where: { id: { in: [...ids] } }, select: { id: true, nombre: true } })).map((e) => [e.id, e.nombre])
    );
    const n = (id: string | null) => (id ? nombres.get(id) ?? "(negocio eliminado)" : null);

    type Alerta = { id: string; nivel: "alta" | "media" | "baja"; tipo: string; titulo: string; detalle: string; empresaId: string | null; empresa: string | null; fecha: Date | null; enlace?: string };
    const alertas: Alerta[] = [];
    for (const s of soporte)
      alertas.push({ id: `sop-${s.id}`, nivel: "alta", tipo: "SOPORTE", titulo: `${s.noLeidosAdmin} mensaje(s) de soporte sin responder`, detalle: "Un cliente está esperando respuesta.", empresaId: s.empresaId, empresa: n(s.empresaId), fecha: s.ultimoMensajeEn, enlace: `#/centrala-admin/soporte?c=${s.id}` });
    for (const p of pagosAtascados)
      alertas.push({ id: `pag-${p.id}`, nivel: "alta", tipo: "PAGO", titulo: "Pago aprobado sin aplicar", detalle: `Referencia ${p.referenciaPago} por $${Math.round(Number(p.monto)).toLocaleString("es-CO")}: el negocio no quedó creado o renovado.`, empresaId: null, empresa: null, fecha: p.fechaPago });
    for (const f of facturasError)
      alertas.push({ id: `fe-${f.id}`, nivel: "media", tipo: "FACTURA", titulo: `${f.tipo === "FACTURA" ? "Factura" : "Nota crédito"} electrónica con error`, detalle: (f.ultimoError ?? "Sin detalle").slice(0, 200), empresaId: f.empresaId, empresa: n(f.empresaId), fecha: f.actualizadoEn });
    for (const f of facturasDemoradas)
      alertas.push({ id: `fed-${f.id}`, nivel: "media", tipo: "FACTURA", titulo: "Factura electrónica demorada", detalle: `Lleva más de 6 horas en estado ${f.estado.toLowerCase()}.`, empresaId: f.empresaId, empresa: n(f.empresaId), fecha: f.creadoEn });
    for (const c of canales)
      alertas.push({ id: `can-${c.id}`, nivel: "media", tipo: "CANAL", titulo: `${c.tipo.toLowerCase()} desconectado`, detalle: `El canal "${c.nombre}" está desactivado.`, empresaId: c.empresaId, empresa: n(c.empresaId), fecha: null });
    for (const s of seguimientos)
      alertas.push({ id: `seg-${s.id}`, nivel: "baja", tipo: "SEGUIMIENTO", titulo: "Seguimiento pendiente", detalle: s.texto.slice(0, 200), empresaId: s.empresaId, empresa: n(s.empresaId), fecha: s.recordarEn });
    for (const e of vencenHoy)
      alertas.push({ id: `ven-${e.id}`, nivel: "baja", tipo: "VENCIMIENTO", titulo: "Venció en las últimas 24 horas", detalle: "Quedó en modo solo consulta.", empresaId: e.id, empresa: e.nombre, fecha: e.fechaVencimiento });
    for (const e of errores)
      alertas.push({ id: `err-${e.id}`, nivel: "media", tipo: "ERROR", titulo: `Error del servidor (${e.origen.toLowerCase()})`, detalle: `${e.mensaje.slice(0, 200)}${e.ruta ? ` · ${e.ruta}` : ""}`, empresaId: e.empresaId, empresa: n(e.empresaId), fecha: e.creadoEn });
    const peso = { alta: 0, media: 1, baja: 2 };
    alertas.sort((a, b) => peso[a.nivel] - peso[b.nivel] || +(b.fecha ?? 0) - +(a.fecha ?? 0));
    return { alertas, generadoEn: ahora };
  });

  app.delete("/alertas/errores", guardias, async () => {
    const r = await prisma.errorPlataforma.deleteMany({});
    return { borrados: r.count };
  });

  // ---------- Métricas del negocio de CENTRALA ----------
  app.get("/metricas", guardias, async () => {
    const ahora = new Date();
    const desde = inicioMesColombia(ahora, -11);
    const propias = await empresasPropias();
    const [pagos, empresas, precios] = await Promise.all([
      prisma.pago.findMany({
        where: { estado: "COMPLETADO", fechaPago: { gte: desde } },
        select: { empresaId: true, monto: true, tipoPlan: true, fechaPago: true },
      }),
      prisma.empresa.findMany({ select: { id: true, fechaRegistro: true, fechaVencimiento: true, planSuscripcion: true, bloqueada_por_admin: true, activo: true } }),
      prisma.precioPlan.findMany({ select: { tipoPlan: true, precioFinal: true } }),
    ]);
    const clientes = empresas.filter((e) => !propias.has(e.id));
    const meses: string[] = [];
    for (let i = 0; i < 12; i++) meses.push(claveMes(inicioMesColombia(ahora, i - 11)));
    const serie = new Map(meses.map((m) => [m, { mes: m, ingresos: 0, pagos: 0, nuevos: 0, perdidos: 0 }]));
    for (const p of pagos) {
      if (p.empresaId && propias.has(p.empresaId)) continue;
      const fila = serie.get(claveMes(p.fechaPago!));
      if (fila) {
        fila.ingresos += Number(p.monto);
        fila.pagos += 1;
      }
    }
    for (const e of clientes) {
      const f = serie.get(claveMes(e.fechaRegistro));
      if (f) f.nuevos += 1;
      // Perdido: venció ese mes y sigue vencido hoy (no renovó).
      if (e.fechaVencimiento && e.fechaVencimiento < ahora) {
        const g = serie.get(claveMes(e.fechaVencimiento));
        if (g) g.perdidos += 1;
      }
    }

    // Ingreso mensual recurrente: cada cliente al día que paga, según su plan (anual / 12, etc.).
    const precio = new Map(precios.map((p) => [p.tipoPlan as string, Number(p.precioFinal)]));
    let mrr = 0;
    let pagando = 0;
    for (const e of clientes) {
      const est = estadoSuscripcion(e);
      if ((est === "activa" || est === "por_vencer") && PLANES_PAGOS.includes(e.planSuscripcion)) {
        pagando++;
        mrr += (precio.get(e.planSuscripcion) ?? 0) / (MESES_PLAN[e.planSuscripcion] ?? 1);
      }
    }

    // Conversión de pruebas: de los clientes registrados hace más de 7 días, cuántos han pagado un plan.
    const conPago = new Set(
      (
        await prisma.pago.findMany({
          where: { estado: "COMPLETADO", tipoPlan: { in: PLANES_PAGOS as any }, empresaId: { not: null } },
          select: { empresaId: true },
          distinct: ["empresaId"],
        })
      ).map((p) => p.empresaId!)
    );
    const evaluables = clientes.filter((e) => e.fechaRegistro < new Date(ahora.getTime() - 7 * DIA));
    const convertidos = evaluables.filter((e) => conPago.has(e.id) || (PLANES_PAGOS.includes(e.planSuscripcion) && e.fechaVencimiento && e.fechaVencimiento > ahora)).length;

    const mesActual = serie.get(claveMes(ahora))!;
    const mesAnterior = serie.get(claveMes(inicioMesColombia(ahora, -1)))!;
    const activosInicioMes = clientes.filter((e) => e.fechaRegistro < inicioMesColombia(ahora) && (!e.fechaVencimiento || e.fechaVencimiento >= inicioMesColombia(ahora))).length;
    return {
      serie: [...serie.values()],
      mrr: Math.round(mrr),
      pagando,
      totalClientes: clientes.length,
      conversion: { evaluables: evaluables.length, convertidos, porcentaje: evaluables.length ? Math.round((convertidos / evaluables.length) * 1000) / 10 : null },
      cancelacionMes: activosInicioMes ? Math.round((mesActual.perdidos / activosInicioMes) * 1000) / 10 : null,
      ingresosMes: mesActual.ingresos,
      ingresosMesAnterior: mesAnterior.ingresos,
    };
  });

  // ---------- Clientes en riesgo ----------
  app.get("/riesgo", guardias, async (request) => {
    const dias = Math.max(3, Math.min(90, Number((request.query as any)?.dias) || 15));
    const ahora = new Date();
    const limite = new Date(ahora.getTime() - dias * DIA);
    const propias = await empresasPropias();
    const [empresas, ultimas, accesos] = await Promise.all([
      prisma.empresa.findMany({
        where: { activo: true, bloqueada_por_admin: false },
        select: {
          id: true,
          nombre: true,
          planSuscripcion: true,
          fechaVencimiento: true,
          fechaRegistro: true,
          bloqueada_por_admin: true,
          etiquetas: true,
          usuarios: { where: { rol: "ADMIN" }, orderBy: { creadoEn: "asc" }, take: 1, select: { nombre: true, email: true } },
        },
      }),
      prisma.venta.groupBy({ by: ["empresaId"], _max: { fecha: true } }),
      prisma.registroAuditoria.groupBy({ by: ["empresaId"], where: { accion: "INICIO_SESION" }, _max: { fecha: true } }),
    ]);
    const ultimaVenta = new Map(ultimas.map((u) => [u.empresaId, u._max.fecha]));
    const ultimoAcceso = new Map(accesos.map((a) => [a.empresaId, a._max.fecha]));
    const lista = [];
    for (const e of empresas) {
      if (propias.has(e.id)) continue;
      const est = estadoSuscripcion(e);
      // Los que ya llevan más de 30 días vencidos se consideran perdidos, no "en riesgo".
      const dRest = diasRestantes(e.fechaVencimiento, ahora);
      if (dRest !== null && dRest < -30) continue;
      if (e.fechaRegistro > new Date(ahora.getTime() - 5 * DIA)) continue; // recién llegados
      const venta = ultimaVenta.get(e.id) ?? null;
      const acceso = ultimoAcceso.get(e.id) ?? null;
      const motivos: string[] = [];
      let puntos = 0;
      if (!venta) {
        motivos.push("Nunca ha registrado una venta");
        puntos += 3;
      } else if (venta < limite) {
        motivos.push(`Sin ventas hace ${Math.floor((+ahora - +venta) / DIA)} días`);
        puntos += 3;
      }
      if (!acceso || acceso < limite) {
        motivos.push(acceso ? `No entra hace ${Math.floor((+ahora - +acceso) / DIA)} días` : "No hay registro de que haya entrado");
        puntos += 2;
      }
      if (est === "vencida") {
        motivos.push("Suscripción vencida");
        puntos += 2;
      } else if (est === "por_vencer" || (est === "prueba" && dRest !== null && dRest <= 3)) {
        motivos.push(`Vence en ${dRest} día(s)`);
        puntos += 1;
      }
      if (puntos < 2) continue;
      lista.push({
        id: e.id,
        nombre: e.nombre,
        admin: e.usuarios[0]?.nombre ?? "—",
        email: e.usuarios[0]?.email ?? null,
        plan: NOMBRE_PLAN[e.planSuscripcion] ?? e.planSuscripcion,
        estado: est,
        diasRestantes: dRest,
        ultimaVenta: venta,
        ultimoAcceso: acceso,
        etiquetas: e.etiquetas,
        motivos,
        nivel: puntos >= 5 ? "alto" : puntos >= 3 ? "medio" : "bajo",
        puntos,
      });
    }
    lista.sort((a, b) => b.puntos - a.puntos);
    return { dias, clientes: lista };
  });

  // ---------- Planes y precios ----------
  app.get("/planes", guardias, async () => {
    const planes = await prisma.precioPlan.findMany({ orderBy: { diasDuracion: "asc" } });
    return planes.map((p) => ({
      tipoPlan: p.tipoPlan,
      nombre: NOMBRE_PLAN[p.tipoPlan] ?? p.tipoPlan,
      precio: Number(p.precio),
      descuento: Number(p.descuento),
      precioFinal: Number(p.precioFinal),
      diasDuracion: p.diasDuracion,
      precioXUsuarioAdicional: Number(p.precioXUsuarioAdicional),
      activo: p.activo,
    }));
  });

  app.get("/prueba-gratis", guardias, async () => ({ ...(await configPruebaGratis()), resumen: await resumenPruebasGratis() }));
  app.put("/prueba-gratis", guardias, async (request) => {
    const b = (request.body ?? {}) as { activa?: boolean; dias?: number };
    return guardarConfigPruebaGratis(b.activa === true, Number(b.dias));
  });

  app.get("/referidos", guardias, async () => ({ ...(await configReferidos()), resumen: await resumenPanel() }));
  app.put("/referidos", guardias, async (request) => guardarConfigReferidos((request.body ?? {}) as any));

  app.put("/planes/:tipoPlan", guardias, async (request, reply) => {
    const { tipoPlan } = request.params as { tipoPlan: string };
    const b = (request.body ?? {}) as { precio?: number; descuento?: number; precioXUsuarioAdicional?: number; activo?: boolean };
    const plan = await prisma.precioPlan.findUnique({ where: { tipoPlan: tipoPlan as any } });
    if (!plan) return reply.code(404).send({ error: "Plan no encontrado" });
    const precio = b.precio !== undefined ? Math.round(Number(b.precio)) : Number(plan.precio);
    const descuento = b.descuento !== undefined ? Math.round(Number(b.descuento)) : Number(plan.descuento);
    const porUsuario = b.precioXUsuarioAdicional !== undefined ? Math.round(Number(b.precioXUsuarioAdicional)) : Number(plan.precioXUsuarioAdicional);
    if (![precio, descuento, porUsuario].every((v) => Number.isFinite(v) && v >= 0) || descuento > precio || precio > 50_000_000) {
      return reply.code(400).send({ error: "Valores no válidos" });
    }
    if (precio - descuento > 0 && precio - descuento < 1500) return reply.code(400).send({ error: "El precio final debe ser de al menos $1.500 (mínimo de Wompi)" });
    await prisma.precioPlan.update({
      where: { tipoPlan: tipoPlan as any },
      data: { precio, descuento, precioFinal: precio - descuento, precioXUsuarioAdicional: porUsuario, ...(b.activo !== undefined ? { activo: !!b.activo } : {}) },
    });
    await auditar(request, "CAMBIAR_PRECIO_PLAN", tipoPlan, { precio, descuento, porUsuario, activo: b.activo });
    return { ok: true };
  });

  // ---------- Cupones ----------
  app.get("/cupones", guardias, async () => {
    const cupones = await prisma.cupon.findMany({ orderBy: { creadoEn: "desc" } });
    return cupones.map((c) => ({ ...c, valor: Number(c.valor) }));
  });

  const leerCupon = (b: any) => {
    const codigo = String(b?.codigo ?? "").trim().toUpperCase().replace(/\s+/g, "");
    const tipo = b?.tipo === "VALOR" ? "VALOR" : "PORCENTAJE";
    const valor = Number(b?.valor);
    const planes = Array.isArray(b?.planes) ? b.planes.filter((p: string) => PLANES_PAGOS.includes(p)) : [];
    const usosMaximos = b?.usosMaximos === null || b?.usosMaximos === "" || b?.usosMaximos === undefined ? null : Math.round(Number(b.usosMaximos));
    const vence = b?.vence ? new Date(`${String(b.vence).slice(0, 10)}T23:59:59-05:00`) : null;
    if (!/^[A-Z0-9_-]{3,30}$/.test(codigo)) return { error: "El código debe tener de 3 a 30 letras o números, sin espacios" };
    if (!Number.isFinite(valor) || valor <= 0) return { error: "Escribe el valor del descuento" };
    if (tipo === "PORCENTAJE" && valor > 90) return { error: "El descuento máximo es 90%" };
    if (usosMaximos !== null && (!Number.isFinite(usosMaximos) || usosMaximos < 1)) return { error: "Usos máximos no válidos" };
    if (vence && isNaN(+vence)) return { error: "Fecha de vencimiento no válida" };
    return {
      datos: {
        codigo,
        descripcion: b?.descripcion ? String(b.descripcion).slice(0, 200) : null,
        tipo,
        valor,
        planes,
        soloPrimerPago: !!b?.soloPrimerPago,
        usosMaximos,
        vence,
        activo: b?.activo === undefined ? true : !!b.activo,
      },
    };
  };

  app.post("/cupones", guardias, async (request, reply) => {
    const r = leerCupon(request.body);
    if ("error" in r) return reply.code(400).send({ error: r.error });
    if (await prisma.cupon.findUnique({ where: { codigo: r.datos!.codigo } })) return reply.code(409).send({ error: "Ya existe un cupón con ese código" });
    const c = await prisma.cupon.create({ data: r.datos! });
    await auditar(request, "CREAR_CUPON", c.id, { codigo: c.codigo });
    return { ...c, valor: Number(c.valor) };
  });

  app.put("/cupones/:id", guardias, async (request, reply) => {
    const { id } = request.params as { id: string };
    const r = leerCupon(request.body);
    if ("error" in r) return reply.code(400).send({ error: r.error });
    const otro = await prisma.cupon.findUnique({ where: { codigo: r.datos!.codigo } });
    if (otro && otro.id !== id) return reply.code(409).send({ error: "Ya existe un cupón con ese código" });
    const c = await prisma.cupon.update({ where: { id }, data: r.datos! }).catch(() => null);
    if (!c) return reply.code(404).send({ error: "Cupón no encontrado" });
    return { ...c, valor: Number(c.valor) };
  });

  app.delete("/cupones/:id", guardias, async (request) => {
    const { id } = request.params as { id: string };
    // Si ya se usó, solo se desactiva (queda en el historial de pagos).
    const c = await prisma.cupon.findUnique({ where: { id } });
    if (c && c.usos > 0) await prisma.cupon.update({ where: { id }, data: { activo: false } });
    else await prisma.cupon.deleteMany({ where: { id } });
    return { ok: true };
  });

  // ---------- Anuncios ----------
  app.get("/anuncios", guardias, async () => prisma.anuncio.findMany({ orderBy: { creadoEn: "desc" }, take: 100 }));

  const FORMATOS = ["AVISO", "BANNER", "POPUP"];
  const leerAnuncio = async (b: any) => {
    const formato = FORMATOS.includes(b?.formato) ? b.formato : "AVISO";
    const titulo = String(b?.titulo ?? "").trim().slice(0, 120);
    const mensaje = String(b?.mensaje ?? "").trim().slice(0, 2000);
    // Medio: archivo subido (imagen, GIF o video) o enlace de YouTube/Vimeo.
    let mediaTipo: string | null = null;
    let mediaId: string | null = null;
    let mediaEnlace: string | null = null;
    if (b?.mediaId) {
      const m = await prisma.anuncioMedia.findUnique({ where: { id: String(b.mediaId) }, select: { id: true, mime: true } });
      if (!m) return { error: "El archivo ya no existe. Súbelo de nuevo." };
      mediaId = m.id;
      mediaTipo = MIME_PERMITIDOS[m.mime]?.tipo ?? "IMAGEN";
    } else if (b?.mediaEnlace) {
      const v = videoExterno(b.mediaEnlace);
      if (!v) return { error: "El enlace del video debe ser de YouTube o Vimeo" };
      mediaTipo = v.tipo;
      mediaEnlace = v.enlace;
    }
    if (!titulo && !mediaTipo) return { error: "Escribe un título o agrega una imagen o video" };
    if (formato === "AVISO" && (!titulo || !mensaje)) return { error: "El aviso necesita título y mensaje" };
    if (formato === "BANNER" && !mediaTipo) return { error: "El banner necesita una imagen, GIF o video" };
    if (formato === "POPUP" && !mediaTipo && !mensaje) return { error: "La ventana necesita un mensaje, una imagen o un video" };
    const botonTexto = String(b?.botonTexto ?? "").trim().slice(0, 40) || null;
    const botonUrl = b?.botonUrl ? enlaceInterno(b.botonUrl) ?? enlaceSeguro(b.botonUrl) : null;
    if (b?.botonUrl && !botonUrl) return { error: "El enlace del botón no es válido (debe empezar por https:// o ser una pantalla como /referidos)" };
    const tipo = ["INFO", "NOVEDAD", "MANTENIMIENTO", "PROMO", "SORTEO"].includes(b?.tipo) ? b.tipo : "INFO";
    const frecuencia = ["UNA_VEZ", "DIARIA", "SIEMPRE"].includes(b?.frecuencia) ? b.frecuencia : "UNA_VEZ";
    const dirigidoA = ["TODOS", "PRUEBA", "PAGANDO", "VENCIDOS", "ELEGIDOS"].includes(b?.dirigidoA) ? b.dirigidoA : "TODOS";
    const empresaIds = dirigidoA === "ELEGIDOS" && Array.isArray(b?.empresaIds) ? b.empresaIds.map(String).slice(0, 500) : [];
    if (dirigidoA === "ELEGIDOS" && empresaIds.length === 0) return { error: "Elige al menos un negocio" };
    const desde = b?.desde ? new Date(b.desde) : new Date();
    const hasta = b?.hasta ? new Date(b.hasta) : null;
    if (isNaN(+desde) || (hasta && isNaN(+hasta))) return { error: "Fechas no válidas" };
    if (hasta && hasta <= desde) return { error: "La fecha de fin debe ser posterior al inicio" };
    return {
      datos: {
        formato, titulo, mensaje, tipo, dirigidoA, empresaIds, desde, hasta, frecuencia,
        mediaTipo, mediaId, mediaEnlace, botonTexto: botonUrl ? botonTexto || "Ver más" : null, botonUrl,
        activo: b?.activo === undefined ? true : !!b.activo,
      },
    };
  };

  // Subir imagen, GIF o video (en base64). Devuelve el id para usarlo en el anuncio.
  app.post("/anuncios/media", { ...guardias, bodyLimit: 60 * 1024 * 1024 }, async (request, reply) => {
    const b = (request.body ?? {}) as { mime?: string; base64?: string };
    const regla = b.mime ? MIME_PERMITIDOS[b.mime] : undefined;
    if (!regla || !b.base64) return reply.code(400).send({ error: "Formato no permitido. Usa JPG, PNG, WEBP, GIF, MP4 o WEBM." });
    const datos = Buffer.from(String(b.base64).replace(/^data:[^;]+;base64,/, ""), "base64");
    if (datos.length === 0) return reply.code(400).send({ error: "El archivo está vacío" });
    if (datos.length > regla.maxMB * 1024 * 1024) return reply.code(400).send({ error: `El archivo pesa más de ${regla.maxMB} MB. Para videos largos usa un enlace de YouTube.` });
    const m = await prisma.anuncioMedia.create({ data: { mime: b.mime!, tamano: datos.length, datos } });
    return { id: m.id, mediaTipo: regla.tipo, tamano: datos.length };
  });

  app.post("/anuncios", guardias, async (request, reply) => {
    const r = await leerAnuncio(request.body);
    if ("error" in r) return reply.code(400).send({ error: r.error });
    const a = await prisma.anuncio.create({ data: r.datos! });
    await auditar(request, "CREAR_ANUNCIO", a.id, { titulo: a.titulo, dirigidoA: a.dirigidoA });
    return a;
  });

  app.put("/anuncios/:id", guardias, async (request, reply) => {
    const { id } = request.params as { id: string };
    const r = await leerAnuncio(request.body);
    if ("error" in r) return reply.code(400).send({ error: r.error });
    const a = await prisma.anuncio.update({ where: { id }, data: r.datos! }).catch(() => null);
    if (!a) return reply.code(404).send({ error: "Anuncio no encontrado" });
    return a;
  });

  app.delete("/anuncios/:id", guardias, async (request) => {
    const id = (request.params as { id: string }).id;
    const a = await prisma.anuncio.findUnique({ where: { id }, select: { mediaId: true } });
    await prisma.anuncio.deleteMany({ where: { id } });
    // El archivo se borra si ningún otro anuncio lo usa.
    if (a?.mediaId && !(await prisma.anuncio.count({ where: { mediaId: a.mediaId } }))) {
      await prisma.anuncioMedia.deleteMany({ where: { id: a.mediaId } });
    }
    return { ok: true };
  });

  // ---------- CRM: notas y etiquetas ----------
  app.get("/clientes/:id/notas", guardias, async (request) => {
    const { id } = request.params as { id: string };
    return prisma.notaCliente.findMany({ where: { empresaId: id }, orderBy: { creadoEn: "desc" }, take: 200 });
  });

  app.post("/clientes/:id/notas", guardias, async (request, reply) => {
    const { id } = request.params as { id: string };
    const b = (request.body ?? {}) as { texto?: string; recordarEn?: string | null };
    const texto = String(b.texto ?? "").trim().slice(0, 2000);
    if (!texto) return reply.code(400).send({ error: "Escribe la nota" });
    if (!(await prisma.empresa.findUnique({ where: { id }, select: { id: true } }))) return reply.code(404).send({ error: "Cliente no encontrado" });
    const recordarEn = b.recordarEn ? new Date(`${String(b.recordarEn).slice(0, 10)}T08:00:00-05:00`) : null;
    if (recordarEn && isNaN(+recordarEn)) return reply.code(400).send({ error: "Fecha no válida" });
    return prisma.notaCliente.create({ data: { empresaId: id, texto, recordarEn, autorId: request.user.usuarioId } });
  });

  app.patch("/notas/:notaId", guardias, async (request, reply) => {
    const { notaId } = request.params as { notaId: string };
    const { hecho } = (request.body ?? {}) as { hecho?: boolean };
    const r = await prisma.notaCliente.updateMany({ where: { id: notaId }, data: { hecho: !!hecho } });
    if (r.count === 0) return reply.code(404).send({ error: "Nota no encontrada" });
    return { ok: true };
  });

  app.delete("/notas/:notaId", guardias, async (request) => {
    await prisma.notaCliente.deleteMany({ where: { id: (request.params as { notaId: string }).notaId } });
    return { ok: true };
  });

  app.put("/clientes/:id/etiquetas", guardias, async (request, reply) => {
    const { id } = request.params as { id: string };
    const lista = (request.body as any)?.etiquetas;
    if (!Array.isArray(lista)) return reply.code(400).send({ error: "Etiquetas no válidas" });
    const etiquetas = [...new Set(lista.map((t: unknown) => String(t).trim().slice(0, 30)).filter(Boolean))].slice(0, 15);
    const r = await prisma.empresa.updateMany({ where: { id }, data: { etiquetas } });
    if (r.count === 0) return reply.code(404).send({ error: "Cliente no encontrado" });
    return { etiquetas };
  });

  app.get("/etiquetas", guardias, async () => {
    const filas = await prisma.empresa.findMany({ where: { etiquetas: { isEmpty: false } }, select: { etiquetas: true } });
    const conteo = new Map<string, number>();
    for (const f of filas) for (const t of f.etiquetas) conteo.set(t, (conteo.get(t) ?? 0) + 1);
    return [...conteo.entries()].map(([etiqueta, clientes]) => ({ etiqueta, clientes })).sort((a, b) => b.clientes - a.clientes);
  });

  // ---------- Reporte mensual para el contador ----------
  app.get("/reporte-contable", guardias, async (request, reply) => {
    const mes = String((request.query as any)?.mes ?? "");
    if (!/^\d{4}-\d{2}$/.test(mes)) return reply.code(400).send({ error: "Mes no válido (AAAA-MM)" });
    const [a, m] = mes.split("-").map(Number);
    const inicio = new Date(Date.UTC(a, m - 1, 1, 5));
    const fin = new Date(Date.UTC(a, m, 1, 5));
    const propias = await empresasPropias();
    const emisor = await negocioCentrala().catch(() => null);
    const pagos = await prisma.pago.findMany({
      where: { estado: "COMPLETADO", fechaPago: { gte: inicio, lt: fin } },
      orderBy: { fechaPago: "asc" },
    });
    const ids = [...new Set(pagos.flatMap((p) => (p.empresaId ? [p.empresaId] : [])))];
    const [empresas, solicitudes] = await Promise.all([
      prisma.empresa.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true } }),
      prisma.solicitudFacturacion.findMany({ where: { empresaId: { in: ids } }, select: { empresaId: true, razonSocial: true, numeroDocumento: true, digitoVerificacion: true } }),
    ]);
    const nombre = new Map(empresas.map((e) => [e.id, e.nombre]));
    const sol = new Map(solicitudes.map((s) => [s.empresaId, s]));
    // Facturas emitidas por CENTRALA por esos cobros.
    const ventas = await prisma.venta.findMany({
      where: { clienteUuid: { in: pagos.map((p) => `pago-${p.id}`) } },
      select: { id: true, clienteUuid: true },
    });
    const ventaDePago = new Map(ventas.map((v) => [v.clienteUuid.slice(5), v.id]));
    const comprobantes = await prisma.comprobanteElectronico.findMany({
      where: { ventaId: { in: ventas.map((v) => v.id) }, tipo: "FACTURA" },
      orderBy: { creadoEn: "desc" },
    });
    const facturaDeVenta = new Map<string, (typeof comprobantes)[number]>();
    for (const c of comprobantes) if (!facturaDeVenta.has(c.ventaId)) facturaDeVenta.set(c.ventaId, c);

    const cobros = pagos
      .filter((p) => !(p.empresaId && propias.has(p.empresaId)))
      .map((p) => {
        const datos = p.datosRegistro ? (() => { try { return JSON.parse(p.datosRegistro!); } catch { return {}; } })() : {};
        const bruto = Number(p.monto);
        const esWompi = !/^manual/i.test(p.metodoPago);
        // Tarifa publicada de Wompi: 2,65% + $700 + IVA (estimada; la real sale en su liquidación).
        const comision = esWompi ? Math.round((bruto * 0.0265 + 700) * 1.19) : 0;
        const esPaqueteFe = p.tipoPlan === "FACTURACION_ELECTRONICA" || datos.tipoCompra === "FACTURACION_ELECTRONICA";
        const base = esPaqueteFe ? Math.round(bruto / 1.19) : bruto;
        const f = facturaDeVenta.get(ventaDePago.get(p.id) ?? "");
        const s = p.empresaId ? sol.get(p.empresaId) : undefined;
        return {
          fecha: p.fechaPago,
          cliente: s?.razonSocial || (p.empresaId ? nombre.get(p.empresaId) : null) || datos.empresaNombre || "(registro)",
          nit: s?.numeroDocumento ? `${s.numeroDocumento}${s.digitoVerificacion ? `-${s.digitoVerificacion}` : ""}` : "Consumidor final",
          concepto:
            esPaqueteFe ? "Paquete facturación electrónica" : p.tipoPlan === "USUARIOS_ADICIONALES" ? "Usuarios adicionales" : `Suscripción ${NOMBRE_PLAN[p.tipoPlan] ?? p.tipoPlan}`,
          tratamientoIva: esPaqueteFe ? "Gravado 19%" : "Excluido (art. 476 num. 21 ET)",
          base,
          iva: bruto - base,
          total: bruto,
          descuentoCupon: p.descuentoCupon != null ? Number(p.descuentoCupon) : 0,
          cupon: p.cuponCodigo ?? "",
          medio: p.metodoPago,
          referencia: p.referenciaPago,
          transaccion: p.transaccionId ?? "",
          comisionWompiEstimada: comision,
          netoEstimado: bruto - comision,
          factura: f?.numero ?? (f ? f.estado : "Sin factura"),
          cufe: f?.cufe ?? "",
        };
      });
    const tot = (k: keyof (typeof cobros)[number]) => cobros.reduce((acc, c) => acc + (Number(c[k]) || 0), 0);
    return {
      mes,
      emisor: emisor?.nombre ?? null,
      cobros,
      resumen: {
        cobros: cobros.length,
        totalCobrado: tot("total"),
        baseExcluida: cobros.filter((c) => c.tratamientoIva.startsWith("Excluido")).reduce((acc, c) => acc + c.base, 0),
        baseGravada: cobros.filter((c) => c.tratamientoIva.startsWith("Gravado")).reduce((acc, c) => acc + c.base, 0),
        ivaGenerado: tot("iva"),
        descuentosCupones: tot("descuentoCupon"),
        comisionesWompiEstimadas: tot("comisionWompiEstimada"),
        netoEstimado: tot("netoEstimado"),
        sinFactura: cobros.filter((c) => c.factura === "Sin factura" || c.factura === "ERROR").length,
      },
    };
  });

  // ---------- Ajustes ----------
  const leerAjustes = async () => ({
    recordatoriosAuto: (await leerAjuste("recordatorios_auto")) !== "off",
    correoAvisos: (await leerAjuste("correo_avisos")) || CORREO_DUENO,
    diasGracia: await leerDiasGracia(),
  });

  app.get("/ajustes", guardias, leerAjustes);

  app.put("/ajustes", guardias, async (request, reply) => {
    const b = (request.body ?? {}) as { recordatoriosAuto?: boolean; correoAvisos?: string; diasGracia?: number };
    if (b.diasGracia !== undefined) {
      const d = Number(b.diasGracia);
      if (!Number.isInteger(d) || d < 0 || d > 15) return reply.code(400).send({ error: "Los días de gracia van de 0 a 15" });
      await guardarAjuste("dias_gracia", String(d));
      olvidarDiasGracia();
      await auditar(request, "CAMBIAR_DIAS_GRACIA", "plataforma", { dias: d });
    }
    if (b.recordatoriosAuto !== undefined) await guardarAjuste("recordatorios_auto", b.recordatoriosAuto ? "on" : "off");
    if (b.correoAvisos !== undefined) {
      const correo = String(b.correoAvisos).trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo) || correo.length > 200) return reply.code(400).send({ error: "Ese correo no es válido" });
      await guardarAjuste("correo_avisos", correo);
      await auditar(request, "CAMBIAR_CORREO_AVISOS", "plataforma", { correo });
    }
    return leerAjustes();
  });

  // Aviso de prueba: para comprobar correo, notificación push, aviso en pantalla y sonido.
  app.post("/avisos/prueba", guardias, async () => {
    await avisarDueno({
      tipo: "PRUEBA",
      titulo: "🔔 Aviso de prueba de CENTRALA",
      cuerpo: "Si ves esto (y escuchaste el sonido), los avisos de soporte te están llegando bien.",
      url: "#/centrala-admin/soporte",
      etiqueta: "prueba",
      correo: true,
    });
    return { ok: true, correo: (await leerAjuste("correo_avisos")) || CORREO_DUENO };
  });

  app.post("/recordatorios/revisar", guardias, async () => ({ enviados: await revisarRecordatorios() }));
}
