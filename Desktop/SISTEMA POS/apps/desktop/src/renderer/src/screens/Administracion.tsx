import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRightLeft, BookOpen, Landmark, TrendingDown, Users } from "lucide-react";
import { api } from "../lib/api";
import { usePermiso } from "../lib/store";

// Módulo de Administración: agrupa lo administrativo (nómina, gastos y costos, contabilidad y
// cuentas bancarias), lo que haría una auxiliar administrativa.

const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-CO")}`;

export default function Administracion() {
  const navigate = useNavigate();
  const puedeNomina = usePermiso("nomina.administrar");
  const puedeGastos = usePermiso("gastos.administrar");
  const puedeContabilidad = usePermiso("contabilidad.ver");
  const [resumen, setResumen] = useState<{ ultimaNomina?: { nombre: string; totalNeto: number; estado: string } | null; trabajadores?: number; gastosMes?: number }>({});

  useEffect(() => {
    if (puedeNomina) {
      api.get("/nomina/periodos").then(({ data }) => setResumen((r) => ({ ...r, ultimaNomina: data[0] ?? null }))).catch(() => {});
      api.get("/nomina/empleados").then(({ data }) => setResumen((r) => ({ ...r, trabajadores: data.length }))).catch(() => {});
    }
    if (puedeGastos) {
      const hoy = new Date();
      const desde = new Date(hoy.getFullYear(), hoy.getMonth(), 1).toISOString();
      api
        .get("/gastos", { params: { desde, hasta: hoy.toISOString() } })
        .then(({ data }) => setResumen((r) => ({ ...r, gastosMes: (data.totalGastos ?? 0) + (data.totalCostos ?? 0) })))
        .catch(() => {});
    }
  }, [puedeNomina, puedeGastos]);

  const modulos = [
    puedeNomina && {
      ruta: "/nomina",
      icono: <Users size={26} />,
      titulo: "Nómina",
      texto: "Trabajadores, quincenas, horas extra, novedades, colillas y Excel.",
      dato:
        resumen.trabajadores !== undefined
          ? `${resumen.trabajadores} trabajador(es)` + (resumen.ultimaNomina ? ` · última: ${resumen.ultimaNomina.nombre} (${pesos(resumen.ultimaNomina.totalNeto)})` : "")
          : null,
    },
    puedeGastos && {
      ruta: "/gastos",
      icono: <TrendingDown size={26} />,
      titulo: "Gastos y costos",
      texto: "Arriendo, servicios, compras y todo lo que sale. La nómina pagada llega aquí sola.",
      dato: resumen.gastosMes !== undefined ? `Este mes: ${pesos(resumen.gastosMes)}` : null,
    },
    puedeContabilidad && {
      ruta: "/contabilidad",
      icono: <BookOpen size={26} />,
      titulo: "Contabilidad",
      texto: "Se hace sola con cada venta, gasto y compra: diario, mayor, balance y estado de resultados.",
      dato: null,
    },
    puedeContabilidad && {
      ruta: "/conciliacion",
      icono: <ArrowRightLeft size={26} />,
      titulo: "Conciliación bancaria",
      texto: "Sube el extracto del banco o del datáfono y CENTRALA lo cruza solo.",
      dato: null,
    },
    {
      ruta: "/cuentas-bancarias",
      icono: <Landmark size={26} />,
      titulo: "Cuentas bancarias",
      texto: "Bancos, Nequi y caja menor para cuadrar los pagos.",
      dato: null,
    },
  ].filter(Boolean) as { ruta: string; icono: React.ReactNode; titulo: string; texto: string; dato: string | null }[];

  return (
    <div className="adm">
      <div className="page-header">
        <div>
          <h2>Administración</h2>
          <p>Lo administrativo del negocio en un solo lugar.</p>
        </div>
      </div>
      <div className="adm-modulos">
        {modulos.map((m) => (
          <button key={m.ruta} type="button" className="card adm-modulo" onClick={() => navigate(m.ruta)}>
            <span className="adm-modulo-icono">{m.icono}</span>
            <strong>{m.titulo}</strong>
            <span>{m.texto}</span>
            {m.dato && <small>{m.dato}</small>}
          </button>
        ))}
      </div>
    </div>
  );
}
