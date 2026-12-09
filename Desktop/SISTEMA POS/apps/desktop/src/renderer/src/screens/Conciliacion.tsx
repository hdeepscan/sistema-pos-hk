import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  CreditCard,
  Download,
  FileSpreadsheet,
  Landmark,
  Link2,
  Lock,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Undo2,
  Unlock,
  Upload,
  Wallet,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { usePermiso } from "../lib/store";
import { mensajeError } from "../lib/errores";
import { Esqueleto, Vacio } from "../components/Estados";
import { avisar, confirmar } from "../lib/dialogo";
import { notif } from "../lib/notificationService";
import { exportarLibroExcel } from "../lib/export";
import { FORMATOS, MAPEO_VACIO, convertir, detectarMapeo, leerArchivo, type Hoja, type Mapeo } from "../lib/extracto";

// Conciliación bancaria: se carga el extracto (Excel/CSV) del banco, billetera,
// datáfono o pasarela y CENTRALA lo cruza solo con la contabilidad.

interface ResumenCuenta {
  id: string;
  nombre: string;
  banco: string | null;
  numeroCuenta: string | null;
  tipoCuenta: string | null;
  total: number;
  conciliados: number;
  pendientes: number;
  ignorados: number;
  sugeridos: number;
  automaticos: number;
  avance: number | null;
  ultimoExtracto: { fecha: string; hasta: string | null; archivo: string } | null;
}
interface LineaDet {
  id: string;
  fecha: string;
  descripcion: string;
  referencia: string | null;
  valor: number;
  cuenta?: string;
}
interface Movimiento {
  id: string;
  fecha: string;
  descripcion: string;
  referencia: string | null;
  valor: number;
  saldo: number | null;
  estado: "PENDIENTE" | "CONCILIADO" | "IGNORADO";
  metodo: string | null;
  confianza: number | null;
  enlazadas: LineaDet[];
  sugerencia: null | { lineas: LineaDet[]; confianza: number; metodo: string; comision?: number; cuentaCodigo?: string; explicacion: string };
}
interface Libro {
  id: string;
  fecha: string;
  descripcion: string;
  referencia: string | null;
  medio: string | null;
  valor: number;
  sinCuenta: boolean;
}
interface CuentaContable {
  id: string;
  codigo: string;
  nombre: string;
  tipo: string;
  activa: boolean;
  cuentaBancariaId: string | null;
}

type Pestana = "conciliar" | "cargar" | "reporte" | "reglas";
type Filtro = "SUGERIDO" | "SIN_PAREJA" | "CONCILIADO" | "IGNORADO" | "";

const pesos = (n: number) => `${n < 0 ? "-" : ""}$${Math.round(Math.abs(n)).toLocaleString("es-CO")}`;
const fechaCorta = (ymd: string) =>
  new Date(`${ymd.slice(0, 10)}T12:00:00-05:00`).toLocaleDateString("es-CO", { day: "2-digit", month: "short", timeZone: "America/Bogota" });
const mesActual = () => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 7);

const METODOS: Record<string, string> = { AUTO: "Automático", SUGERIDA: "Sugerencia aceptada", MANUAL: "A mano", REGLA: "Regla" };

// Atajos para "Crear en CENTRALA" según si entra o sale plata.
const ATAJOS_SALE = [
  { codigo: "511595", texto: "4x1000 (GMF)" },
  { codigo: "530505", texto: "Gasto bancario" },
  { codigo: "530515", texto: "Comisión datáfono" },
  { codigo: "220505", texto: "Pago a proveedor" },
  { codigo: "519595", texto: "Gasto general" },
  { codigo: "510506", texto: "Nómina" },
  { codigo: "512010", texto: "Arriendo" },
  { codigo: "513595", texto: "Servicios públicos" },
  { codigo: "240805", texto: "Pago de IVA" },
  { codigo: "110505", texto: "Retiro para la caja" },
];
const ATAJOS_ENTRA = [
  { codigo: "413505", texto: "Venta" },
  { codigo: "130505", texto: "Pago de un cliente" },
  { codigo: "421005", texto: "Intereses" },
  { codigo: "110505", texto: "Consignación de la caja" },
  { codigo: "310505", texto: "Aporte de socio" },
  { codigo: "429595", texto: "Otro ingreso" },
];

const iconoCuenta = (tipo: string | null, nombre: string) => {
  const t = `${tipo ?? ""} ${nombre}`.toLowerCase();
  if (/dat[aá]fono|bold|redeban|credibanco|wompi|pasarela|payu|epayco|mercado/.test(t)) return <CreditCard size={19} />;
  if (/nequi|daviplata|billetera|caja/.test(t)) return <Wallet size={19} />;
  return <Landmark size={19} />;
};

