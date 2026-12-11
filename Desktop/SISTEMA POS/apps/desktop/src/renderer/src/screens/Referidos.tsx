import { useEffect, useState } from "react";
import { Copy, Gift, MessageCircle, Users, CheckCircle2, Clock } from "lucide-react";
import { api } from "../lib/api";
import { mensajeError } from "../lib/errores";
import { useSesionStore } from "../lib/store";

// "Invita y gana": el negocio comparte su enlace; cuando el invitado paga su primer plan,
// los dos reciben días gratis.

interface Resumen {
  activo: boolean;
  diasReferente: number;
  diasReferido: number;
  codigo: string;
  enlace: string;
  diasGanados: number;
  invitados: { negocio: string; fecha: string; estado: "REGISTRADO" | "PAGO"; diasGanados: number }[];
}

const estilos = `
  .ref { max-width: 920px; padding: 8px 4px 40px; }
  .ref-hero { position: relative; overflow: hidden; border-radius: 22px; padding: 28px; color: #fff;
    background: linear-gradient(135deg, #0b1b4d 0%, #1f5bff 60%, #22d3ee 100%); box-shadow: 0 18px 40px rgba(31,91,255,.25); }
  .ref-hero h1 { margin: 10px 0 8px; font-size: 28px; line-height: 1.15; color: #fff; }
  .ref-hero p { margin: 0; font-size: 15px; line-height: 1.55; color: rgba(255,255,255,.9); max-width: 620px; }
  .ref-chip { display: inline-flex; align-items: center; gap: 6px; background: rgba(255,255,255,.16); border-radius: 999px; padding: 5px 12px; font-size: 13px; font-weight: 700; }
  .ref-premios { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; margin-top: 20px; }
  .ref-premio { background: rgba(255,255,255,.12); border: 1px solid rgba(255,255,255,.2); border-radius: 16px; padding: 14px 16px; }
  .ref-premio strong { display: block; font-size: 22px; }
  .ref-premio span { font-size: 13px; color: rgba(255,255,255,.85); }
  .ref-card { margin-top: 18px; background: var(--surface, #fff); border: 1px solid var(--border-light, #e2e8f0); border-radius: 18px; padding: 20px; }
  .ref-card h3 { margin: 0 0 6px; font-size: 17px; }
  .ref-nota { margin: 0 0 14px; color: var(--text-muted, #64748b); font-size: 14px; }
  .ref-enlace { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
  .ref-enlace code { flex: 1; min-width: 220px; background: var(--surface-secondary, #f1f5f9); border: 1px solid var(--border-light, #e2e8f0);
    border-radius: 12px; padding: 12px 14px; font-size: 13px; word-break: break-all; }
  .ref-enlace button { display: inline-flex; align-items: center; gap: 8px; }
  .ref-wa { background: #16a34a !important; color: #fff !important; border: none !important; }
  .ref-pasos { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
  .ref-paso { display: flex; gap: 10px; align-items: flex-start; font-size: 14px; line-height: 1.45; }
  .ref-paso b { flex: none; width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; background: #e0e7ff; color: #1f5bff; }
  .ref-stats { display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
  .ref-stat { flex: 1; min-width: 140px; border: 1px solid var(--border-light, #e2e8f0); border-radius: 14px; padding: 12px 14px; }
  .ref-stat span { font-size: 12px; color: var(--text-muted, #64748b); font-weight: 600; }
  .ref-stat strong { display: block; font-size: 22px; margin-top: 2px; }
  .ref-lista { list-style: none; margin: 0; padding: 0; }
  .ref-lista li { display: flex; align-items: center; gap: 10px; padding: 12px 0; border-top: 1px solid var(--border-light, #e2e8f0); font-size: 14px; }
  .ref-lista li:first-child { border-top: none; }
  .ref-lista .fecha { color: var(--text-muted, #64748b); font-size: 12px; }
  .ref-estado { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; white-space: nowrap; }
  .ref-estado.pago { background: #dcfce7; color: #15803d; }
  .ref-estado.espera { background: #fef3c7; color: #a16207; }
  .ref-vacio { text-align: center; color: var(--text-muted, #64748b); padding: 18px 0 6px; font-size: 14px; }
  @media (max-width: 640px) { .ref-hero { padding: 22px; } .ref-hero h1 { font-size: 23px; } }
`;

