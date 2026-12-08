import type { ReactNode } from "react";
import { PackageOpen, Users, Search, Inbox, ScanBarcode, Plus, ShoppingCart, type LucideIcon } from "lucide-react";

// Estados de pantalla con el diseño de CENTRALA:
// - <Esqueleto />: forma gris de la lista con un brillo que pasa, mientras carga.
// - <Vacio />: cuando no hay nada, un ícono, una frase amable y el botón para empezar.

const ANCHOS = [72, 58, 84, 64, 76, 52, 80, 68];

export function Esqueleto({ filas = 5, variante = "lista" }: { filas?: number; variante?: "lista" | "tarjetas" }) {
  if (variante === "tarjetas") {
    return (
      <div className="esq esq-tarjetas" aria-busy="true" aria-label="Cargando">
        {Array.from({ length: filas }, (_, i) => (
          <div key={i} className="esq-tarjeta">
            <span className="esq-c esq-img" />
            <span className="esq-c" style={{ width: `${ANCHOS[i % ANCHOS.length]}%` }} />
            <span className="esq-c esq-corta" />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="esq" aria-busy="true" aria-label="Cargando">
      {Array.from({ length: filas }, (_, i) => (
        <div key={i} className="esq-fila" style={{ animationDelay: `${i * 60}ms` }}>
          <span className="esq-c esq-avatar" />
          <div className="esq-textos">
            <span className="esq-c" style={{ width: `${ANCHOS[i % ANCHOS.length]}%` }} />
            <span className="esq-c esq-corta" style={{ width: `${ANCHOS[(i + 3) % ANCHOS.length] / 2}%` }} />
          </div>
          <span className="esq-c esq-valor" />
        </div>
      ))}
    </div>
  );
}

const ICONOS: Record<string, LucideIcon> = { productos: PackageOpen, clientes: Users, buscar: Search, vacio: Inbox, carrito: ShoppingCart };

export interface AccionVacio {
  texto: string;
  onClick: () => void;
  icono?: "escanear" | "nuevo";
  secundaria?: boolean;
}

export function Vacio({
  icono = "vacio",
  titulo,
  texto,
  acciones = [],
  children,
}: {
  icono?: keyof typeof ICONOS | string;
  titulo: string;
  texto?: ReactNode;
  acciones?: AccionVacio[];
  children?: ReactNode;
}) {
  const Icono = ICONOS[icono] ?? Inbox;
  return (
    <div className="vacio">
      <div className="vacio-icono">
        <Icono size={30} strokeWidth={1.9} />
      </div>
      <h4>{titulo}</h4>
      {texto && <p>{texto}</p>}
      {acciones.length > 0 && (
        <div className="vacio-acciones">
          {acciones.map((a) => {
            const I = a.icono === "escanear" ? ScanBarcode : a.icono === "nuevo" ? Plus : null;
            return (
              <button key={a.texto} type="button" className={a.secundaria ? "secondary" : "btn-primary"} onClick={a.onClick}>
                {I && <I size={17} style={{ marginRight: 7 }} />}
                {a.texto}
              </button>
            );
          })}
        </div>
      )}
      {children}
    </div>
  );
}
