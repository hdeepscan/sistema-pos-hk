import { useMemo, useState } from "react";
import {
  calcularNomina,
  NOVEDADES_VACIAS,
  TIPOS_HORA,
  type NovedadesNomina,
  type ParametrosNomina,
  type ResultadoNomina,
} from "@sistema-pos/shared";
import { api } from "../../lib/api";
import { mensajeError } from "../../lib/errores";

// Novedades de un trabajador en una liquidación (horas extra, recargos, incapacidades, licencias,
// vacaciones, ausencias, bonificaciones y deducciones) con la colilla calculada en vivo.

export interface LineaLiquidacion {
  id: string;
  empleadoId: string;
  empleado: {
    nombre: string;
    documento: string;
    tipoDocumento: string;
    cargo: string | null;
    salarioBasico: number;
    auxilioTransporte: "AUTO" | "SI" | "NO";
    arlClase: number;
    tipoContrato: string;
    diasEnPeriodo?: number;
    banco?: string | null;
    numeroCuenta?: string | null;
    tipoCuenta?: string | null;
  };
  novedades: NovedadesNomina;
  calculo: ResultadoNomina;
  neto: number;
}

export const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-CO")}`;

const TIPOS_DEDUCCION = [
  { v: "LIBRANZA", t: "Libranza" },
  { v: "PRESTAMO", t: "Préstamo / anticipo" },
  { v: "EMBARGO", t: "Embargo" },
  { v: "RETENCION", t: "Retención en la fuente" },
  { v: "OTRA", t: "Otra" },
] as const;

