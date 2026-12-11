import * as XLSX from "xlsx";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { bufferABase64, textoABase64 } from "./base64";
import { electronAPI } from "./electron-api";

export interface ColumnaExport<T = any> {
  encabezado: string;
  clave: keyof T & string;
  formato?: (valor: any, fila: T) => string;
}

function valorFila<T>(col: ColumnaExport<T>, fila: T): string {
  const crudo = (fila as any)[col.clave];
  if (col.formato) return col.formato(crudo, fila);
  return crudo === null || crudo === undefined ? "" : String(crudo);
}

function escaparCsv(valor: string): string {
  if (/[",\n]/.test(valor)) return `"${valor.replace(/"/g, '""')}"`;
  return valor;
}

export async function exportarExcel<T>(nombreArchivo: string, columnas: ColumnaExport<T>[], filas: T[]) {
  const datos = filas.map((fila) => {
    const obj: Record<string, string> = {};
    for (const c of columnas) obj[c.encabezado] = valorFila(c, fila);
    return obj;
  });
  const hoja = XLSX.utils.json_to_sheet(datos, { header: columnas.map((c) => c.encabezado) });
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja, "Datos");
  const arrayBuffer = XLSX.write(libro, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  await electronAPI.guardarArchivo({
    nombreSugerido: `${nombreArchivo}.xlsx`,
    contenidoBase64: bufferABase64(arrayBuffer),
  });
}

export async function exportarCSV<T>(nombreArchivo: string, columnas: ColumnaExport<T>[], filas: T[]) {
  const encabezado = columnas.map((c) => escaparCsv(c.encabezado)).join(",");
  const cuerpo = filas.map((fila) => columnas.map((c) => escaparCsv(valorFila(c, fila))).join(","));
  const contenido = [encabezado, ...cuerpo].join("\n");
  await electronAPI.guardarArchivo({
    nombreSugerido: `${nombreArchivo}.csv`,
    contenidoBase64: textoABase64("\uFEFF" + contenido),
  });
}

export async function exportarPDF<T>(
  nombreArchivo: string,
  titulo: string,
  columnas: ColumnaExport<T>[],
  filas: T[]
) {
  const doc = new jsPDF({ orientation: columnas.length > 5 ? "landscape" : "portrait" });
  doc.setFontSize(14);
  doc.text(titulo, 14, 16);
  autoTable(doc, {
    startY: 22,
    head: [columnas.map((c) => c.encabezado)],
    body: filas.map((fila) => columnas.map((c) => valorFila(c, fila))),
    styles: { fontSize: 8 },
    headStyles: { fillColor: [31, 91, 255] },
    // Pie discreto en cada hoja: "Hecho con CENTRALA · centrala.com.co".
    didDrawPage: () => {
      const alto = doc.internal.pageSize.getHeight();
      const ancho = doc.internal.pageSize.getWidth();
      doc.setFontSize(7);
      doc.setTextColor(148, 163, 184);
      doc.textWithLink("Hecho con CENTRALA · centrala.com.co", ancho - 14, alto - 6, {
        url: "https://centrala.com.co/?utm_source=pdf",
        align: "right",
      } as any);
      doc.setTextColor(0, 0, 0);
    },
  });
  const arrayBuffer = doc.output("arraybuffer");
  await electronAPI.guardarArchivo({
    nombreSugerido: `${nombreArchivo}.pdf`,
    contenidoBase64: bufferABase64(arrayBuffer),
  });
}

/** Excel con varias hojas y números de verdad (para sumar en Excel). */
export async function exportarExcelHojas(
  nombreArchivo: string,
  hojas: { nombre: string; filas: Record<string, string | number | null>[] }[]
) {
  const libro = XLSX.utils.book_new();
  for (const h of hojas) {
    const hoja = XLSX.utils.json_to_sheet(h.filas);
    // Ancho de columnas según el contenido.
    const claves = Object.keys(h.filas[0] ?? {});
    hoja["!cols"] = claves.map((k) => ({
      wch: Math.min(45, Math.max(k.length, ...h.filas.map((f) => String(f[k] ?? "").length)) + 2),
    }));
    XLSX.utils.book_append_sheet(libro, hoja, h.nombre.slice(0, 31));
  }
  const arrayBuffer = XLSX.write(libro, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  await electronAPI.guardarArchivo({
    nombreSugerido: `${nombreArchivo}.xlsx`,
    contenidoBase64: bufferABase64(arrayBuffer),
  });
}

// Libro de Excel con varias hojas (los números quedan como números).
export async function exportarLibroExcel(nombreArchivo: string, hojas: { nombre: string; filas: (string | number | null)[][]; anchos?: number[] }[]) {
  const libro = XLSX.utils.book_new();
  for (const h of hojas) {
    const hoja = XLSX.utils.aoa_to_sheet(h.filas);
    if (h.anchos) hoja["!cols"] = h.anchos.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(libro, hoja, h.nombre.slice(0, 31));
  }
  const arrayBuffer = XLSX.write(libro, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  await electronAPI.guardarArchivo({ nombreSugerido: `${nombreArchivo}.xlsx`, contenidoBase64: bufferABase64(arrayBuffer) });
}