export default function Conciliacion() {
  const navigate = useNavigate();
  const puedeVer = usePermiso("contabilidad.ver");
  const puedeAdministrar = usePermiso("contabilidad.administrar");
  const [cuentas, setCuentas] = useState<ResumenCuenta[] | null>(null);
  const [cuentaId, setCuentaId] = useState<string>("");
  const [pestana, setPestana] = useState<Pestana>("conciliar");
  const [planCuentas, setPlanCuentas] = useState<CuentaContable[]>([]);

  const cargarResumen = useCallback(async () => {
    try {
      const { data } = await api.get("/conciliacion/resumen");
      setCuentas(data);
      setCuentaId((id) => id || data[0]?.id || "");
    } catch (e) {
      avisar(mensajeError(e));
      setCuentas([]);
    }
  }, []);

  useEffect(() => {
    if (!puedeVer) return;
    cargarResumen();
    api.get("/contabilidad/cuentas").then(({ data }) => setPlanCuentas(data)).catch(() => {});
  }, [puedeVer, cargarResumen]);

  if (!puedeVer) return <div style={{ padding: 20 }}>No tienes permiso para la conciliación bancaria.</div>;
  const cuenta = cuentas?.find((c) => c.id === cuentaId) ?? null;

  return (
    <div className="ct">
      <div className="ct-cabeza">
        <div>
          <h2>Conciliación bancaria</h2>
          <p>Carga el extracto de tu banco, billetera o datáfono y CENTRALA lo cruza solo con tus ventas y gastos.</p>
        </div>
        <div className="ct-acciones">
          <button type="button" className="secondary" onClick={() => navigate("/contabilidad")}>Ver contabilidad</button>
          <button type="button" className="secondary" onClick={() => navigate("/cuentas-bancarias")}>
            <Plus size={16} style={{ marginRight: 6 }} /> Cuentas
          </button>
        </div>
      </div>

      {!cuentas ? (
        <Esqueleto variante="tarjetas" />
      ) : cuentas.length === 0 ? (
        <Vacio
          icono="vacio"
          titulo="Primero crea tus cuentas"
          texto="Crea cada banco, billetera (Nequi, Daviplata) o datáfono (Bold, Redeban…) donde te llega la plata. Luego cargas su extracto aquí."
          acciones={[{ texto: "Crear cuentas bancarias", onClick: () => navigate("/cuentas-bancarias"), icono: "nuevo" }]}
        />
      ) : (
        <>
          <div className="cc-cuentas">
            {cuentas.map((c) => (
              <button key={c.id} type="button" className={`cc-cuenta ${c.id === cuentaId ? "activa" : ""}`} onClick={() => setCuentaId(c.id)}>
                <div className="cc-cuenta-top">
                  <span className="cc-cuenta-ico">{iconoCuenta(c.tipoCuenta, c.nombre)}</span>
                  <div style={{ minWidth: 0 }}>
                    <strong>{c.nombre}</strong>
                    <br />
                    <small>
                      {[c.banco, c.numeroCuenta ? `****${c.numeroCuenta.slice(-4)}` : null].filter(Boolean).join(" · ") || c.tipoCuenta || "Cuenta"}
                    </small>
                  </div>
                </div>
                {c.total > 0 ? (
                  <>
                    <div className="cc-barra"><i style={{ width: `${c.avance ?? 0}%` }} /></div>
                    <div className="cc-cifras">
                      <span><b>{c.avance}%</b> conciliado</span>
                      {c.sugeridos > 0 && <span><b>{c.sugeridos}</b> por confirmar</span>}
                      {c.pendientes - c.sugeridos > 0 && <span><b>{c.pendientes - c.sugeridos}</b> sin pareja</span>}
                    </div>
                  </>
                ) : (
                  <small>Aún no has cargado extractos</small>
                )}
              </button>
            ))}
          </div>

          {cuenta && (
            <>
              <div className="ct-tabs" role="tablist">
                <button type="button" className={pestana === "conciliar" ? "ct-t activo" : "ct-t"} onClick={() => setPestana("conciliar")}>
                  Conciliar {cuenta.pendientes > 0 && <span className="ct-tab-num">{cuenta.pendientes}</span>}
                </button>
                {puedeAdministrar && (
                  <button type="button" className={pestana === "cargar" ? "ct-t activo" : "ct-t"} onClick={() => setPestana("cargar")}>
                    Cargar extracto
                  </button>
                )}
                <button type="button" className={pestana === "reporte" ? "ct-t activo" : "ct-t"} onClick={() => setPestana("reporte")}>Reporte y cierre</button>
                <button type="button" className={pestana === "reglas" ? "ct-t activo" : "ct-t"} onClick={() => setPestana("reglas")}>Reglas</button>
              </div>
              {pestana === "conciliar" && (
                <Conciliar
                  key={cuenta.id}
                  cuenta={cuenta}
                  plan={planCuentas}
                  puedeAdministrar={puedeAdministrar}
                  alCambiar={cargarResumen}
                  irACargar={() => setPestana("cargar")}
                />
              )}
              {pestana === "cargar" && (
                <CargarExtracto
                  key={cuenta.id}
                  cuenta={cuenta}
                  alTerminar={() => {
                    cargarResumen();
                    setPestana("conciliar");
                  }}
                />
              )}
              {pestana === "reporte" && <Reporte key={cuenta.id} cuenta={cuenta} puedeAdministrar={puedeAdministrar} />}
              {pestana === "reglas" && <Reglas plan={planCuentas} puedeAdministrar={puedeAdministrar} />}
            </>
          )}
        </>
      )}
    </div>
  );
}

// ================= Conciliar =================

function Conciliar({
  cuenta,
  plan,
  puedeAdministrar,
  alCambiar,
  irACargar,
}: {
  cuenta: ResumenCuenta;
  plan: CuentaContable[];
  puedeAdministrar: boolean;
  alCambiar: () => void;
  irACargar: () => void;
}) {
  const [filtro, setFiltro] = useState<Filtro>(cuenta.sugeridos ? "SUGERIDO" : cuenta.pendientes ? "SIN_PAREJA" : "");
  const [movs, setMovs] = useState<Movimiento[] | null>(null);
  const [buscar, setBuscar] = useState("");
  const [abierto, setAbierto] = useState<{ id: string; modo: "buscar" | "crear" } | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const { data } = await api.get(`/conciliacion/cuentas/${cuenta.id}/movimientos`, { params: { estado: filtro || undefined, buscar: buscar || undefined } });
      setMovs(data);
    } catch (e) {
      avisar(mensajeError(e));
    }
  }, [cuenta.id, filtro, buscar]);

  useEffect(() => {
    const t = setTimeout(cargar, buscar ? 300 : 0);
    return () => clearTimeout(t);
  }, [cargar, buscar]);

  const refrescar = () => {
    setAbierto(null);
    cargar();
    alCambiar();
  };

  const accion = async (fn: () => Promise<unknown>, ok?: string) => {
    setOcupado(true);
    try {
      await fn();
      if (ok) notif.exito(ok, 2500);
      refrescar();
    } catch (e) {
      avisar(mensajeError(e));
    } finally {
      setOcupado(false);
    }
  };

  const aceptarTodas = () =>
    accion(async () => {
      const { data } = await api.post(`/conciliacion/cuentas/${cuenta.id}/aceptar-todas`);
      notif.exito("Sugerencias aceptadas", 4000, `${data.ok} conciliado(s)${data.fallos ? ` · ${data.fallos} no se pudieron` : ""}`);
    });

  const recruzar = () =>
    accion(async () => {
      const { data } = await api.post(`/conciliacion/cuentas/${cuenta.id}/auto`);
      notif.exito("Cruce terminado", 4000, `${data.conciliados} conciliado(s) solos · ${data.sugeridos} sugerencia(s)`);
    });

  if (cuenta.total === 0)
    return (
      <Vacio
        icono="vacio"
        titulo="Carga el primer extracto"
        texto="Descarga de tu banco los movimientos del mes en Excel o CSV y súbelos. CENTRALA hace el resto."
        acciones={puedeAdministrar ? [{ texto: "Cargar extracto", onClick: irACargar, icono: "nuevo" }] : []}
      />
    );

  const chips: [Filtro, string, number | null][] = [
    ["SUGERIDO", "Por confirmar", cuenta.sugeridos],
    ["SIN_PAREJA", "Sin pareja", cuenta.pendientes - cuenta.sugeridos],
    ["CONCILIADO", "Conciliados", cuenta.conciliados],
    ["IGNORADO", "Ignorados", cuenta.ignorados],
    ["", "Todos", cuenta.total],
  ];

  return (
    <>
      {cuenta.automaticos > 0 && (
        <div className="ct-aviso ok">
          <Sparkles size={18} />
          <div>
            CENTRALA concilió solo <b>{cuenta.automaticos}</b> de {cuenta.total} movimientos. Revisa los que quedan por confirmar.
          </div>
        </div>
      )}
      <div className="ct-acciones">
        <div className="cc-filtros">
          {chips.map(([f, t, n]) => (
            <button key={t} type="button" className={`cc-chip ${filtro === f ? "ct-t activo" : "ct-t"}`} onClick={() => setFiltro(f)}>
              {t}
              {n != null && <b>{n}</b>}
            </button>
          ))}
        </div>
        <input type="search" placeholder="Buscar en el extracto…" value={buscar} onChange={(e) => setBuscar(e.target.value)} style={{ maxWidth: 220 }} />
        {puedeAdministrar && (
          <span className="ct-acciones" style={{ marginLeft: "auto" }}>
            <button type="button" className="secondary" onClick={recruzar} disabled={ocupado}>
              <Sparkles size={15} style={{ marginRight: 6 }} /> Volver a cruzar
            </button>
            {cuenta.sugeridos > 0 && (
              <button type="button" onClick={aceptarTodas} disabled={ocupado}>
                <Check size={15} style={{ marginRight: 6 }} /> Aceptar {cuenta.sugeridos} sugerencia(s)
              </button>
            )}
          </span>
        )}
      </div>

      {!movs ? (
        <Esqueleto />
      ) : movs.length === 0 ? (
        <Vacio
          icono={filtro === "SUGERIDO" || filtro === "SIN_PAREJA" ? "vacio" : "buscar"}
          titulo={filtro === "SUGERIDO" || filtro === "SIN_PAREJA" ? "¡Nada pendiente aquí!" : "Sin movimientos"}
          texto={filtro === "SIN_PAREJA" ? "Todos los movimientos de esta lista tienen pareja." : undefined}
        />
      ) : (
        <div className="cc-lista">
          {movs.map((m) => (
            <FilaMovimiento
              key={m.id}
              m={m}
              cuenta={cuenta}
              plan={plan}
              puedeAdministrar={puedeAdministrar}
              ocupado={ocupado}
              abierto={abierto?.id === m.id ? abierto.modo : null}
              abrir={(modo) => setAbierto(modo ? { id: m.id, modo } : null)}
              accion={accion}
            />
          ))}
        </div>
      )}
    </>
  );
}

