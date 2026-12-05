// Busca el nombre de un producto por su código de barras en Open Food Facts
// (base de datos pública y gratuita de productos de supermercado: gaseosas, jugos,
// paquetes, aseo...). Solo se envía el código de barras, nunca datos del negocio.
// Si no responde rápido o no lo conoce, el usuario escribe el nombre a mano.

export interface SugerenciaProducto {
  nombre: string;
  marca: string | null;
  categoria: string | null;
  presentacion: string | null;
  imagenUrl: string | null;
}

const cache = new Map<string, { valor: SugerenciaProducto | null; en: number }>();
const DURACION_CACHE = 24 * 3600_000;

/** Solo códigos de producto de tienda (EAN-8, UPC-A, EAN-13, GTIN-14). */
export function esCodigoComercial(codigo: string) {
  return /^\d{8}$|^\d{12,14}$/.test(codigo);
}

function limpiar(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, 120) : null;
}

function capitalizar(t: string) {
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export async function buscarSugerencia(codigo: string): Promise<SugerenciaProducto | null> {
  if (!esCodigoComercial(codigo)) return null;
  const guardado = cache.get(codigo);
  if (guardado && Date.now() - guardado.en < DURACION_CACHE) return guardado.valor;

  let valor: SugerenciaProducto | null = null;
  try {
    const campos = "product_name,product_name_es,generic_name_es,brands,quantity,categories_tags,image_front_small_url,image_front_url";
    const resp = await fetch(`https://world.openfoodfacts.org/api/v2/product/${codigo}.json?fields=${campos}`, {
      headers: { "User-Agent": "CENTRALA-POS/1.0 (punto de venta)" },
      signal: AbortSignal.timeout(4000),
    });
    if (resp.ok) {
      const data = (await resp.json()) as { status?: number; product?: Record<string, unknown> };
      const p = data.product;
      const nombreBase = p && (limpiar(p.product_name_es) ?? limpiar(p.product_name) ?? limpiar(p.generic_name_es));
      if (data.status === 1 && p && nombreBase) {
        const marca = limpiar(p.brands)?.split(",")[0]?.trim() ?? null;
        const presentacion = limpiar(p.quantity);
        let nombre = nombreBase;
        // "Coca-Cola Original" ya dice la marca: no se repite "COCA-COLA SERVICES SA/NV".
        const palabrasMarca = (marca ?? "").toLowerCase().split(/[\s/]+/).filter((w) => w.length > 2);
        const yaTieneMarca = palabrasMarca.some((w) => nombre.toLowerCase().includes(w));
        if (marca && !yaTieneMarca && marca.length <= 25) nombre = `${marca} ${nombre}`;
        if (presentacion && !nombre.toLowerCase().includes(presentacion.toLowerCase())) nombre = `${nombre} ${presentacion}`;
        const etiqueta = Array.isArray(p.categories_tags)
          ? (p.categories_tags as string[]).filter((c) => typeof c === "string" && c.startsWith("es:")).pop()
          : undefined;
        const imagen = limpiar(p.image_front_small_url) ?? limpiar(p.image_front_url);
        valor = {
          nombre: capitalizar(nombre).slice(0, 120),
          marca,
          categoria: etiqueta ? capitalizar(etiqueta.slice(3).replace(/-/g, " ")) : null,
          presentacion,
          imagenUrl: imagen && imagen.startsWith("https://") ? imagen : null,
        };
      }
    }
  } catch {
    valor = null; // sin internet o lento: se escribe a mano
  }
  if (cache.size > 2000) cache.clear();
  cache.set(codigo, { valor, en: Date.now() });
  return valor;
}
