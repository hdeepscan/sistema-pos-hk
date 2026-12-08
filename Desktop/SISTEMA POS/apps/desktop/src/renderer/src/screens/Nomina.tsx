import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { PARAMETROS_POR_DEFECTO, TIPOS_HORA, type ParametrosNomina, type ResultadoNomina } from "@sistema-pos/shared";
import { api } from "../lib/api";
import { mensajeError } from "../lib/errores";
import { exportarExcelHojas } from "../lib/export";
import { useSesionStore } from "../lib/store";
import { EditorNovedades, pesos, type LineaLiquidacion } from "../components/nomina/EditorNovedades";
import { confirmar } from "../lib/dialogo";
import { Esqueleto } from "../components/Estados";

// Módulo de nómina: liquidaciones (quincena o mes), trabajadores y parámetros del año.

type Pestana = "liquidaciones" | "trabajadores" | "parametros";

interface Periodo {
  id: string;
  nombre: string;
  tipo: "QUINCENAL" | "MENSUAL";
  fechaInicio: string;
  fechaFin: string;
  dias: number;
  estado: "BORRADOR" | "APROBADA" | "PAGADA";
  totalDevengado: number;
  totalDeducido: number;
  totalNeto: number;
  costoEmpresa: number;
  empleados?: number;
  parametros?: ParametrosNomina;
  lineas?: LineaLiquidacion[];
  pagadaEn?: string | null;
}

interface Empleado {
  id: string;
  nombre: string;
  tipoDocumento: string;
  documento: string;
  cargo: string | null;
  fechaIngreso: string;
  fechaRetiro: string | null;
  tipoContrato: string;
  salarioBasico: number;
  auxilioTransporte: "AUTO" | "SI" | "NO";
  periodicidad: "QUINCENAL" | "MENSUAL";
  eps: string | null;
  fondoPension: string | null;
  fondoCesantias: string | null;
  arlClase: number;
  cajaCompensacion: string | null;
  banco: string | null;
  tipoCuenta: string | null;
  numeroCuenta: string | null;
  email: string | null;
  telefono: string | null;
  activo: boolean;
}

const ESTADO: Record<Periodo["estado"], { t: string; c: string }> = {
  BORRADOR: { t: "Borrador", c: "warning" },
  APROBADA: { t: "Aprobada", c: "neutral" },
  PAGADA: { t: "Pagada", c: "success" },
};

const CONTRATOS: Record<string, string> = {
  INDEFINIDO: "Término indefinido",
  FIJO: "Término fijo",
  OBRA_LABOR: "Obra o labor",
  APRENDIZAJE: "Aprendizaje (SENA)",
};

const fecha = (s: string) => new Date(s).toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const isoDia = (d: Date) => d.toISOString().slice(0, 10);

export default function Nomina() {
  const { periodoId } = useParams();
  const navigate = useNavigate();
  const [pestana, setPestana] = useState<Pestana>("liquidaciones");
  const [parametros, setParametros] = useState<(ParametrosNomina & { configurado: boolean }) | null>(null);

  const cargarParametros = useCallback(() => {
    api.get("/nomina/parametros").then(({ data }) => setParametros(data)).catch(() => setParametros(null));
  }, []);
  useEffect(() => cargarParametros(), [cargarParametros]);

  if (periodoId) return <DetalleLiquidacion id={periodoId} onVolver={() => navigate("/nomina")} />;

  return (
    <div className="nom">
      <div className="page-header">
        <div>
          <h2>Nómina</h2>
          <p>Liquida la quincena o el mes de tus trabajadores: salud, pensión, auxilio, horas extra y novedades se calculan solos.</p>
        </div>
      </div>

      {parametros && !parametros.configurado && (
        <p className="fe-aviso fe-aviso-alerta">
          Antes de liquidar, configura el <b>salario mínimo</b> y el <b>auxilio de transporte</b> vigentes en la pestaña Parámetros.{" "}
          <button type="button" className="nom-link" onClick={() => setPestana("parametros")}>
            Ir a Parámetros →
          </button>
        </p>
      )}

      <div className="nom-pestanas">
        {(
          [
            ["liquidaciones", "🧾 Liquidaciones"],
            ["trabajadores", "👥 Trabajadores"],
            ["parametros", "⚙️ Parámetros"],
          ] as [Pestana, string][]
        ).map(([v, t]) => (
          <button key={v} type="button" className={`msj-pestana${pestana === v ? " activa" : ""}`} onClick={() => setPestana(v)}>
            {t}
          </button>
        ))}
      </div>

      {pestana === "liquidaciones" && <Liquidaciones onAbrir={(id) => navigate(`/nomina/${id}`)} />}
      {pestana === "trabajadores" && <Trabajadores parametros={parametros} />}
      {pestana === "parametros" && parametros && <Parametros inicial={parametros} onGuardado={cargarParametros} />}
    </div>
  );
}

// ---------- Liquidaciones ----------

