import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, ArrowRightLeft, BookOpen, CheckCircle2, Download, Info, Plus, RefreshCw, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { usePermiso } from "../lib/store";
import { mensajeError } from "../lib/errores";
import { Esqueleto, Vacio } from "../components/Estados";
import { avisar, confirmar } from "../lib/dialogo";
import { notif } from "../lib/notificationService";
import { exportarLibroExcel } from "../lib/export";

// Contabilidad automática: CENTRALA arma los asientos con cada venta, gasto,
// compra, abono y cierre de caja. Aquí se ven los libros y los estados.

type Tipo = "ACTIVO" | "PASIVO" | "PATRIMONIO" | "INGRESO" | "GASTO";
interface CuentaInforme {
  id: string;
  codigo: string;
  nombre: string;
  tipo: Tipo;
  anterior: number;
  debe: number;
  haber: number;
  final: number;
}
interface Informe {
  desde: string;
  hasta: string;
  grupos: Record<string, string>;
  cuentas: CuentaInforme[];
}
interface Cuenta {
  id: string;
  codigo: string;
  nombre: string;
  tipo: Tipo;
  activa: boolean;
  sistema: boolean;
}
interface Linea {
  id: string;
  debe: string | number;
  haber: string | number;
  descripcion: string | null;
  cuenta: { codigo: string; nombre: string };
}
interface Asiento {
  id: string;
  fecha: string;
  descripcion: string;
  referencia: string | null;
  origen: string | null;
  totalDebe: string | number;
  lineas: Linea[];
}
interface Estado {
  desde: string | null;
  asientos: number;
  sinCuenta: { cantidad: number; valor: number };
}

type Pestana = "resumen" | "diario" | "mayor" | "prueba" | "resultados" | "balance" | "cuentas";

