import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { AnuncioVista, AvisoAnuncio, BannerAnuncio, PopupAnuncio } from "./anuncios/PiezasAnuncio";

// Lo que publica CENTRALA para sus clientes, arriba de cada pantalla:
// - AVISO: franja de texto (mantenimientos, novedades).
// - BANNER: imagen, GIF o video grande; si son varios, rotan solos.
// - POPUP: ventana emergente con video, imagen o información (según la frecuencia elegida).
// Cerrar un aviso o banner lo oculta en ese navegador. Vistas y clics se cuentan para el dueño.

const CLAVE_CERRADOS = "centrala.anunciosCerrados";
const CLAVE_POPUPS = "centrala.popupsVistos";
const CLAVE_SESION = "centrala.anunciosSesion";

function leer<T>(clave: string, base: T, almacen: Storage = localStorage): T {
  try {
    return JSON.parse(almacen.getItem(clave) ?? "") ?? base;
  } catch {
    return base;
  }
}
function guardar(clave: string, valor: unknown, almacen: Storage = localStorage) {
  try {
    almacen.setItem(clave, JSON.stringify(valor));
  } catch {
    /* navegador privado: solo por ahora */
  }
}

const hoy = () => new Date().toISOString().slice(0, 10);

/** ¿Toca mostrar esta ventana emergente según su frecuencia? */
function tocaPopup(a: AnuncioVista) {
  const vistos = leer<Record<string, string>>(CLAVE_POPUPS, {});
  const enSesion = leer<string[]>(CLAVE_SESION, [], sessionStorage);
  if (enSesion.includes(`popup:${a.id}`)) return false;
  if (a.frecuencia === "SIEMPRE") return true;
  if (a.frecuencia === "DIARIA") return vistos[a.id] !== hoy();
  return !vistos[a.id];
}

function registrar(id: string, tipo: "VISTA" | "CLIC") {
  const enSesion = leer<string[]>(CLAVE_SESION, [], sessionStorage);
  const clave = `${tipo}:${id}`;
  if (enSesion.includes(clave)) return;
  guardar(CLAVE_SESION, [...enSesion, clave].slice(-300), sessionStorage);
  api.post(`/anuncios/${id}/evento`, { tipo }).catch(() => {});
}

export function AnunciosBanner() {
  const [anuncios, setAnuncios] = useState<AnuncioVista[]>([]);
  const [ocultos, setOcultos] = useState<string[]>(() => leer(CLAVE_CERRADOS, []));
  const [popup, setPopup] = useState<AnuncioVista | null>(null);
  const [indice, setIndice] = useState(0);
  const pausado = useRef(false);

  useEffect(() => {
    const cargar = () =>
      api
        .get<AnuncioVista[]>("/anuncios/vigentes")
        .then(({ data }) => setAnuncios(data.map((a) => ({ ...a, formato: a.formato ?? "AVISO" }))))
        .catch(() => {});
    cargar();
    const t = setInterval(cargar, 15 * 60_000);
    return () => clearInterval(t);
  }, []);

  const avisos = useMemo(() => anuncios.filter((a) => a.formato === "AVISO" && !ocultos.includes(a.id)), [anuncios, ocultos]);
  const banners = useMemo(() => anuncios.filter((a) => a.formato === "BANNER" && !ocultos.includes(a.id)), [anuncios, ocultos]);

  // Ventana emergente: la primera que toque según su frecuencia (una a la vez).
  useEffect(() => {
    if (popup) return;
    const siguiente = anuncios.find((a) => a.formato === "POPUP" && tocaPopup(a));
    if (!siguiente) return;
    const t = setTimeout(() => setPopup(siguiente), 1200);
    return () => clearTimeout(t);
  }, [anuncios, popup]);

  useEffect(() => {
    if (popup) registrar(popup.id, "VISTA");
  }, [popup]);
  useEffect(() => {
    avisos.forEach((a) => registrar(a.id, "VISTA"));
  }, [avisos]);
  const bannerActual = banners.length ? banners[indice % banners.length] : null;
  useEffect(() => {
    if (bannerActual) registrar(bannerActual.id, "VISTA");
  }, [bannerActual]);

  // Los banners rotan cada 8 segundos (se detienen si el mouse está encima).
  useEffect(() => {
    if (banners.length < 2) return;
    const t = setInterval(() => {
      if (!pausado.current) setIndice((i) => i + 1);
    }, 8000);
    return () => clearInterval(t);
  }, [banners.length]);

  function cerrar(id: string) {
    const nuevos = [...ocultos, id].slice(-200);
    setOcultos(nuevos);
    guardar(CLAVE_CERRADOS, nuevos);
  }

  function cerrarPopup() {
    if (!popup) return;
    const vistos = leer<Record<string, string>>(CLAVE_POPUPS, {});
    guardar(CLAVE_POPUPS, { ...vistos, [popup.id]: hoy() });
    const enSesion = leer<string[]>(CLAVE_SESION, [], sessionStorage);
    guardar(CLAVE_SESION, [...enSesion, `popup:${popup.id}`].slice(-300), sessionStorage);
    setPopup(null);
  }

  return (
    <>
      {avisos.length > 0 && (
        <div className="anuncios">
          {avisos.map((a) => (
            <AvisoAnuncio key={a.id} a={a} onCerrar={() => cerrar(a.id)} onClic={() => registrar(a.id, "CLIC")} />
          ))}
        </div>
      )}

      {bannerActual && (
        <div
          className="anu-carrusel"
          onMouseEnter={() => (pausado.current = true)}
          onMouseLeave={() => (pausado.current = false)}
        >
          <BannerAnuncio key={bannerActual.id} a={bannerActual} onCerrar={() => cerrar(bannerActual.id)} onClic={() => registrar(bannerActual.id, "CLIC")} />
          {banners.length > 1 && (
            <div className="anu-puntos">
              {banners.map((b, i) => (
                <button
                  key={b.id}
                  type="button"
                  aria-label={`Ver banner ${i + 1}`}
                  className={i === indice % banners.length ? "on" : ""}
                  onClick={() => setIndice(i)}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {popup && (
        <div className="anu-fondo" onClick={cerrarPopup}>
          <PopupAnuncio a={popup} onCerrar={cerrarPopup} onClic={() => registrar(popup.id, "CLIC")} />
        </div>
      )}
    </>
  );
}
