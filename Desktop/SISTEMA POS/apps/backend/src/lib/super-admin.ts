// Quién puede entrar al panel de administración de CENTRALA (clientes, licencias, accesos):
// solo el dueño de la plataforma, por su correo (variable SUPER_ADMIN_EMAIL en Railway, o el
// correo por defecto).
export const CORREO_DUENO = (process.env.SUPER_ADMIN_EMAIL || "hnieto@deepscan.com.co").trim().toLowerCase();

// Comparación EXACTA con lo guardado: antes se ignoraban mayúsculas y espacios, y como la base sí
// los distingue, un usuario podía guardarse "HNieto@…" y quedar como dueño. Al arrancar,
// revisarCorreoDueno() deja el correo real del dueño en minúscula.
export function esSuperAdmin(usuario: { email: string }): boolean {
  return usuario.email === CORREO_DUENO;
}