const pesos = (n: number) => `${n < 0 ? "-" : ""}$${Math.round(Math.abs(n)).toLocaleString("es-CO")}`;
const hoyCO = () => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
const fechaCorta = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T12:00:00-05:00` : iso).toLocaleDateString("es-CO", { day: "2-digit", month: "short", year: "numeric", timeZone: "America/Bogota" });
const naturaleza = (tipo: Tipo, debe: number, haber: number) => (tipo === "ACTIVO" || tipo === "GASTO" ? debe - haber : haber - debe);

const ORIGENES: Record<string, string> = {
  VENTA: "Venta",
  DEVOLUCION: "Devolución",
  GASTO: "Gasto",
  COMPRA: "Compra",
  ABONO: "Abono",
  CREDITO_MANUAL: "Crédito",
  PAGO_CREDITO_MANUAL: "Pago crédito",
  CIERRE_CAJA: "Cierre de caja",
  SALDO_BANCO: "Saldo inicial",
  SALDO_INVENTARIO: "Inventario inicial",
  CONCILIACION: "Conciliación",
  MOVIMIENTO_BANCO: "Banco",
  MANUAL: "Ajuste manual",
};

function rangoPreset(p: "mes" | "anterior" | "anio") {
  const hoy = hoyCO();
  const [y, m] = hoy.split("-").map(Number);
  if (p === "mes") return { desde: `${hoy.slice(0, 7)}-01`, hasta: hoy };
  if (p === "anio") return { desde: `${y}-01-01`, hasta: hoy };
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  const ultimo = new Date(Date.UTC(py, pm, 0)).getUTCDate();
  const mm = String(pm).padStart(2, "0");
  return { desde: `${py}-${mm}-01`, hasta: `${py}-${mm}-${ultimo}` };
}

// ---------- Estados financieros calculados del informe ----------

type Renglon = { tipo: "grupo" | "cuenta" | "sub" | "total"; texto: string; codigo?: string; valor: number; cuentaId?: string };

function estadoResultados(inf: Informe) {
  const periodo = (c: CuentaInforme) => naturaleza(c.tipo, c.debe, c.haber);
  const de = (pref: string) => inf.cuentas.filter((c) => c.codigo.startsWith(pref) && periodo(c) !== 0);
  const suma = (l: CuentaInforme[]) => l.reduce((s, c) => s + periodo(c), 0);
  const filas: Renglon[] = [];
  const bloque = (titulo: string, cuentas: CuentaInforme[]) => {
    filas.push({ tipo: "grupo", texto: titulo, valor: suma(cuentas) });
    cuentas.forEach((c) => filas.push({ tipo: "cuenta", texto: c.nombre, codigo: c.codigo, valor: periodo(c), cuentaId: c.id }));
  };
  const ing = de("41");
  const costo = de("6");
  const adm = de("51");
  const ven = de("52");
  const noOpI = de("42");
  const noOpG = de("53");
  const otrosG = inf.cuentas.filter((c) => c.codigo.startsWith("5") && !/^5[123]/.test(c.codigo) && periodo(c) !== 0);
  const ventasNetas = suma(ing);
  const bruta = ventasNetas - suma(costo);
  const operacional = bruta - suma(adm) - suma(ven) - suma(otrosG);
  const neta = operacional + suma(noOpI) - suma(noOpG);
  bloque("Ingresos por ventas (netos de devoluciones)", ing);
  bloque("Costo de ventas", costo);
  filas.push({ tipo: "sub", texto: "Utilidad bruta", valor: bruta });
  bloque("Gastos de administración", adm);
  if (ven.length) bloque("Gastos de ventas", ven);
  if (otrosG.length) bloque("Otros gastos operacionales", otrosG);
  filas.push({ tipo: "sub", texto: "Utilidad operacional", valor: operacional });
  if (noOpI.length) bloque("Ingresos no operacionales", noOpI);
  if (noOpG.length) bloque("Gastos no operacionales (bancarios, comisiones, 4x1000)", noOpG);
  filas.push({ tipo: "total", texto: neta >= 0 ? "Utilidad del periodo" : "Pérdida del periodo", valor: neta });
  return { filas, ventasNetas, costo: suma(costo), gastos: suma(adm) + suma(ven) + suma(otrosG) + suma(noOpG), otrosIngresos: suma(noOpI), neta };
}

function balanceGeneral(inf: Informe) {
  const conSaldo = inf.cuentas.filter((c) => c.final !== 0);
  const clase = (k: string) => conSaldo.filter((c) => c.codigo.startsWith(k));
  const suma = (l: CuentaInforme[]) => l.reduce((s, c) => s + c.final, 0);
  const resultados = suma(clase("4")) - suma(clase("5")) - suma(clase("6"));
  const filas: Renglon[] = [];
  const seccion = (k: string, titulo: string, extra?: Renglon) => {
    const cuentas = clase(k);
    const total = suma(cuentas) + (extra?.valor ?? 0);
    filas.push({ tipo: "grupo", texto: titulo, valor: total });
    const grupos = [...new Set(cuentas.map((c) => c.codigo.slice(0, 2)))].sort();
    for (const g of grupos) {
      const delGrupo = cuentas.filter((c) => c.codigo.startsWith(g));
      filas.push({ tipo: "sub", texto: inf.grupos[g] ?? `Grupo ${g}`, valor: suma(delGrupo) });
      delGrupo.forEach((c) => filas.push({ tipo: "cuenta", texto: c.nombre, codigo: c.codigo, valor: c.final, cuentaId: c.id }));
    }
    if (extra) filas.push(extra);
    return total;
  };
  const activo = seccion("1", "Activo");
  const pasivo = seccion("2", "Pasivo");
  const patrimonio = seccion("3", "Patrimonio", { tipo: "cuenta", texto: resultados >= 0 ? "Utilidades del ejercicio" : "Pérdidas del ejercicio", codigo: "3605", valor: resultados });
  filas.push({ tipo: "total", texto: "Pasivo + patrimonio", valor: pasivo + patrimonio });
  return { filas, activo, pasivo, patrimonio, cuadra: Math.abs(activo - pasivo - patrimonio) < 1 };
}

// ---------- Pantalla ----------

export default function Contabilidad() {
  const navigate = useNavigate();
  const puedeVer = usePermiso("contabilidad.ver");
  const puedeAdministrar = usePermiso("contabilidad.administrar");
  const [pestana, setPestana] = useState<Pestana>("resumen");
  const [preset, setPreset] = useState<"mes" | "anterior" | "anio" | "otro">("mes");
  const [rango, setRango] = useState(rangoPreset("mes"));
  const [estado, setEstado] = useState<Estado | null>(null);
  const [informe, setInforme] = useState<Informe | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mayorCuenta, setMayorCuenta] = useState<string>("");

  const cargarEstado = useCallback(() => {
    api.get("/contabilidad/estado").then(({ data }) => setEstado(data)).catch(() => {});
  }, []);

  const cargarInforme = useCallback(async () => {
    setCargando(true);
    setError(null);
    try {
      const { data } = await api.get("/contabilidad/informe", { params: rango });
      setInforme(data);
    } catch (e) {
      setError(mensajeError(e, "No se pudo cargar la contabilidad"));
    } finally {
      setCargando(false);
    }
  }, [rango]);

  useEffect(() => {
    if (puedeVer) cargarEstado();
  }, [puedeVer, cargarEstado]);
  useEffect(() => {
    if (puedeVer) cargarInforme();
  }, [puedeVer, cargarInforme]);

  const er = useMemo(() => (informe ? estadoResultados(informe) : null), [informe]);
  const bg = useMemo(() => (informe ? balanceGeneral(informe) : null), [informe]);

  if (!puedeVer) return <div style={{ padding: 20 }}>No tienes permiso para ver la contabilidad.</div>;

  const elegirPreset = (p: "mes" | "anterior" | "anio") => {
    setPreset(p);
    setRango(rangoPreset(p));
  };

  const verMayor = (cuentaId?: string) => {
    if (!cuentaId) return;
    setMayorCuenta(cuentaId);
    setPestana("mayor");
  };

  const traerAnteriores = async () => {
    const ok = await confirmar(
      "CENTRALA va a armar la contabilidad desde el 1 de enero de este año con las ventas, gastos y compras que ya tienes registradas. Puede tardar un momento.",
      { titulo: "Traer meses anteriores", textoSi: "Sí, traer desde enero" },
    );
    if (!ok) return;
    try {
      await api.patch("/contabilidad/desde", { fecha: `${hoyCO().slice(0, 4)}-01-01` });
      notif.exito("Contabilidad actualizada", 4000, "Se trajeron los meses anteriores");
      cargarEstado();
      cargarInforme();
    } catch (e) {
      avisar(mensajeError(e));
    }
  };

  const exportar = async () => {
    if (!informe || !er || !bg) return;
    const encabezado = [[`Periodo: ${informe.desde} a ${informe.hasta}`], []];
    const prueba = [
      ...encabezado,
      ["Código", "Cuenta", "Saldo anterior", "Débitos", "Créditos", "Saldo final"],
      ...informe.cuentas.map((c) => [c.codigo, c.nombre, c.anterior, c.debe, c.haber, c.final]),
      ["", "Totales", "", informe.cuentas.reduce((s, c) => s + c.debe, 0), informe.cuentas.reduce((s, c) => s + c.haber, 0), ""],
    ];
    const aFilas = (rs: Renglon[]) => rs.map((r) => [r.codigo ?? "", r.tipo === "cuenta" ? `   ${r.texto}` : r.texto.toUpperCase(), Math.round(r.valor)]);
    let diario: (string | number)[][] = [["Fecha", "Asiento", "Origen", "Código", "Cuenta", "Detalle", "Débito", "Crédito"]];
    try {
      for (let pagina = 1; pagina <= 40; pagina++) {
        const { data } = await api.get("/contabilidad/asientos", { params: { ...rango, pagina } });
        for (const a of data.asientos as Asiento[]) {
          for (const l of a.lineas) {
            diario.push([a.fecha.slice(0, 10), a.descripcion, ORIGENES[a.origen ?? "MANUAL"] ?? a.origen ?? "", l.cuenta.codigo, l.cuenta.nombre, l.descripcion ?? "", Number(l.debe), Number(l.haber)]);
          }
        }
        if (pagina >= data.paginas) break;
      }
    } catch {
      diario = [["No se pudo traer el libro diario"]];
    }
    await exportarLibroExcel(`contabilidad_${informe.desde}_${informe.hasta}`, [
      { nombre: "Estado de resultados", filas: [...encabezado, ["Código", "Concepto", "Valor"], ...aFilas(er.filas)], anchos: [10, 48, 16] },
      { nombre: "Balance general", filas: [[`Corte: ${informe.hasta}`], [], ["Código", "Concepto", "Valor"], ...aFilas(bg.filas)], anchos: [10, 48, 16] },
      { nombre: "Balance de prueba", filas: prueba, anchos: [12, 42, 16, 16, 16, 16] },
      { nombre: "Libro diario", filas: diario, anchos: [12, 40, 14, 10, 34, 24, 14, 14] },
    ]);
  };

  const disponible = informe?.cuentas.filter((c) => c.codigo.startsWith("11")).reduce((s, c) => s + c.final, 0) ?? 0;
  const saldoDe = (pref: string) => informe?.cuentas.filter((c) => c.codigo.startsWith(pref)).reduce((s, c) => s + c.final, 0) ?? 0;

  return (
    <div className="ct">
      <div className="ct-cabeza">
        <div>
          <h2>Contabilidad</h2>
          <p>CENTRALA hace los asientos solo con cada venta, gasto, compra, abono y cierre de caja.</p>
        </div>
        <div className="ct-acciones">
          <div className="ct-periodo" role="group" aria-label="Periodo">
            <button type="button" className={preset === "mes" ? "ct-t activo" : "ct-t"} onClick={() => elegirPreset("mes")}>Este mes</button>
            <button type="button" className={preset === "anterior" ? "ct-t activo" : "ct-t"} onClick={() => elegirPreset("anterior")}>Mes anterior</button>
            <button type="button" className={preset === "anio" ? "ct-t activo" : "ct-t"} onClick={() => elegirPreset("anio")}>Este año</button>
            <input type="date" value={rango.desde} max={rango.hasta} onChange={(e) => { setPreset("otro"); setRango((r) => ({ ...r, desde: e.target.value })); }} aria-label="Desde" />
            <input type="date" value={rango.hasta} min={rango.desde} onChange={(e) => { setPreset("otro"); setRango((r) => ({ ...r, hasta: e.target.value })); }} aria-label="Hasta" />
          </div>
          <button type="button" className="secondary" onClick={exportar} disabled={!informe}>
            <Download size={16} style={{ marginRight: 6 }} /> Excel
          </button>
        </div>
      </div>

      {estado?.desde && (
        <div className="ct-aviso info">
          <Info size={18} />
          <div>
            Llevando la contabilidad desde el <b>{fechaCorta(estado.desde)}</b>. Lo anterior a esa fecha no está en los libros.
          </div>
          {puedeAdministrar && estado.desde > `${hoyCO().slice(0, 4)}-01-01` && (
            <div className="ct-aviso-accion">
              <button type="button" className="secondary" onClick={traerAnteriores}>Traer meses anteriores</button>
            </div>
          )}
        </div>
      )}
      {estado && estado.sinCuenta.cantidad > 0 && (
        <div className="ct-aviso alerta">
          <AlertTriangle size={18} />
          <div>
            <b>{estado.sinCuenta.cantidad} movimiento(s) por tarjeta o transferencia</b> no dicen de qué cuenta bancaria son.
            Al conciliar, CENTRALA los ubica solo en la cuenta correcta.
          </div>
          <div className="ct-aviso-accion">
            <button type="button" onClick={() => navigate("/conciliacion")}>Ir a conciliación</button>
          </div>
        </div>
      )}

      <div className="ct-tabs" role="tablist">
        {(
          [
            ["resumen", "Resumen"],
            ["resultados", "Estado de resultados"],
            ["balance", "Balance general"],
            ["prueba", "Balance de prueba"],
            ["diario", "Libro diario"],
            ["mayor", "Libro mayor"],
            ["cuentas", "Plan de cuentas"],
          ] as [Pestana, string][]
        ).map(([id, t]) => (
          <button key={id} type="button" role="tab" aria-selected={pestana === id} className={pestana === id ? "ct-t activo" : "ct-t"} onClick={() => setPestana(id)}>
            {t}
          </button>
        ))}
      </div>

      {error && <div className="ct-aviso alerta"><AlertTriangle size={18} /> {error}</div>}

      {pestana === "resumen" && (
        cargando && !informe ? <Esqueleto variante="tarjetas" /> : informe && er && (
          <>
            <div className="ct-kpis">
              <div className="ct-kpi"><span>Ventas netas</span><strong>{pesos(er.ventasNetas)}</strong><small>sin IVA, menos devoluciones</small></div>
              <div className="ct-kpi"><span>Costo de ventas</span><strong>{pesos(er.costo)}</strong><small>lo que costó lo vendido</small></div>
              <div className="ct-kpi"><span>Gastos</span><strong>{pesos(er.gastos)}</strong><small>arriendo, nómina, bancos…</small></div>
              <div className="ct-kpi destacado"><span>{er.neta >= 0 ? "Utilidad" : "Pérdida"}</span><strong>{pesos(er.neta)}</strong><small>del periodo</small></div>
            </div>
            <div className="ct-kpis">
              <div className="ct-kpi"><span>Caja y bancos</span><strong>{pesos(disponible)}</strong><small>al {fechaCorta(informe.hasta)}</small></div>
              <div className="ct-kpi"><span>Te deben (cartera)</span><strong>{pesos(saldoDe("13") - saldoDe("1355"))}</strong><small>ventas a crédito</small></div>
              <div className="ct-kpi"><span>Inventario</span><strong>{pesos(saldoDe("14"))}</strong><small>a costo</small></div>
              <div className="ct-kpi"><span>Debes a proveedores</span><strong>{pesos(saldoDe("22"))}</strong><small>compras registradas</small></div>
              <div className="ct-kpi"><span>IVA por pagar</span><strong>{pesos(saldoDe("24"))}</strong><small>de las ventas</small></div>
            </div>
            {bg && (
              <div className={`ct-aviso ${bg.cuadra ? "ok" : "alerta"}`}>
                {bg.cuadra ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
                <div>
                  {bg.cuadra
                    ? "Los libros cuadran: activo = pasivo + patrimonio, y cada asiento suma igual en el débito y el crédito."
                    : "El balance no cuadra. Revisa los asientos de ajuste hechos a mano."}
                </div>
              </div>
            )}
            <div className="ct-aviso info">
              <ArrowRightLeft size={18} />
              <div>
                <b>Conciliación bancaria:</b> carga el extracto de tu banco o el reporte de tu datáfono y CENTRALA lo cruza solo con estos libros.
              </div>
              <div className="ct-aviso-accion">
                <button type="button" onClick={() => navigate("/conciliacion")}>Conciliar</button>
              </div>
            </div>
          </>
        )
      )}

      {pestana === "resultados" && (
        cargando && !informe ? <Esqueleto /> : er && informe && (
          <TablaEstado titulo={`Del ${fechaCorta(informe.desde)} al ${fechaCorta(informe.hasta)}`} filas={er.filas} alClic={verMayor} />
        )
      )}

      {pestana === "balance" && (
        cargando && !informe ? <Esqueleto /> : bg && informe && (
          <>
            <TablaEstado
              titulo={`Corte al ${fechaCorta(informe.hasta)}`}
              filas={bg.filas}
              alClic={verMayor}
              pie={
                <span className={bg.cuadra ? "pos-num" : "neg-num"}>
                  Activo {pesos(bg.activo)} · Pasivo + patrimonio {pesos(bg.pasivo + bg.patrimonio)} {bg.cuadra ? "✓ cuadra" : "✗ no cuadra"}
                </span>
              }
            />
          </>
        )
      )}

      {pestana === "prueba" && (cargando && !informe ? <Esqueleto /> : informe && <BalancePrueba informe={informe} alClic={verMayor} />)}

      {pestana === "diario" && <LibroDiario rango={rango} puedeAdministrar={puedeAdministrar} alCambiar={() => { cargarInforme(); cargarEstado(); }} />}

      {pestana === "mayor" && <LibroMayor rango={rango} cuentaId={mayorCuenta} setCuentaId={setMayorCuenta} />}

      {pestana === "cuentas" && <PlanCuentas puedeAdministrar={puedeAdministrar} alClic={verMayor} />}
    </div>
  );
}

function TablaEstado({ titulo, filas, alClic, pie }: { titulo: string; filas: Renglon[]; alClic: (id?: string) => void; pie?: React.ReactNode }) {
  if (!filas.some((f) => f.tipo === "cuenta"))
    return <Vacio icono="vacio" titulo="Todavía no hay movimientos en este periodo" texto="Cuando vendas, registres gastos o compras, aparecen aquí solos." />;
  return (
    <div className="ct-tabla-caja">
      <div className="ct-tabla-scroll">
        <table className="ct-tabla">
          <thead>
            <tr>
              <th style={{ width: 90 }}>Código</th>
              <th>{titulo}</th>
              <th className="num">Valor</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((f, i) => (
              <tr key={i} className={`${f.tipo === "grupo" ? "grupo" : f.tipo === "sub" ? "sub" : f.tipo === "total" ? "total" : ""} ${f.cuentaId ? "clic" : ""}`} onClick={() => alClic(f.cuentaId)}>
                <td className="cod">{f.codigo ?? ""}</td>
                <td className={f.tipo === "cuenta" ? "indent" : ""}>{f.texto}</td>
                <td className={`num ${f.tipo === "total" ? (f.valor >= 0 ? "pos-num" : "neg-num") : ""}`}>{pesos(f.valor)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pie && <div className="ct-pie">{pie}<span>Toca una cuenta para ver su libro mayor</span></div>}
    </div>
  );
}

function BalancePrueba({ informe, alClic }: { informe: Informe; alClic: (id?: string) => void }) {
  const tD = informe.cuentas.reduce((s, c) => s + c.debe, 0);
  const tH = informe.cuentas.reduce((s, c) => s + c.haber, 0);
  if (!informe.cuentas.length) return <Vacio icono="vacio" titulo="Sin movimientos" texto="No hay asientos en este periodo." />;
  return (
    <div className="ct-tabla-caja">
      <div className="ct-tabla-scroll">
        <table className="ct-tabla">
          <thead>
            <tr>
              <th>Código</th>
              <th>Cuenta</th>
              <th className="num">Saldo anterior</th>
              <th className="num">Débitos</th>
              <th className="num">Créditos</th>
              <th className="num">Saldo final</th>
            </tr>
          </thead>
          <tbody>
            {informe.cuentas.map((c) => (
              <tr key={c.id} className="clic" onClick={() => alClic(c.id)}>
                <td className="cod">{c.codigo}</td>
                <td>{c.nombre}</td>
                <td className="num">{pesos(c.anterior)}</td>
                <td className="num">{pesos(c.debe)}</td>
                <td className="num">{pesos(c.haber)}</td>
                <td className="num"><b>{pesos(c.final)}</b></td>
              </tr>
            ))}
            <tr className="total">
              <td />
              <td>Sumas iguales</td>
              <td />
              <td className="num">{pesos(tD)}</td>
              <td className="num">{pesos(tH)}</td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      <div className="ct-pie">
        <span className={Math.abs(tD - tH) < 1 ? "pos-num" : "neg-num"}>{Math.abs(tD - tH) < 1 ? "✓ Débitos y créditos suman igual" : `✗ Diferencia de ${pesos(tD - tH)}`}</span>
        <span>Saldos según la naturaleza de cada cuenta</span>
      </div>
    </div>
  );
}

function LibroDiario({ rango, puedeAdministrar, alCambiar }: { rango: { desde: string; hasta: string }; puedeAdministrar: boolean; alCambiar: () => void }) {
  const [datos, setDatos] = useState<{ total: number; paginas: number; asientos: Asiento[] } | null>(null);
  const [pagina, setPagina] = useState(1);
  const [origen, setOrigen] = useState("");
  const [buscar, setBuscar] = useState("");
  const [abierto, setAbierto] = useState<string | null>(null);
  const [nuevo, setNuevo] = useState(false);

  const cargar = useCallback(() => {
    api
      .get("/contabilidad/asientos", { params: { ...rango, pagina, origen: origen || undefined, buscar: buscar || undefined } })
      .then(({ data }) => setDatos(data))
      .catch((e) => avisar(mensajeError(e)));
  }, [rango, pagina, origen, buscar]);

  useEffect(() => {
    const t = setTimeout(cargar, buscar ? 300 : 0);
    return () => clearTimeout(t);
  }, [cargar, buscar]);
  useEffect(() => setPagina(1), [rango, origen, buscar]);

  const borrar = async (a: Asiento) => {
    if (!(await confirmar(`¿Eliminar el asiento "${a.descripcion}"?`, { titulo: "Eliminar asiento", textoSi: "Eliminar" }))) return;
    try {
      await api.delete(`/contabilidad/asientos/${a.id}`);
      cargar();
      alCambiar();
    } catch (e) {
      avisar(mensajeError(e));
    }
  };

  return (
    <>
      <div className="ct-acciones">
        <input type="search" placeholder="Buscar en el diario…" value={buscar} onChange={(e) => setBuscar(e.target.value)} style={{ maxWidth: 260 }} />
        <select value={origen} onChange={(e) => setOrigen(e.target.value)} style={{ maxWidth: 200 }}>
          <option value="">Todos los orígenes</option>
          {Object.entries(ORIGENES).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
        {puedeAdministrar && (
          <button type="button" onClick={() => setNuevo((v) => !v)} style={{ marginLeft: "auto" }}>
            <Plus size={16} style={{ marginRight: 6 }} /> Asiento de ajuste
          </button>
        )}
      </div>
      {nuevo && <AsientoManual alGuardar={() => { setNuevo(false); cargar(); alCambiar(); }} alCancelar={() => setNuevo(false)} />}
      {!datos ? (
        <Esqueleto />
      ) : datos.asientos.length === 0 ? (
        <Vacio icono="vacio" titulo="No hay asientos en este periodo" texto="Cada venta, gasto o compra crea su asiento solo." />
      ) : (
        <div className="ct-tabla-caja">
          {datos.asientos.map((a) => (
            <div className="ct-asiento" key={a.id}>
              <div className="ct-asiento-cab" onClick={() => setAbierto(abierto === a.id ? null : a.id)}>
                <span className="fecha">{fechaCorta(a.fecha)}</span>
                <span className="desc">{a.descripcion}</span>
                <span className={`ct-origen ${a.origen ?? "MANUAL"}`}>{ORIGENES[a.origen ?? "MANUAL"] ?? a.origen}</span>
                <span className="valor">{pesos(Number(a.totalDebe))}</span>
              </div>
              {abierto === a.id && (
                <div className="ct-tabla-scroll">
                  <table className="ct-tabla">
                    <thead>
                      <tr>
                        <th>Código</th>
                        <th>Cuenta</th>
                        <th className="num">Débito</th>
                        <th className="num">Crédito</th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.lineas.map((l) => (
                        <tr key={l.id}>
                          <td className="cod">{l.cuenta.codigo}</td>
                          <td className={Number(l.haber) > 0 ? "indent" : ""}>
                            {l.cuenta.nombre}
                            {l.descripcion && <small style={{ color: "var(--text-muted)" }}> · {l.descripcion}</small>}
                          </td>
                          <td className="num">{Number(l.debe) ? pesos(Number(l.debe)) : ""}</td>
                          <td className="num">{Number(l.haber) ? pesos(Number(l.haber)) : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {puedeAdministrar && !a.origen && (
                    <div className="ct-pie">
                      <span>Asiento hecho a mano</span>
                      <button type="button" className="secondary" onClick={() => borrar(a)}>
                        <Trash2 size={15} style={{ marginRight: 6 }} /> Eliminar
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
          <div className="ct-pie">
            <span>{datos.total.toLocaleString("es-CO")} asiento(s)</span>
            <span className="ct-acciones">
              <button type="button" className="secondary" disabled={pagina <= 1} onClick={() => setPagina((p) => p - 1)}>Anterior</button>
              <span>Página {pagina} de {datos.paginas}</span>
              <button type="button" className="secondary" disabled={pagina >= datos.paginas} onClick={() => setPagina((p) => p + 1)}>Siguiente</button>
            </span>
          </div>
        </div>
      )}
    </>
  );
}

function AsientoManual({ alGuardar, alCancelar }: { alGuardar: () => void; alCancelar: () => void }) {
  const [cuentas, setCuentas] = useState<Cuenta[]>([]);
  const [fecha, setFecha] = useState(hoyCO());
  const [descripcion, setDescripcion] = useState("");
  const [referencia, setReferencia] = useState("");
  const [lineas, setLineas] = useState([{ cuentaId: "", debe: "", haber: "" }, { cuentaId: "", debe: "", haber: "" }]);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    api.get("/contabilidad/cuentas").then(({ data }) => setCuentas(data.filter((c: Cuenta) => c.activa)));
  }, []);

  const tD = lineas.reduce((s, l) => s + (Number(l.debe) || 0), 0);
  const tH = lineas.reduce((s, l) => s + (Number(l.haber) || 0), 0);
  const cuadra = tD > 0 && Math.abs(tD - tH) < 0.01;
  const cambiar = (i: number, campo: "cuentaId" | "debe" | "haber", v: string) =>
    setLineas((ls) => ls.map((l, j) => (j === i ? { ...l, [campo]: v, ...(campo === "debe" && v ? { haber: "" } : campo === "haber" && v ? { debe: "" } : {}) } : l)));

  const guardar = async () => {
    setGuardando(true);
    try {
      await api.post("/contabilidad/asientos", {
        fecha,
        descripcion,
        referencia: referencia || null,
        lineas: lineas.filter((l) => l.cuentaId).map((l) => ({ cuentaId: l.cuentaId, debe: Number(l.debe) || 0, haber: Number(l.haber) || 0 })),
      });
      notif.exito("Asiento guardado", 3000);
      alGuardar();
    } catch (e) {
      avisar(mensajeError(e));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="ct-form">
      <strong>Asiento de ajuste</strong>
      <div className="ct-form-fila">
        <div>
          <label>Fecha</label>
          <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
        </div>
        <div>
          <label>Descripción</label>
          <input value={descripcion} onChange={(e) => setDescripcion(e.target.value)} placeholder="Ej: Aporte de capital del socio" />
        </div>
        <div>
          <label>Referencia</label>
          <input value={referencia} onChange={(e) => setReferencia(e.target.value)} placeholder="Opcional" />
        </div>
      </div>
      {lineas.map((l, i) => (
        <div className="ct-form-linea" key={i}>
          <select value={l.cuentaId} onChange={(e) => cambiar(i, "cuentaId", e.target.value)}>
            <option value="">Elige la cuenta…</option>
            {cuentas.map((c) => (
              <option key={c.id} value={c.id}>{c.codigo} · {c.nombre}</option>
            ))}
          </select>
          <input type="number" min="0" placeholder="Débito" value={l.debe} onChange={(e) => cambiar(i, "debe", e.target.value)} />
          <input type="number" min="0" placeholder="Crédito" value={l.haber} onChange={(e) => cambiar(i, "haber", e.target.value)} />
          <button type="button" className="ct-icono-btn" disabled={lineas.length <= 2} onClick={() => setLineas((ls) => ls.filter((_, j) => j !== i))} aria-label="Quitar línea">
            <Trash2 size={15} />
          </button>
        </div>
      ))}
      <div className="ct-acciones">
        <button type="button" className="secondary" onClick={() => setLineas((ls) => [...ls, { cuentaId: "", debe: "", haber: "" }])}>
          <Plus size={15} style={{ marginRight: 6 }} /> Línea
        </button>
        <span className={`ct-cuadre ${cuadra ? "pos-num" : "neg-num"}`}>
          Débitos {pesos(tD)} · Créditos {pesos(tH)} {cuadra ? "✓" : "· deben sumar igual"}
        </span>
        <span style={{ marginLeft: "auto" }} className="ct-acciones">
          <button type="button" className="secondary" onClick={alCancelar}>Cancelar</button>
          <button type="button" onClick={guardar} disabled={!cuadra || !descripcion.trim() || guardando}>{guardando ? "Guardando…" : "Guardar asiento"}</button>
        </span>
      </div>
    </div>
  );
}

function LibroMayor({ rango, cuentaId, setCuentaId }: { rango: { desde: string; hasta: string }; cuentaId: string; setCuentaId: (id: string) => void }) {
  const [cuentas, setCuentas] = useState<Cuenta[]>([]);
  const [datos, setDatos] = useState<any>(null);
  const [cargando, setCargando] = useState(false);

  useEffect(() => {
    api.get("/contabilidad/cuentas").then(({ data }) => {
      setCuentas(data);
      if (!cuentaId) {
        const caja = data.find((c: Cuenta) => c.codigo === "110505");
        if (caja) setCuentaId(caja.id);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!cuentaId) return;
    setCargando(true);
    api
      .get("/contabilidad/mayor", { params: { ...rango, cuentaId } })
      .then(({ data }) => setDatos(data))
      .catch((e) => avisar(mensajeError(e)))
      .finally(() => setCargando(false));
  }, [cuentaId, rango]);

  return (
    <>
      <div className="ct-acciones">
        <select value={cuentaId} onChange={(e) => setCuentaId(e.target.value)} style={{ maxWidth: 420 }}>
          <option value="">Elige la cuenta…</option>
          {cuentas.map((c) => (
            <option key={c.id} value={c.id}>{c.codigo} · {c.nombre}</option>
          ))}
        </select>
      </div>
      {cargando && !datos ? (
        <Esqueleto />
      ) : datos ? (
        <div className="ct-tabla-caja">
          <div className="ct-tabla-scroll">
            <table className="ct-tabla">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Detalle</th>
                  <th className="num">Débito</th>
                  <th className="num">Crédito</th>
                  <th className="num">Saldo</th>
                </tr>
              </thead>
              <tbody>
                <tr className="sub">
                  <td />
                  <td>Saldo anterior</td>
                  <td />
                  <td />
                  <td className="num">{pesos(datos.saldoAnterior)}</td>
                </tr>
                {datos.movimientos.map((m: any, i: number) => (
                  <tr key={i}>
                    <td style={{ whiteSpace: "nowrap" }}>{fechaCorta(m.fecha)}</td>
                    <td>
                      {m.descripcion} <span className={`ct-origen ${m.origen ?? "MANUAL"}`}>{ORIGENES[m.origen ?? "MANUAL"] ?? m.origen}</span>
                    </td>
                    <td className="num">{m.debe ? pesos(m.debe) : ""}</td>
                    <td className="num">{m.haber ? pesos(m.haber) : ""}</td>
                    <td className="num">{pesos(m.saldo)}</td>
                  </tr>
                ))}
                <tr className="total">
                  <td />
                  <td>Saldo final</td>
                  <td />
                  <td />
                  <td className="num">{pesos(datos.saldoFinal)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          {datos.recortado && <div className="ct-pie">Se muestran los primeros 3.000 movimientos; elige un periodo más corto.</div>}
        </div>
      ) : (
        <Vacio icono="vacio" titulo="Elige una cuenta" texto="Verás cada movimiento con su saldo." />
      )}
    </>
  );
}

function PlanCuentas({ puedeAdministrar, alClic }: { puedeAdministrar: boolean; alClic: (id?: string) => void }) {
  const [cuentas, setCuentas] = useState<Cuenta[] | null>(null);
  const [form, setForm] = useState({ codigo: "", nombre: "", tipo: "GASTO" as Tipo });

  const cargar = () => api.get("/contabilidad/cuentas").then(({ data }) => setCuentas(data));
  useEffect(() => {
    cargar();
  }, []);

  const crear = async () => {
    try {
      await api.post("/contabilidad/cuentas", form);
      setForm({ codigo: "", nombre: "", tipo: "GASTO" });
      notif.exito("Cuenta creada", 3000);
      cargar();
    } catch (e) {
      avisar(mensajeError(e));
    }
  };

  const TIPOS: Record<Tipo, string> = { ACTIVO: "Activo", PASIVO: "Pasivo", PATRIMONIO: "Patrimonio", INGRESO: "Ingreso", GASTO: "Gasto o costo" };
  if (!cuentas) return <Esqueleto />;
  return (
    <>
      {puedeAdministrar && (
        <div className="ct-form">
          <strong>Nueva cuenta</strong>
          <div className="ct-form-fila">
            <div>
              <label>Código (PUC)</label>
              <input value={form.codigo} onChange={(e) => setForm({ ...form, codigo: e.target.value.replace(/\D/g, "") })} placeholder="Ej: 519530" />
            </div>
            <div>
              <label>Nombre</label>
              <input value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} placeholder="Ej: Útiles y papelería" />
            </div>
            <div>
              <label>Tipo</label>
              <select value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value as Tipo })}>
                {Object.entries(TIPOS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="ct-acciones">
            <button type="button" onClick={crear} disabled={form.codigo.length < 4 || form.nombre.trim().length < 2}>
              <Plus size={15} style={{ marginRight: 6 }} /> Crear cuenta
            </button>
          </div>
        </div>
      )}
      <div className="ct-tabla-caja">
        <div className="ct-tabla-scroll">
          <table className="ct-tabla">
            <thead>
              <tr>
                <th>Código</th>
                <th>Cuenta</th>
                <th>Tipo</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {cuentas.map((c) => (
                <Fragment key={c.id}>
                  <tr className="clic" onClick={() => alClic(c.id)} style={{ opacity: c.activa ? 1 : 0.5 }}>
                    <td className="cod">{c.codigo}</td>
                    <td>{c.nombre}</td>
                    <td>{TIPOS[c.tipo]}</td>
                    <td>{c.sistema ? <span className="ct-origen">CENTRALA</span> : <span className="ct-origen MANUAL">Tuya</span>}</td>
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        <div className="ct-pie">
          <span><BookOpen size={14} style={{ verticalAlign: -2, marginRight: 6 }} />Plan único de cuentas (PUC) simplificado para comercio</span>
          <span><RefreshCw size={14} style={{ verticalAlign: -2, marginRight: 6 }} />Las cuentas de bancos se crean solas desde Cuentas bancarias</span>
        </div>
      </div>
    </>
  );
}