function FilaMovimiento({
  m,
  cuenta,
  plan,
  puedeAdministrar,
  ocupado,
  abierto,
  abrir,
  accion,
}: {
  m: Movimiento;
  cuenta: ResumenCuenta;
  plan: CuentaContable[];
  puedeAdministrar: boolean;
  ocupado: boolean;
  abierto: "buscar" | "crear" | null;
  abrir: (modo: "buscar" | "crear" | null) => void;
  accion: (fn: () => Promise<unknown>, ok?: string) => void;
}) {
  const s = m.sugerencia;
  const nivel = (c: number | null) => (c == null ? "manual" : c >= 90 ? "alta" : "media");
  const lado = m.estado === "CONCILIADO" ? "ok" : s ? "sug" : "";

  return (
    <div className="cc-mov">
      <div className="cc-lado banco">
        <div className="cc-lado-cab">
          <span className="desc" title={m.descripcion}>{m.descripcion}</span>
          <span className={`cc-valor ${m.valor > 0 ? "entra" : "sale"}`}>{m.valor > 0 ? "+" : ""}{pesos(m.valor)}</span>
        </div>
        <span className="meta">
          {fechaCorta(m.fecha)} · Banco{m.referencia ? ` · Ref. ${m.referencia}` : ""}
          {m.saldo != null ? ` · Saldo ${pesos(m.saldo)}` : ""}
        </span>
      </div>
      <div className="cc-medio">
        <span className={`cc-enlace ${lado}`}>{m.estado === "CONCILIADO" ? <Check size={18} /> : s ? <Link2 size={18} /> : m.estado === "IGNORADO" ? <X size={18} /> : <Search size={17} />}</span>
      </div>

      {m.estado === "CONCILIADO" ? (
        <div className="cc-lado libros">
          <div className="cc-lado-cab">
            <span className={`cc-conf ${m.metodo === "AUTO" || m.metodo === "REGLA" ? "alta" : "manual"}`}>
              <CheckCircle2 size={13} /> {METODOS[m.metodo ?? ""] ?? "Conciliado"}
              {m.confianza ? ` · ${m.confianza}%` : ""}
            </span>
          </div>
          {m.enlazadas.map((l) => (
            <div className="cc-sub" key={l.id}>
              <span title={l.descripcion}>{fechaCorta(l.fecha)} · {l.descripcion}</span>
              <b>{pesos(l.valor)}</b>
            </div>
          ))}
          {puedeAdministrar && (
            <div className="cc-botones">
              <button type="button" className="secondary" disabled={ocupado} onClick={() => accion(() => api.post(`/conciliacion/movimientos/${m.id}/deshacer`), "Conciliación deshecha")}>
                <Undo2 size={14} style={{ marginRight: 5 }} /> Deshacer
              </button>
            </div>
          )}
        </div>
      ) : m.estado === "IGNORADO" ? (
        <div className="cc-lado vacio-lado">
          <span>Marcado como ignorado.</span>
          {puedeAdministrar && (
            <div className="cc-botones">
              <button type="button" className="secondary" disabled={ocupado} onClick={() => accion(() => api.post(`/conciliacion/movimientos/${m.id}/deshacer`))}>
                <Undo2 size={14} style={{ marginRight: 5 }} /> Volver a pendiente
              </button>
            </div>
          )}
        </div>
      ) : s ? (
        <div className="cc-lado libros">
          <div className="cc-lado-cab">
            <span className={`cc-conf ${nivel(s.confianza)}`}>
              <Sparkles size={13} /> {s.confianza}% · {s.explicacion}
            </span>
          </div>
          {s.lineas.slice(0, 6).map((l) => (
            <div className="cc-sub" key={l.id}>
              <span title={l.descripcion}>{fechaCorta(l.fecha)} · {l.descripcion}</span>
              <b>{pesos(l.valor)}</b>
            </div>
          ))}
          {s.lineas.length > 6 && <span className="meta">y {s.lineas.length - 6} más…</span>}
          {!!s.comision && (
            <div className="cc-sub">
              <span>Comisión que se registrará</span>
              <b className="neg-num">-{pesos(s.comision)}</b>
            </div>
          )}
          {s.metodo === "REGLA" && (
            <div className="cc-sub">
              <span>Se crea el asiento en la cuenta {s.cuentaCodigo} {plan.find((c) => c.codigo === s.cuentaCodigo)?.nombre ?? ""}</span>
            </div>
          )}
          {puedeAdministrar && (
            <div className="cc-botones">
              <button type="button" disabled={ocupado} onClick={() => accion(() => api.post(`/conciliacion/movimientos/${m.id}/aceptar`), "Conciliado")}>
                <Check size={14} style={{ marginRight: 5 }} /> Aceptar
              </button>
              <button type="button" className="secondary" onClick={() => abrir(abierto === "buscar" ? null : "buscar")}>
                <Search size={14} style={{ marginRight: 5 }} /> Buscar otra
              </button>
              <button type="button" className="secondary" onClick={() => abrir(abierto === "crear" ? null : "crear")}>
                <Plus size={14} style={{ marginRight: 5 }} /> Crear
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="cc-lado vacio-lado">
          <span>No encontré nada igual en CENTRALA.</span>
          {puedeAdministrar && (
            <div className="cc-botones">
              <button type="button" className="secondary" onClick={() => abrir(abierto === "buscar" ? null : "buscar")}>
                <Search size={14} style={{ marginRight: 5 }} /> Buscar
              </button>
              <button type="button" onClick={() => abrir(abierto === "crear" ? null : "crear")}>
                <Plus size={14} style={{ marginRight: 5 }} /> Crear en CENTRALA
              </button>
              <button type="button" className="secondary" disabled={ocupado} onClick={() => accion(() => api.post(`/conciliacion/movimientos/${m.id}/ignorar`))}>
                Ignorar
              </button>
            </div>
          )}
        </div>
      )}

      {abierto === "buscar" && <PanelBuscar m={m} cuenta={cuenta} ocupado={ocupado} accion={accion} cerrar={() => abrir(null)} />}
      {abierto === "crear" && <PanelCrear m={m} cuenta={cuenta} plan={plan} ocupado={ocupado} accion={accion} cerrar={() => abrir(null)} />}
    </div>
  );
}

function PanelBuscar({
  m,
  cuenta,
  ocupado,
  accion,
  cerrar,
}: {
  m: Movimiento;
  cuenta: ResumenCuenta;
  ocupado: boolean;
  accion: (fn: () => Promise<unknown>, ok?: string) => void;
  cerrar: () => void;
}) {
  const [libros, setLibros] = useState<Libro[] | null>(null);
  const [texto, setTexto] = useState("");
  const [elegidas, setElegidas] = useState<Set<string>>(new Set(m.sugerencia?.lineas.map((l) => l.id) ?? []));
  const [cuentaDif, setCuentaDif] = useState("530515");

  useEffect(() => {
    const t = setTimeout(() => {
      api
        .get(`/conciliacion/cuentas/${cuenta.id}/libros`, { params: { cerca: texto ? undefined : m.fecha, buscar: texto || undefined } })
        .then(({ data }) => setLibros(data))
        .catch((e) => avisar(mensajeError(e)));
    }, texto ? 300 : 0);
    return () => clearTimeout(t);
  }, [cuenta.id, m.fecha, texto]);

  const lista = useMemo(() => {
    if (!libros) return [];
    // Primero los del mismo signo y valor más parecido.
    return [...libros].sort((a, b) => {
      const sa = Math.sign(a.valor) === Math.sign(m.valor) ? 0 : 1;
      const sb = Math.sign(b.valor) === Math.sign(m.valor) ? 0 : 1;
      return sa - sb || Math.abs(a.valor - m.valor) - Math.abs(b.valor - m.valor);
    });
  }, [libros, m.valor]);
  const suma = (libros ?? []).filter((l) => elegidas.has(l.id)).reduce((s, l) => s + l.valor, 0);
  const dif = Math.round((m.valor - suma) * 100) / 100;

  const conciliar = () =>
    accion(
      () => api.post(`/conciliacion/movimientos/${m.id}/conciliar`, { lineaIds: [...elegidas], cuentaDiferencia: Math.abs(dif) >= 0.01 ? cuentaDif : undefined }),
      "Conciliado",
    );

  return (
    <div className="cc-panel">
      <div className="ct-acciones">
        <strong>Elige lo que explica este movimiento</strong>
        <input type="search" placeholder="Buscar por descripción…" value={texto} onChange={(e) => setTexto(e.target.value)} style={{ maxWidth: 240, marginLeft: "auto" }} />
        <button type="button" className="ct-icono-btn" onClick={cerrar} aria-label="Cerrar"><X size={15} /></button>
      </div>
      <div className="cc-panel-lista">
        {!libros ? (
          <div style={{ padding: 12 }}>Buscando…</div>
        ) : lista.length === 0 ? (
          <div style={{ padding: 12, color: "var(--text-muted)" }}>No hay movimientos sin conciliar cerca de esa fecha. Usa “Crear en CENTRALA”.</div>
        ) : (
          lista.map((l) => (
            <label className="cc-panel-fila" key={l.id}>
              <input
                type="checkbox"
                checked={elegidas.has(l.id)}
                onChange={(e) =>
                  setElegidas((s) => {
                    const n = new Set(s);
                    if (e.target.checked) n.add(l.id);
                    else n.delete(l.id);
                    return n;
                  })
                }
              />
              <span>{fechaCorta(l.fecha)}</span>
              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={l.descripcion}>
                {l.descripcion}
                {l.medio ? <small style={{ color: "var(--text-muted)" }}> · {l.medio.toLowerCase()}</small> : null}
                {l.sinCuenta ? <small style={{ color: "#b77800" }}> · sin cuenta asignada</small> : null}
              </span>
              <b className={l.valor > 0 ? "pos-num" : "neg-num"}>{pesos(l.valor)}</b>
            </label>
          ))
        )}
      </div>
      <div className="cc-panel-pie">
        <span>
          Banco <b>{pesos(m.valor)}</b> · Elegido <b>{pesos(suma)}</b> ·{" "}
          {Math.abs(dif) < 0.01 ? <b className="pos-num">Cuadra ✓</b> : <b className="neg-num">Diferencia {pesos(dif)}</b>}
        </span>
        <span className="ct-acciones">
          {Math.abs(dif) >= 0.01 && elegidas.size > 0 && (
            <select value={cuentaDif} onChange={(e) => setCuentaDif(e.target.value)} style={{ maxWidth: 240 }}>
              <option value="530515">La diferencia es comisión</option>
              <option value="530505">La diferencia es gasto bancario</option>
              <option value="531595">La diferencia es un faltante</option>
              <option value="429595">La diferencia es otro ingreso</option>
            </select>
          )}
          <button type="button" disabled={!elegidas.size || ocupado} onClick={conciliar}>
            <Link2 size={14} style={{ marginRight: 5 }} /> Conciliar
          </button>
        </span>
      </div>
    </div>
  );
}

function PanelCrear({
  m,
  cuenta,
  plan,
  ocupado,
  accion,
  cerrar,
}: {
  m: Movimiento;
  cuenta: ResumenCuenta;
  plan: CuentaContable[];
  ocupado: boolean;
  accion: (fn: () => Promise<unknown>, ok?: string) => void;
  cerrar: () => void;
}) {
  const atajos = m.valor < 0 ? ATAJOS_SALE : ATAJOS_ENTRA;
  const [cuentaId, setCuentaId] = useState(() => plan.find((c) => c.codigo === atajos[0].codigo)?.id ?? "");
  const [descripcion, setDescripcion] = useState(m.descripcion);
  const [recordar, setRecordar] = useState(false);
  const [palabra, setPalabra] = useState(() =>
    m.descripcion
      .replace(/[0-9#*$.,:/-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toUpperCase(),
  );
  const otrasCuentas = plan.filter((c) => c.cuentaBancariaId && c.cuentaBancariaId !== cuenta.id);
  const elegida = plan.find((c) => c.id === cuentaId);

  const crear = () =>
    accion(
      () => api.post(`/conciliacion/movimientos/${m.id}/crear`, { cuentaId, descripcion, recordar, palabra: recordar ? palabra : undefined }),
      recordar ? "Creado y guardado como regla" : "Creado en CENTRALA",
    );

  return (
    <div className="cc-panel">
      <div className="ct-acciones">
        <strong>{m.valor < 0 ? "¿En qué se fue esta plata?" : "¿De dónde vino esta plata?"}</strong>
        <button type="button" className="ct-icono-btn" onClick={cerrar} aria-label="Cerrar" style={{ marginLeft: "auto" }}><X size={15} /></button>
      </div>
      <div className="cc-filtros">
        {atajos.map((a) => {
          const c = plan.find((x) => x.codigo === a.codigo);
          if (!c) return null;
          return (
            <button key={a.codigo + a.texto} type="button" className={`cc-chip ${cuentaId === c.id ? "ct-t activo" : "ct-t"}`} onClick={() => setCuentaId(c.id)}>
              {a.texto}
            </button>
          );
        })}
        {otrasCuentas.map((c) => (
          <button key={c.id} type="button" className={`cc-chip ${cuentaId === c.id ? "ct-t activo" : "ct-t"}`} onClick={() => setCuentaId(c.id)}>
            <ArrowRightLeft size={12} style={{ marginRight: 4 }} /> {m.valor < 0 ? "A" : "Desde"} {c.nombre}
          </button>
        ))}
      </div>
      <div className="ct-form-fila" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <select value={cuentaId} onChange={(e) => setCuentaId(e.target.value)}>
          <option value="">Otra cuenta…</option>
          {plan
            .filter((c) => c.activa && c.cuentaBancariaId !== cuenta.id)
            .map((c) => (
              <option key={c.id} value={c.id}>{c.codigo} · {c.nombre}</option>
            ))}
        </select>
        <input type="text" value={descripcion} onChange={(e) => setDescripcion(e.target.value)} placeholder="Descripción" />
      </div>
      <div className="ct-check">
        <input type="checkbox" checked={recordar} onChange={(e) => setRecordar(e.target.checked)} style={{ width: 16, height: 16 }} />
        Recordar: la próxima vez que el banco diga
        <input type="text" value={palabra} onChange={(e) => setPalabra(e.target.value.toUpperCase())} disabled={!recordar} style={{ maxWidth: 220, padding: "5px 8px" }} />
        hacerlo solo
      </div>
      <div className="cc-panel-pie">
        <span>
          Se registra {pesos(Math.abs(m.valor))} {m.valor < 0 ? "saliendo de" : "entrando a"} <b>{cuenta.nombre}</b>
          {elegida ? <> contra <b>{elegida.nombre}</b></> : null}
        </span>
        <button type="button" disabled={!cuentaId || ocupado} onClick={crear}>
          <Plus size={14} style={{ marginRight: 5 }} /> Crear y conciliar
        </button>
      </div>
    </div>
  );
}

// ================= Cargar extracto =================

function CargarExtracto({ cuenta, alTerminar }: { cuenta: ResumenCuenta; alTerminar: () => void }) {
  const [formato, setFormato] = useState("auto");
  const [archivo, setArchivo] = useState<File | null>(null);
  const [hoja, setHoja] = useState<Hoja | null>(null);
  const [mapeo, setMapeo] = useState<Mapeo>(MAPEO_VACIO);
  const [saldoFinal, setSaldoFinal] = useState("");
  const [encima, setEncima] = useState(false);
  const [subiendo, setSubiendo] = useState(false);
  const [extractos, setExtractos] = useState<any[]>([]);
  const entrada = useRef<HTMLInputElement>(null);
  const fmt = FORMATOS.find((f) => f.id === formato)!;

  const cargarExtractos = useCallback(() => {
    api.get(`/conciliacion/cuentas/${cuenta.id}/extractos`).then(({ data }) => setExtractos(data)).catch(() => {});
  }, [cuenta.id]);
  useEffect(() => cargarExtractos(), [cargarExtractos]);

  const abrir = async (f: File) => {
    try {
      const h = await leerArchivo(f);
      if (!h.filas.length) throw new Error("El archivo está vacío");
      setArchivo(f);
      setHoja(h);
      const m = detectarMapeo(h);
      setMapeo(m);
      const conv = convertir(h, m);
      const ultimoSaldo = [...conv.filas].reverse().find((x) => x.saldo != null)?.saldo;
      setSaldoFinal(ultimoSaldo != null ? String(ultimoSaldo) : "");
    } catch (e) {
      avisar(e instanceof Error ? `No pude leer el archivo: ${e.message}` : "No pude leer el archivo", { titulo: "Archivo no válido" });
    }
  };

  const resultado = useMemo(() => (hoja ? convertir(hoja, mapeo, fmt.id === "auto" ? undefined : fmt.nombre) : null), [hoja, mapeo, fmt]);
  const entradas = resultado?.filas.filter((f) => f.valor > 0).reduce((s, f) => s + f.valor, 0) ?? 0;
  const salidas = resultado?.filas.filter((f) => f.valor < 0).reduce((s, f) => s + f.valor, 0) ?? 0;
  const fechas = resultado?.filas.map((f) => f.fecha).sort() ?? [];

  const subir = async () => {
    if (!resultado || !archivo) return;
    setSubiendo(true);
    try {
      const { data } = await api.post(`/conciliacion/cuentas/${cuenta.id}/importar`, {
        nombreArchivo: archivo.name,
        formato: fmt.id === "auto" ? null : fmt.nombre,
        saldoFinal: saldoFinal.trim() ? Number(saldoFinal) : null,
        filas: resultado.filas,
      });
      notif.exito(
        "Extracto cargado",
        6000,
        `${data.nuevos} nuevo(s)${data.repetidos ? `, ${data.repetidos} ya estaban` : ""} · ${data.conciliados} conciliado(s) solos · ${data.sugeridos} por confirmar`,
      );
      setArchivo(null);
      setHoja(null);
      alTerminar();
    } catch (e) {
      avisar(mensajeError(e));
    } finally {
      setSubiendo(false);
    }
  };

  const borrarExtracto = async (id: string, nombre: string) => {
    if (!(await confirmar(`¿Eliminar el extracto "${nombre}" y sus movimientos pendientes?`, { titulo: "Eliminar extracto", textoSi: "Eliminar" }))) return;
    try {
      await api.delete(`/conciliacion/extractos/${id}`);
      cargarExtractos();
      alTerminar();
    } catch (e) {
      avisar(mensajeError(e));
    }
  };

  const columnas = hoja?.encabezados ?? [];
  const campo = (k: keyof Omit<Mapeo, "invertir">, t: string, opcional = true) => (
    <div>
      <label>{t}</label>
      <select value={mapeo[k]} onChange={(e) => setMapeo({ ...mapeo, [k]: Number(e.target.value) })}>
        <option value={-1}>{opcional ? "— No tiene —" : "— Elige —"}</option>
        {columnas.map((c, i) => (
          <option key={i} value={i}>{c}</option>
        ))}
      </select>
    </div>
  );

  return (
    <>
      {!hoja ? (
        <div className="cc-carga">
          <div className="ct-form">
            <strong>1. ¿De dónde es el archivo?</strong>
            <div className="cc-formatos">
              {FORMATOS.map((f) => (
                <button key={f.id} type="button" className={`cc-formato ${formato === f.id ? "ct-t activo" : "ct-t"}`} onClick={() => setFormato(f.id)}>
                  {f.nombre}
                  <small>{f.id === "auto" ? "recomendado" : f.tipo === "datafono" ? "datáfono" : f.tipo}</small>
                </button>
              ))}
            </div>
            <div className="ct-aviso info" style={{ fontSize: 13 }}>
              <FileSpreadsheet size={16} />
              <div>{fmt.pista}</div>
            </div>
          </div>
          <div className="ct-form">
            <strong>2. Sube el Excel o CSV</strong>
            <div
              className={`cc-soltar ${encima ? "encima" : ""}`}
              onClick={() => entrada.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setEncima(true);
              }}
              onDragLeave={() => setEncima(false)}
              onDrop={(e) => {
                e.preventDefault();
                setEncima(false);
                const f = e.dataTransfer.files[0];
                if (f) abrir(f);
              }}
            >
              <Upload size={30} />
              <strong>Arrastra aquí el archivo o toca para elegirlo</strong>
              <span>Excel (.xlsx, .xls) o CSV. Puedes subir el mismo mes dos veces: lo repetido no se duplica.</span>
              <input
                ref={entrada}
                type="file"
                accept=".xlsx,.xls,.csv,.txt"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) abrir(f);
                  e.target.value = "";
                }}
              />
            </div>
            <div className="ct-aviso info" style={{ fontSize: 13 }}>
              <CreditCard size={16} />
              <div>
                ¿Datáfono o pasarela (Bold, Redeban, Credibanco, Wompi…)? Crea una cuenta para él en <b>Cuentas bancarias</b> y sube aquí su reporte de ventas: CENTRALA cruza cada venta y registra las comisiones.
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="ct-form">
          <div className="ct-acciones">
            <strong>
              <FileSpreadsheet size={16} style={{ verticalAlign: -3, marginRight: 6 }} />
              {archivo?.name} · {fmt.nombre}
            </strong>
            <button type="button" className="secondary" style={{ marginLeft: "auto" }} onClick={() => { setHoja(null); setArchivo(null); }}>
              Cambiar archivo
            </button>
          </div>
          <span style={{ fontSize: 13.5, color: "var(--text-muted)" }}>
            Revisa que cada dato esté en su columna. CENTRALA ya eligió las que encontró{hoja.filaEncabezado < 0 ? " (el archivo no trae títulos, así que las dedujo por su contenido)" : ""}.
          </span>
          <div className="cc-mapeo">
            {campo("fecha", "Fecha", false)}
            {campo("descripcion", "Descripción", false)}
            {campo("valor", "Valor (con signo)")}
            {campo("debito", "Débitos / salidas")}
            {campo("credito", "Créditos / entradas")}
            {campo("referencia", "Referencia")}
            {campo("saldo", "Saldo")}
            {campo("comision", "Comisión (datáfono)")}
          </div>
          <div className="ct-check">
            <input type="checkbox" checked={mapeo.invertir} onChange={(e) => setMapeo({ ...mapeo, invertir: e.target.checked })} style={{ width: 16, height: 16 }} />
            Invertir signos (si las salidas aparecen como entradas)
          </div>

          {resultado && (
            <>
              <div className="ct-kpis">
                <div className="ct-kpi"><span>Movimientos</span><strong>{resultado.filas.length}</strong><small>{fechas.length ? `del ${fechaCorta(fechas[0])} al ${fechaCorta(fechas[fechas.length - 1])}` : "sin fechas"}</small></div>
                <div className="ct-kpi"><span>Entradas</span><strong className="pos-num">{pesos(entradas)}</strong></div>
                <div className="ct-kpi"><span>Salidas</span><strong className="neg-num">{pesos(salidas)}</strong></div>
                <div className="ct-kpi">
                  <span>Saldo final del extracto</span>
                  <input type="number" value={saldoFinal} onChange={(e) => setSaldoFinal(e.target.value)} placeholder="Opcional" style={{ marginTop: 6 }} />
                </div>
              </div>
              {resultado.descartadas > 0 && (
                <small style={{ color: "var(--text-muted)" }}>{resultado.descartadas} fila(s) sin fecha o sin valor se saltaron (títulos, totales, filas vacías).</small>
              )}
              <div className="ct-tabla-caja">
                <div className="ct-tabla-scroll">
                  <table className="ct-tabla">
                    <thead>
                      <tr>
                        <th>Fecha</th>
                        <th>Descripción</th>
                        <th>Referencia</th>
                        <th className="num">Valor</th>
                        <th className="num">Saldo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {resultado.filas.slice(0, 8).map((f, i) => (
                        <tr key={i}>
                          <td>{fechaCorta(f.fecha)}</td>
                          <td>{f.descripcion}</td>
                          <td>{f.referencia ?? ""}</td>
                          <td className={`num ${f.valor > 0 ? "pos-num" : "neg-num"}`}>{pesos(f.valor)}</td>
                          <td className="num">{f.saldo != null ? pesos(f.saldo) : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {resultado.filas.length > 8 && <div className="ct-pie">y {resultado.filas.length - 8} movimientos más</div>}
              </div>
            </>
          )}
          <div className="ct-acciones">
            <button type="button" disabled={!resultado?.filas.length || subiendo} onClick={subir} style={{ marginLeft: "auto" }}>
              <Sparkles size={15} style={{ marginRight: 6 }} />
              {subiendo ? "Cargando y cruzando…" : `Cargar ${resultado?.filas.length ?? 0} movimientos y conciliar`}
            </button>
          </div>
        </div>
      )}

      {extractos.length > 0 && (
        <div className="ct-tabla-caja">
          <div className="ct-tabla-scroll">
            <table className="ct-tabla">
              <thead>
                <tr>
                  <th>Archivo</th>
                  <th>Periodo</th>
                  <th className="num">Nuevos</th>
                  <th className="num">Repetidos</th>
                  <th>Cargado</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {extractos.map((e) => (
                  <tr key={e.id}>
                    <td>{e.nombreArchivo}{e.formato ? <small style={{ color: "var(--text-muted)" }}> · {e.formato}</small> : null}</td>
                    <td>{e.fechaDesde ? `${fechaCorta(e.fechaDesde)} – ${fechaCorta(e.fechaHasta)}` : ""}</td>
                    <td className="num">{e.nuevos}</td>
                    <td className="num">{e.repetidos}</td>
                    <td>{new Date(e.creadoEn).toLocaleString("es-CO", { dateStyle: "medium", timeStyle: "short" })}</td>
                    <td>
                      <button type="button" className="ct-icono-btn" onClick={() => borrarExtracto(e.id, e.nombreArchivo)} aria-label="Eliminar extracto">
                        <Trash2 size={15} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

// ================= Reporte y cierre =================

interface Rep {
  mes: string;
  corte: string;
  saldoExtracto: number;
  fuenteSaldo: string;
  saldoLibros: number;
  depositosTransito: { fecha: string; descripcion: string; valor: number }[];
  pagosPendientes: { fecha: string; descripcion: string; valor: number }[];
  abonosNoRegistrados: { fecha: string; descripcion: string; valor: number }[];
  cargosNoRegistrados: { fecha: string; descripcion: string; valor: number }[];
  extractoAjustado: number;
  librosAjustado: number;
  diferencia: number;
  cerrado: { fecha: string; diferencia: number } | null;
}

function Reporte({ cuenta, puedeAdministrar }: { cuenta: ResumenCuenta; puedeAdministrar: boolean }) {
  const [mes, setMes] = useState(cuenta.ultimoExtracto?.hasta?.slice(0, 7) ?? mesActual());
  const [saldoManual, setSaldoManual] = useState("");
  const [rep, setRep] = useState<Rep | null>(null);

  const cargar = useCallback(() => {
    setRep(null);
    api
      .get(`/conciliacion/cuentas/${cuenta.id}/reporte`, { params: { mes, saldoExtracto: saldoManual || undefined } })
      .then(({ data }) => setRep(data))
      .catch((e) => avisar(mensajeError(e)));
  }, [cuenta.id, mes, saldoManual]);
  useEffect(() => {
    const t = setTimeout(cargar, saldoManual ? 400 : 0);
    return () => clearTimeout(t);
  }, [cargar, saldoManual]);

  const sum = (l: { valor: number }[]) => l.reduce((s, x) => s + x.valor, 0);

  const cerrar = async () => {
    if (!rep) return;
    const conDif = Math.abs(rep.diferencia) >= 1;
    const ok = await confirmar(
      conDif
        ? `Todavía hay una diferencia de ${pesos(rep.diferencia)}. ¿Cerrar el mes de todas formas? Quedará anotada.`
        : "Al cerrar el mes, sus conciliaciones ya no se pueden deshacer (puedes reabrirlo si lo necesitas).",
      { titulo: `Cerrar ${mes}`, textoSi: "Cerrar el mes" },
    );
    if (!ok) return;
    try {
      await api.post(`/conciliacion/cuentas/${cuenta.id}/cerrar`, { mes, saldoExtracto: saldoManual ? Number(saldoManual) : null, aunConDiferencia: conDif });
      notif.exito("Mes cerrado", 3000);
      cargar();
    } catch (e) {
      avisar(mensajeError(e));
    }
  };

  const reabrir = async () => {
    if (!(await confirmar(`¿Reabrir ${mes}? Podrás volver a cambiar sus conciliaciones.`, { titulo: "Reabrir mes", textoSi: "Reabrir" }))) return;
    try {
      await api.delete(`/conciliacion/cuentas/${cuenta.id}/cierres/${mes}`);
      cargar();
    } catch (e) {
      avisar(mensajeError(e));
    }
  };

  const exportar = () => {
    if (!rep) return;
    const bloque = (t: string, l: { fecha: string; descripcion: string; valor: number }[]) => [[t], ...l.map((x) => [x.fecha, x.descripcion, x.valor]), []];
    exportarLibroExcel(`conciliacion_${cuenta.nombre}_${mes}`, [
      {
        nombre: "Conciliación",
        anchos: [14, 50, 16],
        filas: [
          [`Conciliación bancaria · ${cuenta.nombre} · ${mes}`],
          [],
          ["", "Saldo según extracto", rep.saldoExtracto],
          ["", "(+) Consignaciones en tránsito", sum(rep.depositosTransito)],
          ["", "(-) Pagos registrados no cobrados", sum(rep.pagosPendientes)],
          ["", "Saldo extracto ajustado", rep.extractoAjustado],
          [],
          ["", "Saldo según CENTRALA", rep.saldoLibros],
          ["", "(+) Abonos del banco no registrados", sum(rep.abonosNoRegistrados)],
          ["", "(-) Cargos del banco no registrados", sum(rep.cargosNoRegistrados)],
          ["", "Saldo CENTRALA ajustado", rep.librosAjustado],
          [],
          ["", "Diferencia", rep.diferencia],
          [],
          ...bloque("Consignaciones en tránsito", rep.depositosTransito),
          ...bloque("Pagos no cobrados", rep.pagosPendientes),
          ...bloque("Abonos del banco no registrados", rep.abonosNoRegistrados),
          ...bloque("Cargos del banco no registrados", rep.cargosNoRegistrados),
        ],
      },
    ]);
  };

  const Detalle = ({ titulo, lista }: { titulo: string; lista: { fecha: string; descripcion: string; valor: number }[] }) =>
    lista.length ? (
      <details className="cc-detalle">
        <summary>{titulo} ({lista.length})</summary>
        {lista.map((x, i) => (
          <div className="cc-sub" key={i}>
            <span>{fechaCorta(x.fecha)} · {x.descripcion}</span>
            <b>{pesos(x.valor)}</b>
          </div>
        ))}
      </details>
    ) : null;

  return (
    <>
      <div className="ct-acciones">
        <input type="month" value={mes} onChange={(e) => setMes(e.target.value)} style={{ maxWidth: 180 }} />
        <input type="number" placeholder="Saldo del extracto (si no cuadra el que leí)" value={saldoManual} onChange={(e) => setSaldoManual(e.target.value)} style={{ maxWidth: 320 }} />
        <span className="ct-acciones" style={{ marginLeft: "auto" }}>
          <button type="button" className="secondary" onClick={exportar} disabled={!rep}>
            <Download size={15} style={{ marginRight: 6 }} /> Excel
          </button>
          {puedeAdministrar && rep && (rep.cerrado ? (
            <button type="button" className="secondary" onClick={reabrir}>
              <Unlock size={15} style={{ marginRight: 6 }} /> Reabrir mes
            </button>
          ) : (
            <button type="button" onClick={cerrar}>
              <Lock size={15} style={{ marginRight: 6 }} /> Cerrar el mes
            </button>
          ))}
        </span>
      </div>
      {!rep ? (
        <Esqueleto />
      ) : (
        <div className="cc-reporte">
          <div className={`cc-resultado ${Math.abs(rep.diferencia) < 1 ? "ok" : "mal"}`}>
            {Math.abs(rep.diferencia) < 1 ? <CheckCircle2 size={26} /> : <AlertTriangle size={26} />}
            <div style={{ flex: 1 }}>
              {Math.abs(rep.diferencia) < 1 ? "El banco y CENTRALA cuadran" : "Hay una diferencia por revisar"}
              <div style={{ fontWeight: 500, fontSize: 13 }}>
                Corte al {fechaCorta(rep.corte)} · saldo del banco tomado de: {rep.fuenteSaldo}
                {rep.cerrado ? ` · Mes cerrado el ${new Date(rep.cerrado.fecha).toLocaleDateString("es-CO")}` : ""}
              </div>
            </div>
            <strong>{pesos(rep.diferencia)}</strong>
          </div>
          <div className="cc-cuadro">
            <h4>Según el banco</h4>
            <div className="cc-renglon"><span>Saldo del extracto</span><b>{pesos(rep.saldoExtracto)}</b></div>
            <div className="cc-renglon"><span>(+) Consignaciones en tránsito</span><b>{pesos(sum(rep.depositosTransito))}</b></div>
            <div className="cc-renglon"><span>(−) Pagos registrados no cobrados</span><b>{pesos(sum(rep.pagosPendientes))}</b></div>
            <div className="cc-renglon total"><span>Saldo ajustado</span><b>{pesos(rep.extractoAjustado)}</b></div>
            <Detalle titulo="Consignaciones en tránsito" lista={rep.depositosTransito} />
            <Detalle titulo="Pagos no cobrados" lista={rep.pagosPendientes} />
          </div>
          <div className="cc-cuadro">
            <h4>Según CENTRALA</h4>
            <div className="cc-renglon"><span>Saldo en libros</span><b>{pesos(rep.saldoLibros)}</b></div>
            <div className="cc-renglon"><span>(+) Abonos del banco sin registrar</span><b>{pesos(sum(rep.abonosNoRegistrados))}</b></div>
            <div className="cc-renglon"><span>(−) Cargos del banco sin registrar</span><b>{pesos(sum(rep.cargosNoRegistrados))}</b></div>
            <div className="cc-renglon total"><span>Saldo ajustado</span><b>{pesos(rep.librosAjustado)}</b></div>
            <Detalle titulo="Abonos sin registrar" lista={rep.abonosNoRegistrados} />
            <Detalle titulo="Cargos sin registrar" lista={rep.cargosNoRegistrados} />
          </div>
        </div>
      )}
    </>
  );
}

// ================= Reglas =================

interface Regla {
  id: string;
  nombre: string;
  patron: string;
  sentido: "CARGO" | "ABONO" | "AMBOS";
  cuentaCodigo: string;
  cuentaNombre: string;
  activa: boolean;
  sistema: boolean;
  usos: number;
}

function Reglas({ plan, puedeAdministrar }: { plan: CuentaContable[]; puedeAdministrar: boolean }) {
  const [reglas, setReglas] = useState<Regla[] | null>(null);
  const [form, setForm] = useState({ nombre: "", patron: "", sentido: "CARGO", cuentaCodigo: "530505" });

  const cargar = () => api.get("/conciliacion/reglas").then(({ data }) => setReglas(data)).catch((e) => avisar(mensajeError(e)));
  useEffect(() => {
    cargar();
  }, []);

  const crear = async () => {
    try {
      await api.post("/conciliacion/reglas", form);
      setForm({ nombre: "", patron: "", sentido: "CARGO", cuentaCodigo: "530505" });
      notif.exito("Regla creada", 3000);
      cargar();
    } catch (e) {
      avisar(mensajeError(e));
    }
  };
  const alternar = async (r: Regla) => {
    await api.patch(`/conciliacion/reglas/${r.id}`, { activa: !r.activa }).catch((e) => avisar(mensajeError(e)));
    cargar();
  };
  const borrar = async (r: Regla) => {
    if (!(await confirmar(`¿Eliminar la regla "${r.nombre}"?`, { titulo: "Eliminar regla", textoSi: "Eliminar" }))) return;
    await api.delete(`/conciliacion/reglas/${r.id}`).catch((e) => avisar(mensajeError(e)));
    cargar();
  };

  if (!reglas) return <Esqueleto />;
  return (
    <>
      <div className="ct-aviso info">
        <Sparkles size={18} />
        <div>
          Cuando el extracto dice alguna de estas palabras, CENTRALA crea el asiento y concilia solo. También aprende: al crear algo a mano, marca “Recordar”.
        </div>
      </div>
      {puedeAdministrar && (
        <div className="ct-form">
          <strong>Nueva regla</strong>
          <div className="cc-mapeo">
            <div>
              <label>Nombre</label>
              <input value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} placeholder="Ej: Pago de internet" />
            </div>
            <div>
              <label>Si el banco dice (separa con |)</label>
              <input value={form.patron} onChange={(e) => setForm({ ...form, patron: e.target.value.toUpperCase() })} placeholder="CLARO|TIGO|ETB" />
            </div>
            <div>
              <label>Cuando</label>
              <select value={form.sentido} onChange={(e) => setForm({ ...form, sentido: e.target.value })}>
                <option value="CARGO">Sale plata</option>
                <option value="ABONO">Entra plata</option>
                <option value="AMBOS">Las dos</option>
              </select>
            </div>
            <div>
              <label>Va a la cuenta</label>
              <select value={form.cuentaCodigo} onChange={(e) => setForm({ ...form, cuentaCodigo: e.target.value })}>
                {plan.filter((c) => c.activa && !c.cuentaBancariaId).map((c) => (
                  <option key={c.id} value={c.codigo}>{c.codigo} · {c.nombre}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="ct-acciones">
            <button type="button" onClick={crear} disabled={form.nombre.trim().length < 2 || form.patron.trim().length < 2}>
              <Plus size={15} style={{ marginRight: 6 }} /> Crear regla
            </button>
          </div>
        </div>
      )}
      <div className="ct-tabla-caja">
        <div className="ct-tabla-scroll">
          <table className="ct-tabla">
            <thead>
              <tr>
                <th>Regla</th>
                <th>Si el banco dice</th>
                <th>Cuando</th>
                <th>Cuenta</th>
                <th className="num">Usos</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {reglas.map((r) => (
                <tr key={r.id} style={{ opacity: r.activa ? 1 : 0.5 }}>
                  <td>
                    <b>{r.nombre}</b> {r.sistema ? <span className="ct-origen">CENTRALA</span> : <span className="ct-origen MANUAL">Tuya</span>}
                  </td>
                  <td style={{ maxWidth: 320, fontSize: 12.5 }}>{r.patron.split("|").join(" · ")}</td>
                  <td>{r.sentido === "CARGO" ? "Sale" : r.sentido === "ABONO" ? "Entra" : "Ambas"}</td>
                  <td><span className="cod">{r.cuentaCodigo}</span> {r.cuentaNombre}</td>
                  <td className="num">{r.usos}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {puedeAdministrar && (
                      <>
                        <button type="button" className="secondary" style={{ padding: "5px 10px", fontSize: 12.5 }} onClick={() => alternar(r)}>
                          {r.activa ? "Apagar" : "Encender"}
                        </button>{" "}
                        {!r.sistema && (
                          <button type="button" className="ct-icono-btn" onClick={() => borrar(r)} aria-label="Eliminar regla">
                            <Trash2 size={15} />
                          </button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