export default function Referidos() {
  const empresa = useSesionStore((s) => s.empresa);
  const [datos, setDatos] = useState<Resumen | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    api
      .get<Resumen>("/referidos/mio")
      .then((r) => setDatos(r.data))
      .catch((err) => setError(mensajeError(err, "No se pudo cargar tu enlace de invitación")));
  }, []);

  const mensaje = datos
    ? `¡Hola! Yo uso CENTRALA para manejar ${empresa?.nombre ?? "mi negocio"}: caja, inventario, fiados y reportes desde el celular. Te lo recomiendo. Con mi enlace lo pruebas gratis y al pagar te regalan ${datos.diasReferido} días extra: ${datos.enlace}`
    : "";

  async function copiar() {
    if (!datos) return;
    try {
      await navigator.clipboard.writeText(datos.enlace);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2500);
    } catch {
      setError("No se pudo copiar. Mantén presionado el enlace para copiarlo.");
    }
  }

  if (error && !datos) return <div className="ref"><style>{estilos}</style><p className="error-text">{error}</p></div>;
  if (!datos) return <div className="ref"><style>{estilos}</style><p className="ref-vacio">Cargando…</p></div>;

  const pagaron = datos.invitados.filter((i) => i.estado === "PAGO").length;

  return (
    <div className="ref">
      <style>{estilos}</style>
      <div className="ref-hero">
        <span className="ref-chip"><Gift size={15} /> Invita y gana</span>
        <h1>Recomienda CENTRALA y gana {datos.diasReferente === 30 ? "1 mes gratis" : `${datos.diasReferente} días gratis`}</h1>
        <p>
          ¿Conoces otros dueños de negocio? Compárteles tu enlace. Por cada negocio que llegue con él y pague su plan, te regalamos{" "}
          {datos.diasReferente} días. Y tu invitado también gana.
        </p>
        <div className="ref-premios">
          <div className="ref-premio"><strong>+{datos.diasReferente} días</strong><span>para ti, por cada invitado que pague</span></div>
          <div className="ref-premio"><strong>+{datos.diasReferido} días</strong><span>de regalo para tu invitado en su primer plan</span></div>
        </div>
      </div>

      {!datos.activo && (
        <div className="ref-card"><p className="ref-nota" style={{ margin: 0 }}>El programa de referidos está pausado por ahora. Tus invitados anteriores conservan sus premios.</p></div>
      )}

      <div className="ref-card">
        <h3>Tu enlace para invitar</h3>
        <p className="ref-nota">Tu código es <strong>{datos.codigo}</strong>. Quien entre por este enlace empieza con la prueba gratis.</p>
        <div className="ref-enlace">
          <code>{datos.enlace}</code>
          <button type="button" className="secondary" onClick={() => void copiar()}>
            <Copy size={16} /> {copiado ? "¡Copiado!" : "Copiar"}
          </button>
          <a href={`https://wa.me/?text=${encodeURIComponent(mensaje)}`} target="_blank" rel="noreferrer">
            <button type="button" className="ref-wa"><MessageCircle size={16} /> Enviar por WhatsApp</button>
          </a>
        </div>
      </div>

      <div className="ref-card">
        <h3>Así funciona</h3>
        <div className="ref-pasos" style={{ marginTop: 12 }}>
          <div className="ref-paso"><b>1</b><span>Envía tu enlace a otros dueños de tienda por WhatsApp o redes.</span></div>
          <div className="ref-paso"><b>2</b><span>Se registran con tu enlace y prueban CENTRALA gratis.</span></div>
          <div className="ref-paso"><b>3</b><span>Cuando pagan su primer plan, a ti te sumamos {datos.diasReferente} días y a ellos {datos.diasReferido}. Te avisamos por correo.</span></div>
        </div>
      </div>

      <div className="ref-card">
        <h3>Tus invitados</h3>
        <div className="ref-stats" style={{ marginTop: 12 }}>
          <div className="ref-stat"><span>Invitados</span><strong>{datos.invitados.length}</strong></div>
          <div className="ref-stat"><span>Ya pagaron</span><strong>{pagaron}</strong></div>
          <div className="ref-stat"><span>Días ganados</span><strong>{datos.diasGanados}</strong></div>
        </div>
        {datos.invitados.length === 0 ? (
          <p className="ref-vacio"><Users size={18} style={{ verticalAlign: "middle" }} /> Aún no tienes invitados. ¡Comparte tu enlace!</p>
        ) : (
          <ul className="ref-lista">
            {datos.invitados.map((i, n) => (
              <li key={n}>
                <div>
                  <strong>{i.negocio}</strong>
                  <div className="fecha">Llegó el {new Date(i.fecha).toLocaleDateString("es-CO", { day: "numeric", month: "long", year: "numeric" })}</div>
                </div>
                {i.estado === "PAGO" ? (
                  <span className="ref-estado pago"><CheckCircle2 size={14} /> Pagó · ganaste {i.diasGanados} días</span>
                ) : (
                  <span className="ref-estado espera"><Clock size={14} /> Probando · aún no paga</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
