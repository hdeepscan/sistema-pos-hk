// Brillo de los botones que sigue al mouse: guarda la posición del puntero dentro del botón
// (--mx / --my) para el degradado de styles/cursor-pro.css. Solo con mouse; una vez por cuadro.
export function activarCursorPro() {
  if (typeof window === "undefined" || !window.matchMedia?.("(hover: hover) and (pointer: fine)").matches) return;
  let pendiente = 0;
  let ultimo: PointerEvent | null = null;
  document.addEventListener(
    "pointermove",
    (e) => {
      ultimo = e;
      if (pendiente) return;
      pendiente = requestAnimationFrame(() => {
        pendiente = 0;
        const ev = ultimo;
        const boton = (ev?.target as Element | null)?.closest?.("button") as HTMLElement | null;
        if (!ev || !boton) return;
        const r = boton.getBoundingClientRect();
        boton.style.setProperty("--mx", `${Math.round(ev.clientX - r.left)}px`);
        boton.style.setProperty("--my", `${Math.round(ev.clientY - r.top)}px`);
      });
    },
    { passive: true }
  );
}
