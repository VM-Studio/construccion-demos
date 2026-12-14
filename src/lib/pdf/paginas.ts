/**
 * Corte de un documento alto en páginas: cada página toma lo que entra y, si no es la última,
 * termina en el último corte permitido (entre filas o bloques) que deje la página al menos a la
 * mitad. Si no hay ninguno (un bloque más alto que media página), se corta al tope.
 */
export function tramosDePagina(alto: number, cortes: number[], porPagina: (indice: number) => number): [number, number][] {
  const tramos: [number, number][] = [];
  let desde = 0;
  while (desde < alto - 1) {
    const cabe = Math.max(1, porPagina(tramos.length));
    let hasta = Math.min(alto, desde + cabe);
    if (hasta < alto) {
      const corte = cortes.filter((y) => y > desde + cabe * 0.5 && y <= hasta).at(-1);
      if (corte) hasta = corte;
    }
    tramos.push([desde, hasta]);
    desde = hasta;
  }
  return tramos;
}

/** Nombre de archivo válido en Windows, macOS y celulares. */
export function nombreArchivoPdf(titulo: string): string {
  return `${titulo.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim() || "documento"}.pdf`;
}
