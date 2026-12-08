import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AlertTriangle, CheckCircle2, Info, Trash2, HelpCircle } from "lucide-react";

// Ventanas propias de CENTRALA en lugar de los cuadros grises del navegador
// (alert / confirm / prompt). Se usan igual que antes pero con await:
//   if (!(await confirmar("¿Eliminar el gasto?"))) return;
//   avisar("Caja cerrada");
//   const nota = await pedirTexto("Nota opcional:", "");

type Tono = "info" | "exito" | "aviso" | "peligro";

interface Dialogo {
  id: number;
  tipo: "aviso" | "confirmar" | "texto";
  titulo?: string;
  mensaje: string;
  tono: Tono;
  textoSi: string;
  textoNo: string;
  valorInicial?: string;
  responder: (v: any) => void;
}

export interface OpcionesDialogo {
  titulo?: string;
  tono?: Tono;
  textoSi?: string;
  textoNo?: string;
}

let cola: Dialogo[] = [];
let siguienteId = 1;
const oyentes = new Set<() => void>();
const avisarCambio = () => oyentes.forEach((f) => f());

function abrir<T>(d: Omit<Dialogo, "id" | "responder">): Promise<T> {
  return new Promise<T>((resolve) => {
    cola = [...cola, { ...d, id: siguienteId++, responder: resolve }];
    avisarCambio();
  });
}

function cerrar(id: number, valor: unknown) {
  const d = cola.find((x) => x.id === id);
  cola = cola.filter((x) => x.id !== id);
  avisarCambio();
  d?.responder(valor);
}

const PELIGRO = /eliminar|borrar|desconectar|retirar|vaciar|quitar|anular|reemplaza|desactivar|no se puede deshacer/i;
const ERROR = /error|no se pudo|falt|completa |completa$|deben|debe |habilita|no está conectado|no hay /i;
const EXITO = /✅|enviad[oa]|cread[oa]|eliminad[oa]|exitosa|cerrada|guardad[oa]/i;

function tonoDe(mensaje: string, tipo: Dialogo["tipo"]): Tono {
  if (tipo === "confirmar") return PELIGRO.test(mensaje) ? "peligro" : "info";
  if (ERROR.test(mensaje)) return "aviso";
  if (EXITO.test(mensaje)) return "exito";
  return "info";
}

const limpiar = (m: unknown) => String(m ?? "").replace(/^✅\s*/, "");

/** Mensaje informativo con botón "Entendido". */
export function avisar(mensaje: unknown, opciones: OpcionesDialogo = {}): Promise<void> {
  const texto = limpiar(mensaje);
  return abrir<void>({
    tipo: "aviso",
    mensaje: texto,
    titulo: opciones.titulo,
    tono: opciones.tono ?? tonoDe(String(mensaje ?? ""), "aviso"),
    textoSi: opciones.textoSi ?? "Entendido",
    textoNo: "",
  });
}

/** Pregunta Sí / No. Devuelve true si la persona confirma. */
export function confirmar(mensaje: unknown, opciones: OpcionesDialogo = {}): Promise<boolean> {
  const texto = limpiar(mensaje);
  const tono = opciones.tono ?? tonoDe(texto, "confirmar");
  return abrir<boolean>({
    tipo: "confirmar",
    mensaje: texto,
    titulo: opciones.titulo,
    tono,
    textoSi: opciones.textoSi ?? (tono === "peligro" ? "Sí, continuar" : "Aceptar"),
    textoNo: opciones.textoNo ?? "Cancelar",
  });
}

/** Pide un texto. Devuelve null si la persona cancela. */
export function pedirTexto(mensaje: unknown, valorInicial = "", opciones: OpcionesDialogo = {}): Promise<string | null> {
  const texto = limpiar(mensaje);
  return abrir<string | null>({
    tipo: "texto",
    mensaje: texto,
    titulo: opciones.titulo,
    tono: opciones.tono ?? (PELIGRO.test(texto) || /advertencia/i.test(texto) ? "peligro" : "info"),
    textoSi: opciones.textoSi ?? "Aceptar",
    textoNo: opciones.textoNo ?? "Cancelar",
    valorInicial,
  });
}

const ICONOS = { info: Info, exito: CheckCircle2, aviso: AlertTriangle, peligro: Trash2 } as const;
const TITULOS: Record<Tono, string> = { info: "Confirmar", exito: "¡Listo!", aviso: "Atención", peligro: "¿Estás seguro?" };

function VentanaDialogo({ d }: { d: Dialogo }) {
  const [valor, setValor] = useState(d.valorInicial ?? "");
  const [saliendo, setSaliendo] = useState(false);
  const refSi = useRef<HTMLButtonElement>(null);
  const refTexto = useRef<HTMLInputElement>(null);

  const responder = (v: unknown) => {
    if (saliendo) return;
    setSaliendo(true);
    setTimeout(() => cerrar(d.id, v), 140);
  };
  const cancelar = () => responder(d.tipo === "confirmar" ? false : d.tipo === "texto" ? null : undefined);
  const aceptar = () => responder(d.tipo === "confirmar" ? true : d.tipo === "texto" ? valor : undefined);

  useEffect(() => {
    (d.tipo === "texto" ? refTexto.current : refSi.current)?.focus();
    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cancelar();
      }
    };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const Icono = d.tipo === "confirmar" && d.tono === "info" ? HelpCircle : ICONOS[d.tono];
  const titulo = d.titulo ?? (d.tipo === "texto" && d.tono === "info" ? "Escribe aquí" : d.tipo === "aviso" && d.tono === "info" ? "Aviso" : TITULOS[d.tono]);

  return (
    <div className={`dlg-fondo ${saliendo ? "dlg-sale" : ""}`} onMouseDown={(e) => e.target === e.currentTarget && d.tipo !== "aviso" && cancelar()}>
      <form
        className={`dlg dlg-${d.tono}`}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`dlg-t-${d.id}`}
        onSubmit={(e) => {
          e.preventDefault();
          aceptar();
        }}
      >
        <div className="dlg-icono">
          <Icono size={26} strokeWidth={2.2} />
        </div>
        <h3 id={`dlg-t-${d.id}`}>{titulo}</h3>
        <p>{d.mensaje}</p>
        {d.tipo === "texto" && <input ref={refTexto} className="dlg-input" value={valor} onChange={(e) => setValor(e.target.value)} />}
        <div className="dlg-botones">
          {d.tipo !== "aviso" && (
            <button type="button" className="secondary" onClick={cancelar}>
              {d.textoNo}
            </button>
          )}
          <button ref={refSi} type="submit" className={d.tono === "peligro" ? "danger" : "btn-primary"}>
            {d.textoSi}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Se monta una sola vez (main.tsx). Muestra las ventanas de una en una. */
export function DialogoHost() {
  const lista = useSyncExternalStore(
    (f) => {
      oyentes.add(f);
      return () => oyentes.delete(f);
    },
    () => cola
  );
  const actual = lista[0];
  return actual ? <VentanaDialogo key={actual.id} d={actual} /> : null;
}
