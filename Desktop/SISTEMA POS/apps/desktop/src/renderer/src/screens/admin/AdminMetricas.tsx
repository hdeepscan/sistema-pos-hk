import { useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "../../lib/api";
import { mensajeError } from "../../lib/errores";
import { AdminPagina, pesos } from "./AdminNav";
import { Esqueleto } from "../../components/Estados";

// Métricas del negocio de CENTRALA: ingresos mes a mes, clientes que entran y que se van,
// conversión de pruebas e ingreso mensual recurrente.

interface Metricas {
  serie: { mes: string; ingresos: number; pagos: number; nuevos: number; perdidos: number }[];
  mrr: number;
  pagando: number;
  totalClientes: number;
  conversion: { evaluables: number; convertidos: number; porcentaje: number | null };
  cancelacionMes: number | null;
  ingresosMes: number;
  ingresosMesAnterior: number;
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const nombreMes = (m: string) => `${MESES[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;
const compacto = (n: number) => (n >= 1_000_000 ? `$${(n / 1_000_000).toFixed(1)} M` : n >= 1000 ? `$${Math.round(n / 1000)} mil` : `$${n}`);

export default function AdminMetricas() {
  const [m, setM] = useState<Metricas | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<Metricas>("/admin/metricas")
      .then(({ data }) => setM(data))
      .catch((err) => setError(mensajeError(err, "No se pudieron cargar las métricas")));
  }, []);

  const variacion = m && m.ingresosMesAnterior > 0 ? Math.round(((m.ingresosMes - m.ingresosMesAnterior) / m.ingresosMesAnterior) * 100) : null;
  const serie = (m?.serie ?? []).map((s) => ({ ...s, nombre: nombreMes(s.mes) }));

  return (
    <AdminPagina titulo="Métricas de CENTRALA" descripcion="Cómo va tu negocio: últimos 12 meses. No incluye tus propios negocios.">
      {error && <p className="error-text">{error}</p>}
      {!m ? (
        !error && <Esqueleto />
      ) : (
        <>
          <div className="ap-kpis">
            <div className="card ap-kpi">
              <span>Ingreso mensual recurrente</span>
              <strong>{pesos(m.mrr)}</strong>
              <small>{m.pagando} clientes pagando (anual ÷ 12, trimestral ÷ 3)</small>
            </div>
            <div className="card ap-kpi">
              <span>Ingresos este mes</span>
              <strong>{pesos(m.ingresosMes)}</strong>
              <small className={variacion === null ? "" : variacion >= 0 ? "ap-sube" : "ap-baja"}>
                {variacion === null ? `Mes pasado: ${pesos(m.ingresosMesAnterior)}` : `${variacion >= 0 ? "↑" : "↓"} ${Math.abs(variacion)}% vs mes pasado`}
              </small>
            </div>
            <div className="card ap-kpi">
              <span>Pruebas que terminan pagando</span>
              <strong>{m.conversion.porcentaje === null ? "—" : `${m.conversion.porcentaje}%`}</strong>
              <small>
                {m.conversion.convertidos} de {m.conversion.evaluables} clientes registrados hace más de 7 días
              </small>
            </div>
            <div className="card ap-kpi">
              <span>Cancelación este mes</span>
              <strong>{m.cancelacionMes === null ? "—" : `${m.cancelacionMes}%`}</strong>
              <small>Clientes que vencieron este mes y no han renovado</small>
            </div>
          </div>

          <div className="card ap-grafica">
            <h3>Ingresos por mes</h3>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={serie} margin={{ top: 10, right: 10, left: 10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="nombre" tick={{ fontSize: 12 }} />
                <YAxis tickFormatter={compacto} tick={{ fontSize: 12 }} width={70} />
                <Tooltip formatter={(v: any) => pesos(Number(v))} labelStyle={{ fontWeight: 700 }} />
                <Bar dataKey="ingresos" name="Ingresos" fill="#2563eb" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="card ap-grafica">
            <h3>Clientes que entran y que se van</h3>
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={serie} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="nombre" tick={{ fontSize: 12 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12 }} width={40} />
                <Tooltip />
                <Legend />
                <Bar dataKey="nuevos" name="Nuevos" fill="#16a34a" radius={[6, 6, 0, 0]} />
                <Bar dataKey="perdidos" name="Se fueron (vencieron sin renovar)" fill="#dc2626" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Detalle por mes</h3>
            <div className="ap-tabla-scroll">
              <table className="ap-tabla">
                <thead>
                  <tr>
                    <th>Mes</th>
                    <th>Ingresos</th>
                    <th>Pagos</th>
                    <th>Clientes nuevos</th>
                    <th>Se fueron</th>
                  </tr>
                </thead>
                <tbody>
                  {[...serie].reverse().map((s) => (
                    <tr key={s.mes}>
                      <td>{s.nombre}</td>
                      <td>{pesos(s.ingresos)}</td>
                      <td>{s.pagos}</td>
                      <td>{s.nuevos}</td>
                      <td>{s.perdidos}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </AdminPagina>
  );
}
