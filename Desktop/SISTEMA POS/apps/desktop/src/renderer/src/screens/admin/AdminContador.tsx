import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";
import { mensajeError } from "../../lib/errores";
import { exportarExcelHojas } from "../../lib/export";
import { AdminPagina, fechaCorta, pesos } from "./AdminNav";

// Reporte mensual para el contador: cobros de CENTRALA, tratamiento de IVA, facturas emitidas,
// cupones y comisiones de Wompi (estimadas), en un Excel.

interface Cobro {
  fecha: string;
  cliente: string;
  nit: string;
  concepto: string;
  tratamientoIva: string;
  base: number;
  iva: number;
  total: number;
  descuentoCupon: number;
  cupon: string;
  medio: string;
  referencia: string;
  transaccion: string;
  comisionWompiEstimada: number;
  netoEstimado: number;
  factura: string;
  cufe: string;
}
interface Reporte {
  mes: string;
  emisor: string | null;
  cobros: Cobro[];
  resumen: {
    cobros: number;
    totalCobrado: number;
    baseExcluida: number;
    baseGravada: number;
    ivaGenerado: number;
    descuentosCupones: number;
    comisionesWompiEstimadas: number;
    netoEstimado: number;
    sinFactura: number;
  };
}

function mesAnterior() {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export default function AdminContador() {
  const [mes, setMes] = useState(mesAnterior());
  const [r, setR] = useState<Reporte | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);

  const cargar = useCallback(async () => {
    if (!/^\d{4}-\d{2}$/.test(mes)) return;
    setCargando(true);
    setError(null);
    try {
      const { data } = await api.get<Reporte>("/admin/reporte-contable", { params: { mes } });
      setR(data);
    } catch (err) {
      setError(mensajeError(err, "No se pudo generar el reporte"));
    } finally {
      setCargando(false);
    }
  }, [mes]);
  useEffect(() => {
    cargar();
  }, [cargar]);

  async function descargar() {
    if (!r) return;
    const s = r.resumen;
    await exportarExcelHojas(`centrala-reporte-contador-${r.mes}`, [
      {
        nombre: "Resumen",
        filas: [
          { Concepto: "Mes", Valor: r.mes },
          { Concepto: "Empresa que factura", Valor: r.emisor ?? "—" },
          { Concepto: "Número de cobros", Valor: s.cobros },
          { Concepto: "Total cobrado", Valor: s.totalCobrado },
          { Concepto: "Base excluida de IVA (suscripciones SaaS, art. 476 num. 21 ET)", Valor: s.baseExcluida },
          { Concepto: "Base gravada (paquetes de facturación electrónica)", Valor: s.baseGravada },
          { Concepto: "IVA generado (19%)", Valor: s.ivaGenerado },
          { Concepto: "Descuentos por cupones", Valor: s.descuentosCupones },
          { Concepto: "Comisiones Wompi (estimadas: 2,65% + $700 + IVA)", Valor: s.comisionesWompiEstimadas },
          { Concepto: "Neto estimado recibido", Valor: s.netoEstimado },
          { Concepto: "Cobros sin factura electrónica", Valor: s.sinFactura },
          { Concepto: "Nota", Valor: "Las comisiones de Wompi son estimadas; las reales están en la factura mensual de Wompi. Las retenciones que te practiquen los clientes no se registran aquí: revisa sus certificados." },
        ],
      },
      {
        nombre: "Cobros",
        filas: r.cobros.map((c) => ({
          Fecha: fechaCorta(c.fecha),
          Cliente: c.cliente,
          NIT: c.nit,
          Concepto: c.concepto,
          IVA: c.tratamientoIva,
          Base: c.base,
          "Valor IVA": c.iva,
          Total: c.total,
          "Descuento cupón": c.descuentoCupon,
          Cupón: c.cupon,
          Medio: c.medio,
          "Comisión Wompi (est.)": c.comisionWompiEstimada,
          "Neto (est.)": c.netoEstimado,
          "Factura electrónica": c.factura,
          CUFE: c.cufe,
          Referencia: c.referencia,
          Transacción: c.transaccion,
        })),
      },
    ]);
  }

  const s = r?.resumen;
  return (
    <AdminPagina
      titulo="Reporte para el contador"
      descripcion="Todos tus cobros del mes, con su IVA, facturas emitidas, cupones y comisiones de Wompi. Descárgalo en Excel y envíaselo."
      acciones={
        <>
          <input type="month" value={mes} onChange={(e) => setMes(e.target.value)} className="ap-mes" />
          <button onClick={descargar} disabled={!r || cargando || r.cobros.length === 0}>
            📊 Descargar Excel
          </button>
        </>
      }
    >
      {error && <p className="error-text">{error}</p>}
      {cargando && <p className="ap-vacio">Generando…</p>}
      {s && !cargando && (
        <>
          <div className="ap-kpis">
            <div className="card ap-kpi">
              <span>Total cobrado</span>
              <strong>{pesos(s.totalCobrado)}</strong>
              <small>{s.cobros} cobro(s)</small>
            </div>
            <div className="card ap-kpi">
              <span>Excluido de IVA</span>
              <strong>{pesos(s.baseExcluida)}</strong>
              <small>Suscripciones (SaaS)</small>
            </div>
            <div className="card ap-kpi">
              <span>Gravado · IVA</span>
              <strong>{pesos(s.baseGravada)}</strong>
              <small>IVA generado: {pesos(s.ivaGenerado)}</small>
            </div>
            <div className="card ap-kpi">
              <span>Neto estimado</span>
              <strong>{pesos(s.netoEstimado)}</strong>
              <small>Comisiones Wompi (est.): {pesos(s.comisionesWompiEstimadas)}</small>
            </div>
          </div>
          {s.sinFactura > 0 && (
            <p className="fe-aviso fe-aviso-alerta">
              ⚠️ {s.sinFactura} cobro(s) de este mes no tienen factura electrónica. Puedes facturarlos desde la ficha de cada cliente (pestaña Pagos) cuando tu cuenta de TFactura esté conectada.
            </p>
          )}
          <div className="card">
            {r!.cobros.length === 0 ? (
              <p className="ap-vacio">No hubo cobros en este mes.</p>
            ) : (
              <div className="ap-tabla-scroll">
                <table className="ap-tabla">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Cliente</th>
                      <th>Concepto</th>
                      <th>IVA</th>
                      <th>Total</th>
                      <th>Medio</th>
                      <th>Factura</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r!.cobros.map((c) => (
                      <tr key={c.referencia}>
                        <td>{fechaCorta(c.fecha)}</td>
                        <td>
                          {c.cliente}
                          <div className="celda-sub">{c.nit}</div>
                        </td>
                        <td>
                          {c.concepto}
                          {c.cupon && <div className="celda-sub">Cupón {c.cupon}: −{pesos(c.descuentoCupon)}</div>}
                        </td>
                        <td>{c.tratamientoIva}</td>
                        <td>{pesos(c.total)}</td>
                        <td>{c.medio}</td>
                        <td>{c.factura}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </AdminPagina>
  );
}