function Liquidaciones({ onAbrir }: { onAbrir: (id: string) => void }) {
  const [lista, setLista] = useState<Periodo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nueva, setNueva] = useState(false);

  const cargar = useCallback(() => {
    api
      .get<Periodo[]>("/nomina/periodos")
      .then(({ data }) => setLista(data))
      .catch((err) => setError(mensajeError(err)));
  }, []);
  useEffect(() => cargar(), [cargar]);

  return (
    <div className="nom-seccion">
      <div className="nom-barra">
        <span className="fe-nota">Cada liquidación toma a los trabajadores activos con esa forma de pago.</span>
        <button type="button" onClick={() => setNueva(true)}>
          + Nueva liquidación
        </button>
      </div>
      {error && <p className="error-text">{error}</p>}
      <div className="card fe-tabla">
        {!lista ? (
          <Esqueleto />
        ) : lista.length === 0 ? (
          <p className="empty-state">Todavía no hay liquidaciones. Registra tus trabajadores y crea la primera.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Liquidación</th>
                <th>Trabajadores</th>
                <th>Devengado</th>
                <th>Deducciones</th>
                <th>Neto a pagar</th>
                <th>Costo empresa</th>
                <th>Estado</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {lista.map((p) => (
                <tr key={p.id}>
                  <td style={{ fontWeight: 600 }}>
                    {p.nombre}
                    <div className="fe-nota">
                      {fecha(p.fechaInicio)} – {fecha(p.fechaFin)}
                    </div>
                  </td>
                  <td>{p.empleados}</td>
                  <td>{pesos(p.totalDevengado)}</td>
                  <td>{pesos(p.totalDeducido)}</td>
                  <td style={{ fontWeight: 700 }}>{pesos(p.totalNeto)}</td>
                  <td>{pesos(p.costoEmpresa)}</td>
                  <td>
                    <span className={`badge ${ESTADO[p.estado].c}`}>{ESTADO[p.estado].t}</span>
                  </td>
                  <td>
                    <button type="button" className="secondary" onClick={() => onAbrir(p.id)}>
                      Abrir
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {nueva && <NuevaLiquidacion onCerrar={() => setNueva(false)} onCreada={(id) => onAbrir(id)} />}
    </div>
  );
}

function NuevaLiquidacion({ onCerrar, onCreada }: { onCerrar: () => void; onCreada: (id: string) => void }) {
  const hoy = new Date();
  const y = hoy.getFullYear();
  const m = hoy.getMonth();
  const opciones = [
    { t: "1ª quincena de este mes", tipo: "QUINCENAL", ini: new Date(Date.UTC(y, m, 1)), fin: new Date(Date.UTC(y, m, 15)) },
    { t: "2ª quincena de este mes", tipo: "QUINCENAL", ini: new Date(Date.UTC(y, m, 16)), fin: new Date(Date.UTC(y, m + 1, 0)) },
    { t: "Mes completo", tipo: "MENSUAL", ini: new Date(Date.UTC(y, m, 1)), fin: new Date(Date.UTC(y, m + 1, 0)) },
  ] as const;
  const [tipo, setTipo] = useState<"QUINCENAL" | "MENSUAL">(hoy.getDate() <= 15 ? "QUINCENAL" : "QUINCENAL");
  const [ini, setIni] = useState(isoDia(hoy.getDate() <= 15 ? opciones[0].ini : opciones[1].ini));
  const [fin, setFin] = useState(isoDia(hoy.getDate() <= 15 ? opciones[0].fin : opciones[1].fin));
  const [creando, setCreando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function crear() {
    setCreando(true);
    setError(null);
    try {
      const { data } = await api.post<{ id: string }>("/nomina/periodos", { tipo, fechaInicio: ini, fechaFin: fin });
      onCreada(data.id);
    } catch (err) {
      setError(mensajeError(err, "No se pudo crear la liquidación"));
    } finally {
      setCreando(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onCerrar}>
      <div className="card" onClick={(e) => e.stopPropagation()}>
        <h4 style={{ marginTop: 0 }}>Nueva liquidación</h4>
        <div className="nom-atajos">
          {opciones.map((o) => (
            <button
              key={o.t}
              type="button"
              className="secondary"
              onClick={() => {
                setTipo(o.tipo);
                setIni(isoDia(o.ini));
                setFin(isoDia(o.fin));
              }}
            >
              {o.t}
            </button>
          ))}
        </div>
        <div className="grid-form">
          <label>
            Forma de pago
            <select value={tipo} onChange={(e) => setTipo(e.target.value as any)}>
              <option value="QUINCENAL">Quincenal (15 días)</option>
              <option value="MENSUAL">Mensual (30 días)</option>
            </select>
          </label>
          <label>
            Desde
            <input type="date" value={ini} onChange={(e) => setIni(e.target.value)} />
          </label>
          <label>
            Hasta
            <input type="date" value={fin} onChange={(e) => setFin(e.target.value)} />
          </label>
        </div>
        <p className="fe-nota">Se cargan los trabajadores activos con pago {tipo === "QUINCENAL" ? "quincenal" : "mensual"}. Si alguno entró o salió en estas fechas, se le liquidan solo sus días.</p>
        {error && <p className="error-text">{error}</p>}
        <div className="toolbar" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="secondary" onClick={onCerrar}>
            Cancelar
          </button>
          <button type="button" disabled={creando} onClick={() => void crear()}>
            {creando ? "Calculando..." : "Crear y calcular"}
          </button>
        </div>
      </div>
    </div>
  );
}

function DetalleLiquidacion({ id, onVolver }: { id: string; onVolver: () => void }) {
  const empresa = useSesionStore((s) => s.empresa);
  const [p, setP] = useState<Periodo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [editando, setEditando] = useState<LineaLiquidacion | null>(null);
  const [pagando, setPagando] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  const cargar = useCallback(() => {
    api
      .get<Periodo>(`/nomina/periodos/${id}`)
      .then(({ data }) => setP(data))
      .catch((err) => setError(mensajeError(err)));
  }, [id]);
  useEffect(() => cargar(), [cargar]);

  async function estado(nuevo: Periodo["estado"], extra: Record<string, unknown> = {}) {
    setOcupado(true);
    setError(null);
    setAviso(null);
    try {
      await api.post(`/nomina/periodos/${id}/estado`, { estado: nuevo, ...extra });
      setAviso(
        nuevo === "APROBADA"
          ? "Liquidación aprobada. Ya puedes descargar el Excel, imprimir las colillas y pagar."
          : nuevo === "PAGADA"
            ? "Marcada como pagada. Quedó registrada en Gastos (categoría Nómina)."
            : "Liquidación reabierta: ya puedes hacer cambios."
      );
      cargar();
    } catch (err) {
      setError(mensajeError(err));
    } finally {
      setOcupado(false);
      setPagando(false);
    }
  }

  async function quitar(l: LineaLiquidacion) {
    if (!(await confirmar(`¿Quitar a ${l.empleado.nombre} de esta liquidación?`))) return;
    try {
      await api.delete(`/nomina/periodos/${id}/lineas/${l.id}`);
      cargar();
    } catch (err) {
      setError(mensajeError(err));
    }
  }

  async function borrar() {
    if (!(await confirmar("¿Borrar esta liquidación en borrador?"))) return;
    try {
      await api.delete(`/nomina/periodos/${id}`);
      onVolver();
    } catch (err) {
      setError(mensajeError(err));
    }
  }

  function exportar() {
    if (!p?.lineas) return;
    const suma = (c: ResultadoNomina, lista: "devengados" | "deducciones", f: (concepto: string) => boolean) =>
      c[lista].filter((d) => f(d.concepto)).reduce((a, d) => a + d.valor, 0);
    const horas = new Set<string>(TIPOS_HORA.map((t) => t.nombre));
    const planilla = p.lineas.map((l) => {
      const c = l.calculo;
      return {
        Documento: `${l.empleado.tipoDocumento} ${l.empleado.documento}`,
        Nombre: l.empleado.nombre,
        Cargo: l.empleado.cargo ?? "",
        "Salario básico": l.empleado.salarioBasico,
        "Días trabajados": c.diasTrabajados,
        Salario: suma(c, "devengados", (x) => x === "Salario"),
        "Horas extra y recargos": suma(c, "devengados", (x) => horas.has(x)),
        "Incapacidades y licencias": suma(c, "devengados", (x) => /^Incapacidad|^Licencia/.test(x)),
        Vacaciones: suma(c, "devengados", (x) => x === "Vacaciones disfrutadas"),
        "Permisos remunerados": suma(c, "devengados", (x) => x.startsWith("Licencias y permisos")),
        Bonificaciones: c.devengados
          .filter((d) => !["Salario", "Auxilio de transporte", "Vacaciones disfrutadas"].includes(d.concepto) && !horas.has(d.concepto) && !/^Incapacidad|^Licencia/.test(d.concepto))
          .reduce((a, d) => a + d.valor, 0),
        "Auxilio de transporte": suma(c, "devengados", (x) => x === "Auxilio de transporte"),
        "Total devengado": c.totalDevengado,
        "Salud (4%)": suma(c, "deducciones", (x) => x === "Salud"),
        "Pensión (4%)": suma(c, "deducciones", (x) => x === "Pensión"),
        "Fondo solidaridad": suma(c, "deducciones", (x) => x.startsWith("Fondo de solidaridad")),
        "Otras deducciones": suma(c, "deducciones", (x) => !["Salud", "Pensión"].includes(x) && !x.startsWith("Fondo de solidaridad")),
        "Total deducciones": c.totalDeducciones,
        "Neto a pagar": c.neto,
        IBC: c.ibc,
        "Costo empresa": c.costoEmpresa,
        Banco: l.empleado.banco ?? "",
        Cuenta: [l.empleado.tipoCuenta, l.empleado.numeroCuenta].filter(Boolean).join(" "),
      };
    });
    const total = (k: string) => planilla.reduce((a, f) => a + (Number((f as any)[k]) || 0), 0);
    const numericas = Object.keys(planilla[0] ?? {}).filter((k) => typeof (planilla[0] as any)[k] === "number" && k !== "Días trabajados" && k !== "Salario básico");
    const filaTotal: Record<string, string | number> = { Nombre: "TOTAL" };
    for (const k of numericas) filaTotal[k] = total(k);
    const costo = p.lineas.flatMap((l) =>
      [...l.calculo.aportesEmpleador, ...l.calculo.provisiones].map((a) => ({ Trabajador: l.empleado.nombre, Concepto: a.concepto, Tasa: a.detalle ?? "", Valor: a.valor }))
    );
    const novedades = p.lineas.flatMap((l) =>
      l.calculo.devengados
        .filter((d) => d.concepto !== "Salario" && d.concepto !== "Auxilio de transporte")
        .map((d) => ({ Trabajador: l.empleado.nombre, Tipo: "Devengado", Concepto: d.concepto, Detalle: d.detalle ?? "", Valor: d.valor }))
        .concat(l.calculo.deducciones.map((d) => ({ Trabajador: l.empleado.nombre, Tipo: "Deducción", Concepto: d.concepto, Detalle: d.detalle ?? "", Valor: d.valor })))
    );
    void exportarExcelHojas(`Nomina ${p.nombre}`.replace(/[^\w\- áéíóúñÁÉÍÓÚÑ]/g, ""), [
      { nombre: "Planilla", filas: [...planilla, filaTotal] },
      { nombre: "Novedades", filas: novedades.length ? novedades : [{ Trabajador: "", Tipo: "", Concepto: "Sin novedades", Detalle: "", Valor: 0 }] },
      { nombre: "Costo empresa", filas: costo },
    ]);
  }

  function imprimirColillas() {
    if (!p?.lineas) return;
    const fila = (a: string, b: string, cls = "") => `<tr class="${cls}"><td>${a}</td><td class="v">${b}</td></tr>`;
    const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
    const colillas = p.lineas
      .map((l) => {
        const c = l.calculo;
        return `<section class="colilla">
          <header><div><h2>${esc(empresa?.nombre ?? "")}</h2><p>Comprobante de pago de nómina · ${esc(p.nombre)}</p></div>
          <div class="der"><b>${esc(l.empleado.nombre)}</b><br>${esc(l.empleado.tipoDocumento)} ${esc(l.empleado.documento)}<br>${esc(l.empleado.cargo ?? "")}</div></header>
          <div class="cols">
            <table><tr><th colspan="2">Devengado</th></tr>${c.devengados.map((d) => fila(esc(d.concepto) + (d.detalle ? `<small>${esc(d.detalle)}</small>` : ""), pesos(d.valor))).join("")}${fila("Total devengado", pesos(c.totalDevengado), "t")}</table>
            <table><tr><th colspan="2">Deducciones</th></tr>${c.deducciones.map((d) => fila(esc(d.concepto) + (d.detalle ? `<small>${esc(d.detalle)}</small>` : ""), "-" + pesos(d.valor))).join("")}${fila("Total deducciones", "-" + pesos(c.totalDeducciones), "t")}</table>
          </div>
          <div class="neto">Neto a pagar: <b>${pesos(c.neto)}</b></div>
          <p class="pie">Salario básico ${pesos(l.empleado.salarioBasico)} · Días trabajados ${c.diasTrabajados} · Pago ${esc([l.empleado.banco, l.empleado.tipoCuenta, l.empleado.numeroCuenta].filter(Boolean).join(" ") || "—")}</p>
          <div class="firmas"><span>Firma del empleador</span><span>Recibí conforme</span></div>
        </section>`;
      })
      .join("");
    const w = window.open("", "_blank");
    if (!w) return setError("El navegador bloqueó la ventana. Permite las ventanas emergentes para imprimir.");
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Colillas ${esc(p.nombre)}</title><style>
      body{font-family:system-ui,Segoe UI,Arial,sans-serif;color:#111;margin:20px}
      .colilla{border:1px solid #ccc;border-radius:8px;padding:16px;margin:0 0 18px;page-break-inside:avoid}
      header{display:flex;justify-content:space-between;gap:12px;border-bottom:2px solid #111;padding-bottom:8px;margin-bottom:10px}
      h2{margin:0;font-size:16px} header p{margin:2px 0 0;font-size:12px;color:#555} .der{text-align:right;font-size:12px}
      .cols{display:grid;grid-template-columns:1fr 1fr;gap:16px} table{width:100%;border-collapse:collapse;font-size:12px}
      th{text-align:left;background:#f2f2f2;padding:4px 6px} td{padding:3px 6px;border-bottom:1px solid #eee;vertical-align:top}
      td small{display:block;color:#777;font-size:10px} .v{text-align:right;white-space:nowrap} tr.t td{font-weight:700;border-top:1px solid #999}
      .neto{text-align:right;font-size:15px;margin-top:10px} .pie{font-size:11px;color:#555;margin:6px 0 0}
      .firmas{display:flex;justify-content:space-between;gap:40px;margin-top:34px;font-size:11px}
      .firmas span{flex:1;border-top:1px solid #111;padding-top:4px;text-align:center}
      @media print{body{margin:0}.colilla{border:none;border-bottom:1px dashed #999;border-radius:0}}
    </style></head><body>${colillas}<script>window.onload=()=>window.print()<\/script></body></html>`);
    w.document.close();
  }

  if (!p) return <div className="nom">{error ? <p className="error-text">{error}</p> : <Esqueleto />}</div>;
  const editable = p.estado === "BORRADOR";
  const parametros = (p.parametros ?? { ...PARAMETROS_POR_DEFECTO, salarioMinimo: 0, auxilioTransporte: 0 }) as ParametrosNomina;

  return (
    <div className="nom">
      <div className="page-header">
        <div>
          <button type="button" className="nom-link" onClick={onVolver}>
            ← Liquidaciones
          </button>
          <h2>
            {p.nombre} <span className={`badge ${ESTADO[p.estado].c}`}>{ESTADO[p.estado].t}</span>
          </h2>
          <p>
            {fecha(p.fechaInicio)} – {fecha(p.fechaFin)} · {p.tipo === "QUINCENAL" ? "Quincenal" : "Mensual"} · {p.lineas?.length ?? 0} trabajador(es)
          </p>
        </div>
        <div className="toolbar">
          <button type="button" className="secondary" onClick={exportar}>
            ⬇ Excel
          </button>
          <button type="button" className="secondary" onClick={imprimirColillas}>
            🖨 Colillas
          </button>
        </div>
      </div>

      {aviso && <p className="fe-aviso">{aviso}</p>}
      {error && <p className="error-text">{error}</p>}

      <div className="nom-totales">
        <div className="card">
          <span>Total devengado</span>
          <strong>{pesos(p.totalDevengado)}</strong>
        </div>
        <div className="card">
          <span>Deducciones</span>
          <strong>{pesos(p.totalDeducido)}</strong>
        </div>
        <div className="card nom-total-neto">
          <span>Neto a pagar</span>
          <strong>{pesos(p.totalNeto)}</strong>
        </div>
        <div className="card">
          <span>Costo empresa</span>
          <strong>{pesos(p.costoEmpresa)}</strong>
          <small>con aportes y prestaciones</small>
        </div>
      </div>

      <div className="card fe-tabla">
        <table>
          <thead>
            <tr>
              <th>Trabajador</th>
              <th>Días</th>
              <th>Devengado</th>
              <th>Salud + pensión</th>
              <th>Otras deducciones</th>
              <th>Neto</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {(p.lineas ?? []).map((l) => {
              const c = l.calculo;
              const sp = c.deducciones.filter((d) => /^(Salud|Pensión|Fondo de solidaridad)/.test(d.concepto)).reduce((a, d) => a + d.valor, 0);
              const novedades =
                Object.values(l.novedades?.horas ?? {}).some(Boolean) ||
                (l.novedades?.incapacidades?.length ?? 0) > 0 ||
                (l.novedades?.licencias?.length ?? 0) > 0 ||
                (l.novedades?.vacacionesDias ?? 0) > 0 ||
                (l.novedades?.ausenciasDias ?? 0) > 0 ||
                (l.novedades?.bonificaciones?.length ?? 0) > 0 ||
                (l.novedades?.deducciones?.length ?? 0) > 0;
              return (
                <tr key={l.id}>
                  <td>
                    <strong>{l.empleado.nombre}</strong>
                    <div className="fe-nota">
                      {l.empleado.cargo ?? "—"} · {pesos(l.empleado.salarioBasico)}
                      {novedades && <span className="badge warning" style={{ marginLeft: 6 }}>con novedades</span>}
                    </div>
                  </td>
                  <td>
                    {c.diasTrabajados}/{c.diasPeriodo}
                  </td>
                  <td>{pesos(c.totalDevengado)}</td>
                  <td>-{pesos(sp)}</td>
                  <td>{c.totalDeducciones - sp > 0 ? `-${pesos(c.totalDeducciones - sp)}` : "—"}</td>
                  <td style={{ fontWeight: 700 }}>{pesos(c.neto)}</td>
                  <td>
                    <div className="toolbar">
                      <button type="button" className={editable ? "" : "secondary"} onClick={() => setEditando(l)}>
                        {editable ? "Novedades" : "Ver colilla"}
                      </button>
                      {editable && (
                        <button type="button" className="nom-quitar" title="Quitar de esta liquidación" onClick={() => void quitar(l)}>
                          ×
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="nom-acciones">
        {p.estado === "BORRADOR" && (
          <>
            <button type="button" className="vd-eliminar" onClick={() => void borrar()}>
              Borrar liquidación
            </button>
            <button type="button" disabled={ocupado} onClick={() => void estado("APROBADA")}>
              ✓ Aprobar liquidación
            </button>
          </>
        )}
        {p.estado === "APROBADA" && (
          <>
            <button type="button" className="secondary" disabled={ocupado} onClick={() => void estado("BORRADOR")}>
              Reabrir para editar
            </button>
            <button type="button" disabled={ocupado} onClick={() => setPagando(true)}>
              💵 Marcar como pagada
            </button>
          </>
        )}
        {p.estado === "PAGADA" && (
          <>
            <span className="fe-nota">Pagada {p.pagadaEn ? fecha(p.pagadaEn) : ""} · registrada en Gastos (Nómina).</span>
            <button type="button" className="secondary" disabled={ocupado} onClick={async () => (await confirmar("¿Reabrir? Se borrarán los gastos que se registraron al pagarla.")) && void estado("BORRADOR")}>
              Reabrir
            </button>
          </>
        )}
      </div>

      {editando && (
        <EditorNovedades
          periodoId={p.id}
          linea={editando}
          parametros={parametros}
          diasPeriodo={p.dias}
          editable={editable}
          onCerrar={() => setEditando(null)}
          onGuardado={() => {
            setEditando(null);
            cargar();
          }}
        />
      )}
      {pagando && <ModalPago total={p.totalNeto} onCerrar={() => setPagando(false)} onPagar={(extra) => void estado("PAGADA", extra)} ocupado={ocupado} />}
    </div>
  );
}

function ModalPago({
  total,
  onCerrar,
  onPagar,
  ocupado,
}: {
  total: number;
  onCerrar: () => void;
  onPagar: (extra: { metodoPago: string; registrarGasto: boolean }) => void;
  ocupado: boolean;
}) {
  const [metodoPago, setMetodoPago] = useState("TRANSFERENCIA");
  const [registrarGasto, setRegistrarGasto] = useState(true);
  return (
    <div className="modal-backdrop" onClick={onCerrar}>
      <div className="card" onClick={(e) => e.stopPropagation()}>
        <h4 style={{ marginTop: 0 }}>Marcar como pagada</h4>
        <p className="fe-nota">Neto pagado a los trabajadores: {pesos(total)}</p>
        <div className="grid-form">
          <label>
            ¿Cómo se pagó?
            <select value={metodoPago} onChange={(e) => setMetodoPago(e.target.value)}>
              <option value="TRANSFERENCIA">Transferencia</option>
              <option value="EFECTIVO">Efectivo</option>
              <option value="BANCO">Banco</option>
            </select>
          </label>
          <label className="msj-interruptor">
            <input type="checkbox" checked={registrarGasto} onChange={(e) => setRegistrarGasto(e.target.checked)} />
            Registrar en Gastos (pago a trabajadores, seguridad social y descuentos a terceros)
          </label>
        </div>
        <div className="toolbar" style={{ justifyContent: "flex-end", marginTop: 12 }}>
          <button type="button" className="secondary" onClick={onCerrar}>
            Cancelar
          </button>
          <button type="button" disabled={ocupado} onClick={() => onPagar({ metodoPago, registrarGasto })}>
            {ocupado ? "Guardando..." : "Confirmar pago"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- Trabajadores ----------

const EMPLEADO_VACIO = {
  nombre: "",
  tipoDocumento: "CC",
  documento: "",
  cargo: "",
  fechaIngreso: isoDia(new Date()),
  tipoContrato: "INDEFINIDO",
  salarioBasico: "",
  auxilioTransporte: "AUTO",
  periodicidad: "QUINCENAL",
  eps: "",
  fondoPension: "",
  fondoCesantias: "",
  arlClase: 1,
  cajaCompensacion: "",
  banco: "",
  tipoCuenta: "Ahorros",
  numeroCuenta: "",
  email: "",
  telefono: "",
};

function Trabajadores({ parametros }: { parametros: (ParametrosNomina & { configurado: boolean }) | null }) {
  const [lista, setLista] = useState<Empleado[] | null>(null);
  const [verRetirados, setVerRetirados] = useState(false);
  const [editando, setEditando] = useState<Empleado | "nuevo" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(() => {
    api
      .get<Empleado[]>("/nomina/empleados", { params: verRetirados ? { todos: 1 } : {} })
      .then(({ data }) => setLista(data))
      .catch((err) => setError(mensajeError(err)));
  }, [verRetirados]);
  useEffect(() => cargar(), [cargar]);

  const nominaMensual = useMemo(() => (lista ?? []).filter((e) => e.activo).reduce((a, e) => a + e.salarioBasico, 0), [lista]);

  async function retirar(e: Empleado) {
    if (!(await confirmar(`¿Retirar a ${e.nombre}? Ya no aparecerá en las próximas liquidaciones (su historial se conserva).`))) return;
    try {
      await api.delete(`/nomina/empleados/${e.id}`);
      cargar();
    } catch (err) {
      setError(mensajeError(err));
    }
  }

  return (
    <div className="nom-seccion">
      <div className="nom-barra">
        <span className="fe-nota">
          {lista?.filter((e) => e.activo).length ?? 0} trabajador(es) activos · salarios básicos {pesos(nominaMensual)} al mes
        </span>
        <div className="toolbar">
          <label className="msj-interruptor" style={{ fontSize: 13 }}>
            <input type="checkbox" checked={verRetirados} onChange={(e) => setVerRetirados(e.target.checked)} />
            Ver retirados
          </label>
          <button type="button" onClick={() => setEditando("nuevo")}>
            + Nuevo trabajador
          </button>
        </div>
      </div>
      {error && <p className="error-text">{error}</p>}
      <div className="card fe-tabla">
        {!lista ? (
          <Esqueleto />
        ) : lista.length === 0 ? (
          <p className="empty-state">Registra a tus trabajadores para empezar a liquidar la nómina.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Trabajador</th>
                <th>Cargo</th>
                <th>Contrato</th>
                <th>Ingreso</th>
                <th>Salario</th>
                <th>Pago</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {lista.map((e) => (
                <tr key={e.id} style={e.activo ? undefined : { opacity: 0.55 }}>
                  <td>
                    <strong>{e.nombre}</strong>
                    <div className="fe-nota">
                      {e.tipoDocumento} {e.documento}
                    </div>
                  </td>
                  <td>{e.cargo ?? "—"}</td>
                  <td>{CONTRATOS[e.tipoContrato] ?? e.tipoContrato}</td>
                  <td>{fecha(e.fechaIngreso)}</td>
                  <td>{pesos(e.salarioBasico)}</td>
                  <td>{e.periodicidad === "QUINCENAL" ? "Quincenal" : "Mensual"}</td>
                  <td>
                    <div className="toolbar">
                      <button type="button" className="secondary" onClick={() => setEditando(e)}>
                        Editar
                      </button>
                      {e.activo && (
                        <button type="button" className="vd-eliminar" onClick={() => void retirar(e)}>
                          Retirar
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {editando && (
        <FormEmpleado
          empleado={editando === "nuevo" ? null : editando}
          salarioMinimo={parametros?.salarioMinimo ?? 0}
          onCerrar={() => setEditando(null)}
          onGuardado={() => {
            setEditando(null);
            cargar();
          }}
        />
      )}
    </div>
  );
}

function FormEmpleado({
  empleado,
  salarioMinimo,
  onCerrar,
  onGuardado,
}: {
  empleado: Empleado | null;
  salarioMinimo: number;
  onCerrar: () => void;
  onGuardado: () => void;
}) {
  const [f, setF] = useState<any>(
    empleado
      ? {
          ...EMPLEADO_VACIO,
          ...Object.fromEntries(Object.entries(empleado).map(([k, v]) => [k, v ?? ""])),
          fechaIngreso: empleado.fechaIngreso.slice(0, 10),
          salarioBasico: String(empleado.salarioBasico),
        }
      : { ...EMPLEADO_VACIO, salarioBasico: salarioMinimo ? String(salarioMinimo) : "" }
  );
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const campo = (k: string, extra: Record<string, unknown> = {}) => ({
    value: f[k] ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value }),
    ...extra,
  });
  const salario = Number(f.salarioBasico) || 0;

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    setGuardando(true);
    setError(null);
    const opcional = (v: string) => (v?.trim() ? v.trim() : null);
    const cuerpo = {
      nombre: f.nombre,
      tipoDocumento: f.tipoDocumento,
      documento: String(f.documento).replace(/\s/g, ""),
      cargo: opcional(f.cargo),
      fechaIngreso: f.fechaIngreso,
      tipoContrato: f.tipoContrato,
      salarioBasico: salario,
      auxilioTransporte: f.auxilioTransporte,
      periodicidad: f.periodicidad,
      eps: opcional(f.eps),
      fondoPension: opcional(f.fondoPension),
      fondoCesantias: opcional(f.fondoCesantias),
      arlClase: Number(f.arlClase) || 1,
      cajaCompensacion: opcional(f.cajaCompensacion),
      banco: opcional(f.banco),
      tipoCuenta: opcional(f.tipoCuenta),
      numeroCuenta: opcional(f.numeroCuenta),
      email: opcional(f.email),
      telefono: opcional(f.telefono),
      ...(empleado ? { activo: true, fechaRetiro: null } : {}),
    };
    try {
      if (empleado) await api.put(`/nomina/empleados/${empleado.id}`, cuerpo);
      else await api.post("/nomina/empleados", cuerpo);
      onGuardado();
    } catch (err) {
      setError(mensajeError(err, "No se pudo guardar el trabajador"));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onCerrar}>
      <form className="card nom-form" onClick={(e) => e.stopPropagation()} onSubmit={guardar}>
        <div className="nom-editor-cabecera">
          <h4>{empleado ? "Editar trabajador" : "Nuevo trabajador"}</h4>
          <button type="button" className="vd-cerrar" onClick={onCerrar} aria-label="Cerrar">
            ×
          </button>
        </div>
        <h5>Datos básicos</h5>
        <div className="fe-activar-grid">
          <label className="fe-activar-ancho">
            Nombre completo
            <input {...campo("nombre")} required />
          </label>
          <label>
            Tipo de documento
            <select {...campo("tipoDocumento")}>
              <option value="CC">Cédula de ciudadanía</option>
              <option value="CE">Cédula de extranjería</option>
              <option value="PPT">PPT</option>
              <option value="PA">Pasaporte</option>
              <option value="TI">Tarjeta de identidad</option>
            </select>
          </label>
          <label>
            Número
            <input {...campo("documento")} required inputMode="numeric" />
          </label>
          <label>
            Cargo
            <input {...campo("cargo")} placeholder="Vendedora, bodega…" />
          </label>
          <label>
            Fecha de ingreso
            <input type="date" {...campo("fechaIngreso")} required />
          </label>
          <label>
            Tipo de contrato
            <select {...campo("tipoContrato")}>
              {Object.entries(CONTRATOS).map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label>
            Forma de pago
            <select {...campo("periodicidad")}>
              <option value="QUINCENAL">Quincenal</option>
              <option value="MENSUAL">Mensual</option>
            </select>
          </label>
        </div>

        <h5>Salario</h5>
        <div className="fe-activar-grid">
          <label>
            Salario básico mensual
            <input type="number" min={0} {...campo("salarioBasico")} required />
            {salarioMinimo > 0 && salario > 0 && salario < salarioMinimo && f.tipoContrato !== "APRENDIZAJE" && (
              <small className="nom-alerta">Es menos que el salario mínimo ({pesos(salarioMinimo)}).</small>
            )}
          </label>
          <label>
            Auxilio de transporte
            <select {...campo("auxilioTransporte")}>
              <option value="AUTO">Automático (si gana hasta 2 mínimos)</option>
              <option value="SI">Siempre</option>
              <option value="NO">No</option>
            </select>
          </label>
        </div>

        <h5>Seguridad social</h5>
        <div className="fe-activar-grid">
          <label>
            EPS
            <input {...campo("eps")} />
          </label>
          <label>
            Fondo de pensiones
            <input {...campo("fondoPension")} />
          </label>
          <label>
            Fondo de cesantías
            <input {...campo("fondoCesantias")} />
          </label>
          <label>
            Caja de compensación
            <input {...campo("cajaCompensacion")} />
          </label>
          <label>
            Riesgo ARL
            <select {...campo("arlClase")}>
              <option value={1}>Clase I – mínimo (oficina, ventas)</option>
              <option value={2}>Clase II – bajo</option>
              <option value={3}>Clase III – medio</option>
              <option value={4}>Clase IV – alto</option>
              <option value={5}>Clase V – máximo</option>
            </select>
          </label>
        </div>

        <h5>Pago y contacto</h5>
        <div className="fe-activar-grid">
          <label>
            Banco
            <input {...campo("banco")} placeholder="Bancolombia, Nequi…" />
          </label>
          <label>
            Tipo de cuenta
            <select {...campo("tipoCuenta")}>
              <option value="Ahorros">Ahorros</option>
              <option value="Corriente">Corriente</option>
              <option value="Billetera">Billetera digital</option>
            </select>
          </label>
          <label>
            Número de cuenta
            <input {...campo("numeroCuenta")} />
          </label>
          <label>
            Celular
            <input {...campo("telefono")} />
          </label>
          <label className="fe-activar-ancho">
            Correo
            <input type="email" {...campo("email")} />
          </label>
        </div>

        {error && <p className="error-text">{error}</p>}
        <div className="fe-activar-acciones">
          <button type="button" className="secondary" onClick={onCerrar}>
            Cancelar
          </button>
          <button type="submit" disabled={guardando}>
            {guardando ? "Guardando..." : "Guardar trabajador"}
          </button>
        </div>
      </form>
    </div>
  );
}

// ---------- Parámetros ----------

function Parametros({ inicial, onGuardado }: { inicial: ParametrosNomina & { configurado: boolean }; onGuardado: () => void }) {
  const [f, setF] = useState<ParametrosNomina>(inicial);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    setGuardando(true);
    setError(null);
    setOk(false);
    try {
      await api.put("/nomina/parametros", f);
      setOk(true);
      onGuardado();
    } catch (err) {
      setError(mensajeError(err, "No se pudieron guardar los parámetros"));
    } finally {
      setGuardando(false);
    }
  }

  const n = (k: keyof ParametrosNomina) => ({
    type: "number" as const,
    min: 0,
    value: (f[k] as number) || "",
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: Number(e.target.value) || 0 }),
  });

  return (
    <form className="card nom-parametros" onSubmit={guardar}>
      <p className="fe-nota">
        Estos valores cambian cada año por decreto. Actualízalos en enero (o cuando cambie la ley). Cada liquidación guarda los
        valores con que se calculó, así que cambiarlos no altera las liquidaciones anteriores.
      </p>
      <h5>Valores del año</h5>
      <div className="fe-activar-grid">
        <label>
          Salario mínimo mensual (SMMLV)
          <input {...n("salarioMinimo")} required />
        </label>
        <label>
          Auxilio de transporte mensual
          <input {...n("auxilioTransporte")} required />
        </label>
        <label>
          Horas laborales al mes (para el valor de la hora)
          <input {...n("horasMes")} required />
          <small className="fe-nota">Horas semanales × 5. Desde el 15 de julio de 2026 la jornada es de 42 h = 210 h al mes (44 h = 220 · 46 h = 230)</small>
          {Number(f.horasMes) === 180 && (
            <small className="error-text">⚠️ Antes sugeríamos 180, pero lo correcto con 42 h semanales es 210. Cámbialo y guarda.</small>
          )}
        </label>
        <label className="msj-interruptor" style={{ alignSelf: "end" }}>
          <input type="checkbox" checked={f.exoneradaAportes} onChange={(e) => setF({ ...f, exoneradaAportes: e.target.checked })} />
          Empresa exonerada de salud 8,5%, SENA e ICBF (Art. 114-1 E.T.)
        </label>
      </div>
      <h5>Recargos (% adicional sobre la hora ordinaria)</h5>
      <div className="fe-activar-grid nom-recargos">
        {TIPOS_HORA.map((t) => (
          <label key={t.clave}>
            {t.nombre}
            <input {...n(t.clave)} />
          </label>
        ))}
      </div>
      <p className="fe-nota">
        Valores sugeridos a nov. 2026: extra diurna 25%, extra nocturna 75%, recargo nocturno 35%, dominical/festivo 90% (sube a 100% en
        julio de 2027 por la Ley 2466 de 2025). Confírmalos con tu contador.
      </p>
      {error && <p className="error-text">{error}</p>}
      {ok && <p className="fe-aviso">Parámetros guardados.</p>}
      <div className="fe-activar-acciones">
        <button type="submit" disabled={guardando}>
          {guardando ? "Guardando..." : "Guardar parámetros"}
        </button>
      </div>
    </form>
  );
}
