import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { api } from "../lib/api";

// Avisos que publica CENTRALA (mantenimientos, novedades) arriba de cada pantalla.
// Cada persona puede cerrarlos; un aviso cerrado no vuelve a salir en ese navegador.

interface Anuncio {
  id: string;
  titulo: string;
  mensaje: string;
  tipo: "INFO" | "NOVEDAD" | "MANTENIMIENTO";
}

const CLAVE = "centrala.anunciosCerrados";

function cerrados(): string[] {
  try {
    return JSON.parse(localStorage.getItem(CLAVE) ?? "[]");
  } catch {
    return [];
  }
}

const ICONO = { INFO: "ℹ️", NOVEDAD: "✨", MANTENIMIENTO: "🛠️" };

export function AnunciosBanner() {
  const [anuncios, setAnuncios] = useState<Anuncio[]>([]);
  const [ocultos, setOcultos] = useState<string[]>(cerrados);

  useEffect(() => {
    const cargar = () => api.get<Anuncio[]>("/anuncios/vigentes").then(({ data }) => setAnuncios(data)).catch(() => {});
    cargar();
    const t = setInterval(cargar, 15 * 60_000);
    return () => clearInterval(t);
  }, []);

  const visibles = anuncios.filter((a) => !ocultos.includes(a.id));
  if (visibles.length === 0) return null;

  function cerrar(id: string) {
    const nuevos = [...ocultos, id].slice(-100);
    setOcultos(nuevos);
    try {
      localStorage.setItem(CLAVE, JSON.stringify(nuevos));
    } catch {
      /* navegador privado: solo se oculta por ahora */
    }
  }

  return (
    <div className="anuncios">
      {visibles.map((a) => (
        <div key={a.id} className={`anuncio anuncio-${a.tipo.toLowerCase()}`}>
          <span className="anuncio-icono">{ICONO[a.tipo] ?? "ℹ️"}</span>
          <div className="anuncio-texto">
            <strong>{a.titulo}</strong>
            <span>{a.mensaje}</span>
          </div>
          <button type="button" className="anuncio-cerrar" onClick={() => cerrar(a.id)} aria-label="Cerrar aviso">
            <X size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}