export function Colilla({ c, compacta = false }: { c: ResultadoNomina; compacta?: boolean }) {
  const [verCosto, setVerCosto] = useState(false);
  return (
    <div className="nom-colilla">
      <div className="nom-colilla-bloque">
        <h6>Devengado</h6>
        {c.devengados.map((d, i) => (
          <div key={i} className="nom-colilla-fila">
            <span>
              {d.concepto}
              {d.detalle && !compacta && <small>{d.detalle}</small>}
            </span>
            <span>{pesos(d.valor)}</span>
          </div>
        ))}
        <div className="nom-colilla-fila total">
          <span>Total devengado</span>
          <span>{pesos(c.totalDevengado)}</span>
        </div>
      </div>
      <div className="nom-colilla-bloque">
        <h6>Deducciones</h6>
        {c.deducciones.length === 0 && <div className="nom-colilla-fila">Sin deducciones</div>}
        {c.deducciones.map((d, i) => (
          <div key={i} className="nom-colilla-fila">
            <span>
              {d.concepto}
              {d.detalle && !compacta && <small>{d.detalle}</small>}
            </span>
            <span>-{pesos(d.valor)}</span>
          </div>
        ))}
        <div className="nom-colilla-fila total">
          <span>Total deducciones</span>
          <span>-{pesos(c.totalDeducciones)}</span>
        </div>
      </div>
      <div className="nom-colilla-neto">
        <span>Neto a pagar</span>
        <strong>{pesos(c.neto)}</strong>
      </div>
      {!compacta && (
        <>
          <button type="button" className="nom-link" onClick={() => setVerCosto((v) => !v)}>
            {verCosto ? "Ocultar" : "Ver"} costo para la empresa ({pesos(c.costoEmpresa)})
          </button>
          {verCosto && (
            <div className="nom-colilla-bloque">
              <h6>Aportes del empleador</h6>
              {c.aportesEmpleador.map((d, i) => (
                <div key={i} className="nom-colilla-fila">
                  <span>
                    {d.concepto}
                    <small>{d.detalle}</small>
                  </span>
                  <span>{pesos(d.valor)}</span>
                </div>
              ))}
              <h6>Provisiones (prestaciones sociales)</h6>
              {c.provisiones.map((d, i) => (
                <div key={i} className="nom-colilla-fila">
                  <span>
                    {d.concepto}
                    <small>{d.detalle}</small>
                  </span>
                  <span>{pesos(d.valor)}</span>
                </div>
              ))}
              <div className="nom-colilla-fila total">
                <span>Costo total para la empresa</span>
                <span>{pesos(c.costoEmpresa)}</span>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function EditorNovedades({
  periodoId,
  linea,
  parametros,
  diasPeriodo,
  editable,
  onCerrar,
  onGuardado,
}: {
  periodoId: string;
  linea: LineaLiquidacion;
  parametros: ParametrosNomina;
  diasPeriodo: number;
  editable: boolean;
  onCerrar: () => void;
  onGuardado: () => void;
}) {
  const [n, setN] = useState<NovedadesNomina>({ ...NOVEDADES_VACIAS, ...linea.novedades, horas: { ...(linea.novedades?.horas ?? {}) } });
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dias = linea.empleado.diasEnPeriodo ?? diasPeriodo;

  const calculo = useMemo(
    () =>
      calcularNomina(
        {
          salarioBasico: linea.empleado.salarioBasico,
          auxilioTransporte: linea.empleado.auxilioTransporte,
          arlClase: linea.empleado.arlClase,
          tipoContrato: linea.empleado.tipoContrato,
        },
        n,
        parametros,
        { dias }
      ),
    [n, linea, parametros, dias]
  );

  const numero = (v: string) => Math.max(0, Number(v.replace(",", ".")) || 0);

  async function guardar() {
    setGuardando(true);
    setError(null);
    try {
      await api.put(`/nomina/periodos/${periodoId}/lineas/${linea.id}`, n);
      onGuardado();
    } catch (err) {
      setError(mensajeError(err, "No se pudieron guardar las novedades"));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onCerrar}>
      <div className="card nom-editor" onClick={(e) => e.stopPropagation()}>
        <div className="nom-editor-cabecera">
          <div>
            <h4>{linea.empleado.nombre}</h4>
            <p>
              {linea.empleado.cargo ?? "Sin cargo"} · {pesos(linea.empleado.salarioBasico)} mensual · {dias} día(s) en el periodo ·
              hora {pesos(calculo.valorHora)}
            </p>
          </div>
          <button type="button" className="vd-cerrar" onClick={onCerrar} aria-label="Cerrar">
            ×
          </button>
        </div>

        <div className="nom-editor-cuerpo">
          <fieldset disabled={!editable} className="nom-novedades">
            <section>
              <h5>⏱ Horas extra y recargos</h5>
              <div className="nom-horas">
                {TIPOS_HORA.map((t) => (
                  <label key={t.clave}>
                    <span>
                      {t.nombre} <small>+{parametros[t.clave]}%</small>
                    </span>
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      inputMode="decimal"
                      value={n.horas[t.clave] ?? ""}
                      placeholder="0 h"
                      onChange={(e) => setN({ ...n, horas: { ...n.horas, [t.clave]: numero(e.target.value) } })}
                    />
                  </label>
                ))}
              </div>
            </section>

            <section>
              <h5>📅 Días que no trabajó</h5>
              <div className="nom-dias">
                <label>
                  <span>Vacaciones disfrutadas</span>
                  <input type="number" min={0} value={n.vacacionesDias || ""} placeholder="0" onChange={(e) => setN({ ...n, vacacionesDias: numero(e.target.value) })} />
                </label>
                <label>
                  <span>Ausencias sin justificar</span>
                  <input type="number" min={0} value={n.ausenciasDias || ""} placeholder="0" onChange={(e) => setN({ ...n, ausenciasDias: numero(e.target.value) })} />
                </label>
              </div>
              <ListaEditable
                titulo="Incapacidades"
                vacio="Sin incapacidades"
                items={n.incapacidades}
                nuevo={{ tipo: "GENERAL" as const, dias: 1 }}
                onChange={(incapacidades) => setN({ ...n, incapacidades })}
                fila={(it, set) => (
                  <>
                    <select value={it.tipo} onChange={(e) => set({ ...it, tipo: e.target.value as any })}>
                      <option value="GENERAL">Enfermedad general (66,67%)</option>
                      <option value="LABORAL">Accidente / enfermedad laboral (100%)</option>
                      <option value="MATERNIDAD">Licencia maternidad / paternidad (100%)</option>
                    </select>
                    <input type="number" min={0} value={it.dias} onChange={(e) => set({ ...it, dias: numero(e.target.value) })} />
                    <span className="nom-unidad">días</span>
                  </>
                )}
              />
              <ListaEditable
                titulo="Licencias y permisos"
                vacio="Sin licencias ni permisos"
                items={n.licencias}
                nuevo={{ tipo: "REMUNERADA" as const, dias: 1, concepto: "" }}
                onChange={(licencias) => setN({ ...n, licencias })}
                fila={(it, set) => (
                  <>
                    <input placeholder="Motivo (luto, calamidad, cita…)" value={it.concepto ?? ""} onChange={(e) => set({ ...it, concepto: e.target.value })} />
                    <select value={it.tipo} onChange={(e) => set({ ...it, tipo: e.target.value as any })}>
                      <option value="REMUNERADA">Remunerada</option>
                      <option value="NO_REMUNERADA">No remunerada</option>
                    </select>
                    <input type="number" min={0} value={it.dias} onChange={(e) => set({ ...it, dias: numero(e.target.value) })} />
                    <span className="nom-unidad">días</span>
                  </>
                )}
              />
            </section>

            <section>
              <ListaEditable
                titulo="➕ Bonificaciones y comisiones"
                vacio="Sin bonificaciones"
                items={n.bonificaciones}
                nuevo={{ concepto: "", valor: 0, salarial: false }}
                onChange={(bonificaciones) => setN({ ...n, bonificaciones })}
                fila={(it, set) => (
                  <>
                    <input placeholder="Concepto (comisión, bono…)" value={it.concepto} onChange={(e) => set({ ...it, concepto: e.target.value })} />
                    <input type="number" min={0} placeholder="$" value={it.valor || ""} onChange={(e) => set({ ...it, valor: numero(e.target.value) })} />
                    <label className="nom-check" title="Si es salarial suma a la base de salud, pensión y prestaciones (ej. comisiones)">
                      <input type="checkbox" checked={it.salarial} onChange={(e) => set({ ...it, salarial: e.target.checked })} />
                      salarial
                    </label>
                  </>
                )}
              />
              <ListaEditable
                titulo="➖ Otros descuentos"
                vacio="Sin descuentos adicionales (salud y pensión se calculan solos)"
                items={n.deducciones}
                nuevo={{ concepto: "", valor: 0, tipo: "LIBRANZA" as const }}
                onChange={(deducciones) => setN({ ...n, deducciones })}
                fila={(it, set) => (
                  <>
                    <select value={it.tipo ?? "OTRA"} onChange={(e) => set({ ...it, tipo: e.target.value as any })}>
                      {TIPOS_DEDUCCION.map((t) => (
                        <option key={t.v} value={t.v}>
                          {t.t}
                        </option>
                      ))}
                    </select>
                    <input placeholder="Detalle (banco, # crédito…)" value={it.concepto} onChange={(e) => set({ ...it, concepto: e.target.value })} />
                    <input type="number" min={0} placeholder="$" value={it.valor || ""} onChange={(e) => set({ ...it, valor: numero(e.target.value) })} />
                  </>
                )}
              />
            </section>
          </fieldset>

          <aside className="nom-editor-colilla">
            <h5>Colilla de pago</h5>
            <Colilla c={calculo} />
          </aside>
        </div>

        {error && <p className="error-text">{error}</p>}
        <div className="nom-editor-acciones">
          <button type="button" className="secondary" onClick={onCerrar}>
            {editable ? "Cancelar" : "Cerrar"}
          </button>
          {editable && (
            <button type="button" disabled={guardando} onClick={() => void guardar()}>
              {guardando ? "Guardando..." : "Guardar novedades"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function ListaEditable<T>({
  titulo,
  vacio,
  items,
  nuevo,
  onChange,
  fila,
}: {
  titulo: string;
  vacio: string;
  items: T[];
  nuevo: T;
  onChange: (items: T[]) => void;
  fila: (item: T, set: (item: T) => void) => React.ReactNode;
}) {
  return (
    <div className="nom-lista">
      <div className="nom-lista-cabecera">
        <h5>{titulo}</h5>
        <button type="button" className="nom-link" onClick={() => onChange([...items, { ...nuevo }])}>
          + Agregar
        </button>
      </div>
      {items.length === 0 ? (
        <p className="nom-vacio">{vacio}</p>
      ) : (
        items.map((it, i) => (
          <div key={i} className="nom-lista-fila">
            {fila(it, (nuevoItem) => onChange(items.map((x, j) => (j === i ? nuevoItem : x))))}
            <button type="button" className="nom-quitar" aria-label="Quitar" onClick={() => onChange(items.filter((_, j) => j !== i))}>
              ×
            </button>
          </div>
        ))
      )}
    </div>
  );
}
