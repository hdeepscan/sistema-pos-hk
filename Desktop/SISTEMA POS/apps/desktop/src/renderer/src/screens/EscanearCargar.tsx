import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff, Check, Minus, PackagePlus, Plus, ScanBarcode, Sparkles, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { useSesionStore, usePermiso } from "../lib/store";
import { mensajeError } from "../lib/errores";
import { generarSKUCorto } from "../lib/barcode";
import { ScannerCamera } from "../components/ScannerCamera";
import { camaraDisponible } from "../lib/scanner";
import { confirmar } from "../lib/dialogo";

// "Escanear y cargar": se escanea el código de barras que ya trae el producto (Coca-Cola,
// jugos, paquetes...). Si el producto ya existe, se suma la cantidad; si no, se crea ahí
// mismo con ese código (el nombre se sugiere solo cuando el código es conocido).
// Al final, "Guardar" crea los productos nuevos y registra la entrada de inventario.

interface Sugerencia {
  nombre: string;
  marca: string | null;
  categoria: string | null;
  presentacion: string | null;
  imagenUrl: string | null;
}
interface ProductoLocal {
  id: string;
  sku: string;
  nombre: string;
  precio: string | number;
  costo: string | number;
  categoria: string | null;
  imagenUrl: string | null;
  activo: boolean;
  varianteTitulo: string | null;
  inventario: { sucursalId: string; cantidad: number }[];
}
interface Item {
  codigo: string;
  productoId: string | null;
  nombre: string;
  cantidad: number;
  stockActual: number | null;
  precio: number;
  costo: number;
  categoria: string;
  marca: string | null;
  imagenUrl: string | null;
  nuevo: boolean;
  inactivo: boolean;
  error?: string;
}
interface Pendiente {
  codigo: string;
  sugerencia: Sugerencia | null;
  nombre: string;
  precio: string;
  costo: string;
  categoria: string;
  cantidad: string;
}

const CLAVE_BORRADOR = "centrala.ingresoEscaner";
const pesos = (n: number) => "$" + Math.round(n).toLocaleString("es-CO");

function pitido(bien = true) {
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = bien ? 1320 : 440;
    g.gain.value = 0.08;
    o.connect(g);
    g.connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + (bien ? 0.08 : 0.2));
    o.onended = () => ctx.close();
  } catch {
    /* sin sonido */
  }
}

