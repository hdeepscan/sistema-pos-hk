import { prisma } from "./prisma.js";
import { leerAjuste, guardarAjuste } from "./plataforma.js";

// Precios de CENTRALA 2027 (hoja "Costeo CENTRALA 2027"). Se aplican UNA sola vez al arrancar el
// servidor; después el dueño los puede seguir cambiando desde el panel (Planes y cupones) sin que
// esto los vuelva a pisar.
// "precio" es lo que costaría pagando mes a mes; "descuento" es el ahorro del plan largo.
const MENSUAL = 46000;
export const PRECIOS_2027 = [
  { tipoPlan: "MENSUAL", meses: 1, dias: 30, precioFinal: 46000 },
  { tipoPlan: "TRIMESTRAL", meses: 3, dias: 90, precioFinal: 126500 },
  { tipoPlan: "SEMESTRAL", meses: 6, dias: 180, precioFinal: 234600 },
  { tipoPlan: "ANUAL", meses: 12, dias: 365, precioFinal: 414000 },
] as const;

const CLAVE = "precios_2027_aplicados";

export async function aplicarPreciosNuevos() {
  try {
    if (await leerAjuste(CLAVE)) return;
    for (const p of PRECIOS_2027) {
      const precio = MENSUAL * p.meses;
      const datos = { precio, descuento: precio - p.precioFinal, precioFinal: p.precioFinal, diasDuracion: p.dias, activo: true };
      await prisma.precioPlan.upsert({
        where: { tipoPlan: p.tipoPlan as any },
        create: { tipoPlan: p.tipoPlan as any, ...datos, precioXUsuarioAdicional: 5000 },
        update: datos,
      });
    }
    await guardarAjuste(CLAVE, new Date().toISOString());
    console.log("💲 Precios 2027 aplicados: Mensual $46.000, Trimestral $126.500, Semestral $234.600, Anual $414.000");
  } catch (e: any) {
    console.error("No se pudieron aplicar los precios 2027:", e?.message);
  }
}