function leerBorrador(): Item[] {
  try {
    const v = JSON.parse(localStorage.getItem(CLAVE_BORRADOR) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export default function EscanearCargar() {
  const { sucursales, sucursalActivaId } = useSesionStore();
  const puedeCrear = usePermiso("productos.administrar");
  const [sucursalId, setSucursalId] = useState(sucursalActivaId ?? sucursales[0]?.id ?? "");
  const [codigo, setCodigo] = useState("");
  const [items, setItems] = useState<Item[]>(leerBorrador);
  const [pendiente, setPendiente] = useState<Pendiente | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "nuevo" | "error"; texto: string } | null>(null);
  const [camara, setCamara] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [resultado, setResultado] = useState<string | null>(null);
  const [ultimo, setUltimo] = useState<string | null>(null);
  const entrada = useRef<HTMLInputElement>(null);
  const nombreRef = useRef<HTMLInputElement>(null);
  const precioRef = useRef<HTMLInputElement>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  useEffect(() => {
    try {
      localStorage.setItem(CLAVE_BORRADOR, JSON.stringify(items));
    } catch {
      /* navegador privado */
    }
  }, [items]);

  function enfocarEscaner() {
    setTimeout(() => entrada.current?.focus(), 30);
  }

  async function procesar(bruto: string) {
    const cod = bruto.trim();
    if (!cod || buscando) return;
    setResultado(null);
    // Ya está en la lista: suma uno.
    const existente = itemsRef.current.find((i) => i.codigo === cod);
    if (existente) {
      setItems((prev) => [{ ...existente, cantidad: existente.cantidad + 1 }, ...prev.filter((i) => i.codigo !== cod)]);
      setUltimo(cod);
      setAviso({ tipo: "ok", texto: `+1 ${existente.nombre} (van ${existente.cantidad + 1})` });
      pitido();
      return;
    }
    if (pendiente) {
      setAviso({ tipo: "error", texto: "Primero termina de crear el producto nuevo (o cancélalo)." });
      pitido(false);
      return;
    }
    setBuscando(true);
    try {
      const { data } = await api.get<{ producto: ProductoLocal | null; sugerencia: Sugerencia | null }>("/productos/codigo-info", { params: { codigo: cod } });
      if (data.producto) {
        const p = data.producto;
        const nombre = p.varianteTitulo ? `${p.nombre} (${p.varianteTitulo})` : p.nombre;
        const item: Item = {
          codigo: cod,
          productoId: p.id,
          nombre,
          cantidad: 1,
          stockActual: p.inventario.find((i) => i.sucursalId === sucursalId)?.cantidad ?? 0,
          precio: Number(p.precio),
          costo: Number(p.costo),
          categoria: p.categoria ?? "",
          marca: null,
          imagenUrl: p.imagenUrl,
          nuevo: false,
          inactivo: !p.activo,
        };
        setItems((prev) => [item, ...prev]);
        setUltimo(cod);
        setAviso({ tipo: "ok", texto: `${nombre} — ya lo tienes, se suma a la entrada.` });
        pitido();
        enfocarEscaner();
      } else {
        if (!puedeCrear) {
          setAviso({ tipo: "error", texto: `El código ${cod} no está en tus productos y tu usuario no puede crear productos.` });
          pitido(false);
          return;
        }
        const s = data.sugerencia;
        setPendiente({ codigo: cod, sugerencia: s, nombre: s?.nombre ?? "", precio: "", costo: "", categoria: s?.categoria ?? "", cantidad: "1" });
        setAviso({ tipo: "nuevo", texto: s ? "Producto nuevo: encontramos su nombre. Solo ponle el precio." : "Producto nuevo: escribe el nombre y el precio." });
        pitido();
        setTimeout(() => (s ? precioRef.current : nombreRef.current)?.focus(), 60);
      }
    } catch (err) {
      setAviso({ tipo: "error", texto: mensajeError(err, "No se pudo buscar el código") });
      pitido(false);
    } finally {
      setBuscando(false);
    }
  }

  function agregarPendiente(e: React.FormEvent) {
    e.preventDefault();
    if (!pendiente) return;
    const precio = Number(pendiente.precio);
    if (!pendiente.nombre.trim() || !(precio >= 0) || pendiente.precio === "") return;
    const item: Item = {
      codigo: pendiente.codigo,
      productoId: null,
      nombre: pendiente.nombre.trim(),
      cantidad: Math.max(0, Math.floor(Number(pendiente.cantidad) || 0)),
      stockActual: null,
      precio,
      costo: Number(pendiente.costo) || 0,
      categoria: pendiente.categoria.trim(),
      marca: pendiente.sugerencia?.marca ?? null,
      imagenUrl: pendiente.sugerencia?.imagenUrl ?? null,
      nuevo: true,
      inactivo: false,
    };
    setItems((prev) => [item, ...prev]);
    setUltimo(item.codigo);
    setPendiente(null);
    setAviso({ tipo: "ok", texto: `${item.nombre} agregado. Sigue escaneando.` });
    enfocarEscaner();
  }

  function cambiarCantidad(cod: string, cantidad: number) {
    setItems((prev) => prev.map((i) => (i.codigo === cod ? { ...i, cantidad: Math.max(0, cantidad) } : i)));
  }

  async function guardar() {
    if (!sucursalId || items.length === 0) return;
    setGuardando(true);
    setResultado(null);
    const fallidos: Item[] = [];
    let creados = 0;
    let unidades = 0;
    for (const it of items) {
      try {
        let productoId = it.productoId;
        if (!productoId) {
          const cuerpo = {
            nombre: it.nombre,
            precio: it.precio,
            costo: it.costo,
            codigoBarras: it.codigo,
            categoria: it.categoria || null,
            marca: it.marca,
          };
          try {
            productoId = (await api.post("/productos", { ...cuerpo, sku: it.codigo.slice(0, 40) })).data.id;
          } catch (err: any) {
            if (err?.response?.status !== 409) throw err;
            productoId = (await api.post("/productos", { ...cuerpo, sku: generarSKUCorto() })).data.id;
          }
          creados++;
        } else if (it.inactivo) {
          await api.patch(`/productos/${productoId}`, { activo: true });
        }
        if (it.cantidad > 0) {
          await api.post("/inventario/movimientos", { productoId, sucursalId, tipo: "ENTRADA", cantidad: it.cantidad, motivo: "Ingreso por escáner" });
          unidades += it.cantidad;
        }
      } catch (err) {
        // Si el producto ya se creó pero falló la entrada, se reintenta solo la entrada.
        fallidos.push({ ...it, error: mensajeError(err, "No se pudo guardar") });
      }
    }
    setItems(fallidos);
    setGuardando(false);
    setUltimo(null);
    setAviso(null);
    const nombreSuc = sucursales.find((s) => s.id === sucursalId)?.nombre ?? "";
    setResultado(
      `Listo: entraron ${unidades.toLocaleString("es-CO")} unidades a ${nombreSuc}` +
        (creados ? ` y se crearon ${creados} producto(s) nuevo(s).` : ".") +
        (fallidos.length ? ` ${fallidos.length} no se pudieron guardar (quedan en la lista).` : "")
    );
    enfocarEscaner();
  }

  const totalUnidades = items.reduce((s, i) => s + i.cantidad, 0);
  const totalCosto = items.reduce((s, i) => s + i.cantidad * i.costo, 0);
  const nuevos = items.filter((i) => i.nuevo).length;

  return (
    <div className="esc">
      <style>{estilos}</style>
      <div className="page-header">
        <div>
          <h2>Escanear y cargar</h2>
          <p>Escanea el código de barras que ya trae el producto. Si ya lo tienes, se suma la cantidad; si es nuevo, lo creas aquí mismo.</p>
        </div>
      </div>

      <div className="esc-grid">
        <div className="esc-col">
          <div className="card esc-escaner">
            <label className="esc-etq">
              ¿A qué sucursal entra la mercancía?
              <select value={sucursalId} onChange={(e) => setSucursalId(e.target.value)}>
                {sucursales.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nombre}
                  </option>
                ))}
              </select>
            </label>

            <form
              className="esc-campo"
              onSubmit={(e) => {
                e.preventDefault();
                const c = codigo;
                setCodigo("");
                void procesar(c);
              }}
            >
              <ScanBarcode size={22} className="esc-campo-icono" />
              <input
                ref={entrada}
                value={codigo}
                onChange={(e) => setCodigo(e.target.value)}
                placeholder="Escanea o escribe el código"
                autoFocus
                inputMode="numeric"
                autoComplete="off"
              />
              <button type="submit" className="esc-btn-buscar" disabled={!codigo.trim() || buscando}>
                {buscando ? "Buscando…" : "Agregar"}
              </button>
            </form>

            {camaraDisponible() && (
              <button type="button" className="esc-btn-camara" onClick={() => setCamara((v) => !v)}>
                {camara ? <CameraOff size={18} /> : <Camera size={18} />} {camara ? "Cerrar cámara" : "Escanear con la cámara del celular"}
              </button>
            )}
            {camara && (
              <div className="esc-camara">
                <ScannerCamera onScan={(c) => void procesar(c)} />
              </div>
            )}

            {aviso && <div className={`esc-aviso ${aviso.tipo}`}>{aviso.texto}</div>}
            {resultado && (
              <div className="esc-aviso ok grande">
                <Check size={18} /> {resultado}
              </div>
            )}
          </div>

          {pendiente && (
            <form className="card esc-nuevo" onSubmit={agregarPendiente}>
              <div className="esc-nuevo-cab">
                <PackagePlus size={20} />
                <div>
                  <strong>Producto nuevo</strong>
                  <small>Código {pendiente.codigo}</small>
                </div>
                {pendiente.sugerencia && (
                  <span className="esc-sugerido">
                    <Sparkles size={13} /> Nombre encontrado
                  </span>
                )}
              </div>
              <div className="esc-nuevo-cuerpo">
                {pendiente.sugerencia?.imagenUrl && <img src={pendiente.sugerencia.imagenUrl} alt="" className="esc-nuevo-img" />}
                <div className="esc-nuevo-campos">
                  <label className="esc-etq">
                    Nombre
                    <input ref={nombreRef} value={pendiente.nombre} maxLength={120} required placeholder="Ej: Coca-Cola 400 ml" onChange={(e) => setPendiente({ ...pendiente, nombre: e.target.value })} />
                  </label>
                  <div className="esc-fila">
                    <label className="esc-etq">
                      Precio de venta
                      <input ref={precioRef} type="number" min={0} step="any" required value={pendiente.precio} placeholder="3500" onChange={(e) => setPendiente({ ...pendiente, precio: e.target.value })} />
                    </label>
                    <label className="esc-etq">
                      Costo (opcional)
                      <input type="number" min={0} step="any" value={pendiente.costo} placeholder="2400" onChange={(e) => setPendiente({ ...pendiente, costo: e.target.value })} />
                    </label>
                  </div>
                  <div className="esc-fila">
                    <label className="esc-etq">
                      Categoría (opcional)
                      <input value={pendiente.categoria} placeholder="Bebidas" onChange={(e) => setPendiente({ ...pendiente, categoria: e.target.value })} />
                    </label>
                    <label className="esc-etq">
                      Cantidad que entra
                      <input type="number" min={0} step={1} value={pendiente.cantidad} onChange={(e) => setPendiente({ ...pendiente, cantidad: e.target.value })} />
                    </label>
                  </div>
                </div>
              </div>
              <div className="esc-acciones">
                <button type="submit">Agregar a la lista</button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setPendiente(null);
                    setAviso(null);
                    enfocarEscaner();
                  }}
                >
                  Cancelar
                </button>
              </div>
            </form>
          )}

          <div className="card esc-ayuda">
            <strong>Cómo funciona</strong>
            <ol>
              <li>Escanea cada producto. Si escaneas el mismo varias veces, suma uno cada vez.</li>
              <li>Si es nuevo, le pones el precio (y el nombre si no aparece solo).</li>
              <li>Corrige las cantidades en la lista si hace falta y dale <b>Guardar entrada</b>.</li>
            </ol>
            <small>Desde ahí, al vender, el punto de venta lo reconoce con el mismo código.</small>
          </div>
        </div>

        <div className="card esc-lista">
          <div className="esc-lista-cab">
            <strong>Mercancía escaneada</strong>
            {items.length > 0 && (
              <button
                type="button"
                className="esc-vaciar"
                onClick={async () => {
                  if ((await confirmar("¿Vaciar la lista? No se guarda nada."))) setItems([]);
                }}
              >
                Vaciar
              </button>
            )}
          </div>
          {items.length === 0 ? (
            <div className="esc-vacio">
              <ScanBarcode size={40} />
              <p>Aún no has escaneado nada.</p>
              <small>Toma un producto y pásalo por el lector.</small>
            </div>
          ) : (
            <div className="esc-items">
              {items.map((i) => (
                <div key={i.codigo} className={`esc-item ${ultimo === i.codigo ? "reciente" : ""} ${i.error ? "con-error" : ""}`}>
                  {i.imagenUrl ? <img src={i.imagenUrl} alt="" /> : <div className="esc-item-sin-img">{i.nombre.charAt(0).toUpperCase()}</div>}
                  <div className="esc-item-info">
                    <strong>{i.nombre}</strong>
                    <small>
                      {i.nuevo ? <span className="esc-insignia nuevo">Nuevo</span> : <span className="esc-insignia">Ya lo tenías · hay {i.stockActual}</span>}
                      {i.inactivo && <span className="esc-insignia inactivo">Se reactiva</span>}
                      {i.codigo} · {pesos(i.precio)}
                    </small>
                    {i.error && <small className="esc-item-error">{i.error}</small>}
                  </div>
                  <div className="esc-cantidad">
                    <button type="button" aria-label="Menos" onClick={() => cambiarCantidad(i.codigo, i.cantidad - 1)}>
                      <Minus size={14} />
                    </button>
                    <input type="number" min={0} value={i.cantidad} onChange={(e) => cambiarCantidad(i.codigo, Math.floor(Number(e.target.value) || 0))} />
                    <button type="button" aria-label="Más" onClick={() => cambiarCantidad(i.codigo, i.cantidad + 1)}>
                      <Plus size={14} />
                    </button>
                  </div>
                  <button type="button" className="esc-quitar" aria-label="Quitar" onClick={() => setItems((prev) => prev.filter((x) => x.codigo !== i.codigo))}>
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {items.length > 0 && (
            <div className="esc-pie">
              <div className="esc-totales">
                <span>
                  <b>{items.length}</b> {items.length === 1 ? "producto" : "productos"}{nuevos ? ` · ${nuevos} ${nuevos === 1 ? "nuevo" : "nuevos"}` : ""}
                </span>
                <span>
                  <b>{totalUnidades.toLocaleString("es-CO")}</b> {totalUnidades === 1 ? "unidad" : "unidades"}
                </span>
                {totalCosto > 0 && <span>Costo {pesos(totalCosto)}</span>}
              </div>
              <button type="button" className="esc-guardar" onClick={guardar} disabled={guardando || !sucursalId}>
                {guardando ? "Guardando…" : `Guardar entrada (${totalUnidades.toLocaleString("es-CO")} ${totalUnidades === 1 ? "unidad" : "unidades"})`}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const estilos = `
.esc-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: 18px; align-items: start; }
.esc-col { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.esc .card { border-radius: 20px; }
.esc-escaner { display: flex; flex-direction: column; gap: 14px; }
.esc-etq { display: flex; flex-direction: column; gap: 6px; font-size: 13px; font-weight: 600; color: #3d4b66; text-transform: none !important; letter-spacing: 0 !important; }
.esc-etq input, .esc-etq select { width: 100%; }
.esc-campo { display: flex; align-items: center; gap: 10px; border: 2px solid #1f5bff; border-radius: 16px; padding: 6px 6px 6px 14px; background: #f5f8ff; box-shadow: 0 0 0 5px rgba(31,91,255,.08); }
.esc-campo-icono { color: #1f5bff; flex-shrink: 0; }
.esc-campo input { flex: 1; min-width: 0; border: none !important; background: transparent !important; box-shadow: none !important; font-size: 17px; padding: 10px 0 !important; outline: none; }
.esc-campo .esc-btn-buscar { border-radius: 12px !important; padding: 10px 18px !important; white-space: nowrap; }
.esc .esc-btn-camara { display: inline-flex !important; align-items: center; justify-content: center; gap: 8px; background: #fff !important; color: #0e2257 !important; border: 1px solid #d5dfef !important; border-radius: 999px !important; box-shadow: none !important; font-weight: 600 !important; }
.esc-camara { border-radius: 16px; overflow: hidden; }
.esc-aviso { border-radius: 12px; padding: 10px 14px; font-size: 14px; font-weight: 600; display: flex; align-items: center; gap: 8px; }
.esc-aviso.ok { background: #ecfdf5; color: #047857; }
.esc-aviso.nuevo { background: #eef3ff; color: #1f5bff; }
.esc-aviso.error { background: #fef2f2; color: #b91c1c; }
.esc-aviso.grande { font-size: 15px; padding: 14px 16px; }
.esc-nuevo { border: 2px solid #1f5bff !important; display: flex; flex-direction: column; gap: 14px; animation: escEntra .25s ease; }
.esc-nuevo-cab { display: flex; align-items: center; gap: 10px; color: #1f5bff; }
.esc-nuevo-cab div { display: flex; flex-direction: column; }
.esc-nuevo-cab strong { color: #081433; font-size: 16px; }
.esc-nuevo-cab small { color: #5b6b85; }
.esc-sugerido { margin-left: auto; display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 700; background: #eef3ff; color: #1f5bff; padding: 4px 10px; border-radius: 999px; }
.esc-nuevo-cuerpo { display: flex; gap: 14px; align-items: flex-start; }
.esc-nuevo-img { width: 84px; height: 84px; object-fit: contain; border-radius: 12px; background: #fff; border: 1px solid #e3e8f2; flex-shrink: 0; }
.esc-nuevo-campos { flex: 1; display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.esc-fila { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.esc-acciones { display: flex; gap: 8px; }
.esc-ayuda { font-size: 13.5px; color: #3d4b66; }
.esc-ayuda ol { margin: 8px 0; padding-left: 20px; display: flex; flex-direction: column; gap: 4px; }
.esc-ayuda small { color: #5b6b85; }
.esc-lista { display: flex; flex-direction: column; gap: 12px; min-height: 420px; position: sticky; top: 12px; }
.esc-lista-cab { display: flex; justify-content: space-between; align-items: center; }
.esc-lista-cab strong { font-size: 16px; color: #081433; }
.esc .esc-vaciar { background: none !important; color: #b91c1c !important; border: none !important; box-shadow: none !important; padding: 4px 8px !important; font-weight: 600 !important; }
.esc-vacio { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; color: #8a97ad; text-align: center; padding: 40px 0; }
.esc-vacio p { margin: 8px 0 0; font-weight: 600; color: #3d4b66; }
.esc-items { display: flex; flex-direction: column; gap: 8px; max-height: 62vh; overflow-y: auto; }
.esc-item { display: flex; align-items: center; gap: 12px; padding: 10px; border: 1px solid #e3e8f2; border-radius: 14px; background: #fff; transition: background .4s ease, border-color .4s ease; }
.esc-item.reciente { background: #f0f5ff; border-color: #9db7ff; }
.esc-item.con-error { border-color: #fca5a5; background: #fef2f2; }
.esc-item img, .esc-item-sin-img { width: 44px; height: 44px; border-radius: 10px; object-fit: contain; flex-shrink: 0; background: #f5f8fd; }
.esc-item-sin-img { display: grid; place-items: center; font-weight: 800; color: #fff; background: linear-gradient(135deg,#1f5bff,#2fe3ff); }
.esc-item-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.esc-item-info strong { font-size: 14.5px; color: #081433; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.esc-item-info small { color: #5b6b85; font-size: 12.5px; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.esc-item-error { color: #b91c1c !important; font-weight: 600; }
.esc-insignia { font-weight: 700; font-size: 11.5px; padding: 2px 8px; border-radius: 999px; background: #f1f5f9; color: #3d4b66; }
.esc-insignia.nuevo { background: #eef3ff; color: #1f5bff; }
.esc-insignia.inactivo { background: #fff7ed; color: #c2410c; }
.esc-cantidad { display: flex; align-items: center; border: 1px solid #d5dfef; border-radius: 999px; overflow: hidden; flex-shrink: 0; }
.esc .esc-cantidad button { width: 32px; height: 34px; padding: 0 !important; min-height: 0 !important; border: none !important; border-radius: 0 !important; background: #f5f8fd !important; color: #0e2257 !important; box-shadow: none !important; display: grid !important; place-items: center; }
.esc-cantidad input { width: 56px !important; height: 34px; border: none !important; text-align: center; font-weight: 700; font-size: 15px; padding: 0 !important; box-shadow: none !important; border-radius: 0 !important; -moz-appearance: textfield; }
.esc-cantidad input::-webkit-outer-spin-button, .esc-cantidad input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
.esc .esc-quitar { background: none !important; border: none !important; box-shadow: none !important; color: #8a97ad !important; padding: 6px !important; min-height: 0 !important; }
.esc .esc-quitar:hover { color: #b91c1c !important; }
.esc-pie { margin-top: auto; border-top: 1px solid #e3e8f2; padding-top: 12px; display: flex; flex-direction: column; gap: 10px; }
.esc-totales { display: flex; gap: 16px; flex-wrap: wrap; font-size: 14px; color: #3d4b66; }
.esc-totales b { color: #081433; }
.esc .esc-guardar { width: 100%; padding: 14px !important; font-size: 16px !important; border-radius: 999px !important; }
@keyframes escEntra { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@media (max-width: 1000px) { .esc-grid { grid-template-columns: 1fr; } .esc-ayuda { display: none; } .esc-lista { position: static; min-height: 0; } }
@media (max-width: 560px) { .esc-fila { grid-template-columns: 1fr; } .esc-nuevo-img { width: 60px; height: 60px; } .esc-campo input { font-size: 16px; } .esc-item { flex-wrap: wrap; } .esc-item-info { flex-basis: calc(100% - 60px); } .esc-cantidad { margin-left: 56px; } }
`;
