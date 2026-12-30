/**
 * Único redondeo de importes del sistema. Redondea "medio para arriba" en valor absoluto (como la
 * base y como una calculadora) y sin el error de la coma flotante: 1,005 → 1,01 y 10,075 → 10,08,
 * donde `Math.round(n * 100) / 100` daba 1,00 y 10,07.
 */
export function redondear(n: number, decimales: number): number {
  if (!Number.isFinite(n)) return n;
  const f = 10 ** decimales;
  const v = Math.round(Number((Math.abs(n) * f).toPrecision(15))) / f;
  return n < 0 && v !== 0 ? -v : v;
}

/** Importes: centavos. */
export const round2 = (n: number): number => redondear(n, 2);
/** Cantidades: milésimas. */
export const round3 = (n: number): number => redondear(n, 3);

/** Suma de importes ya redondeados, sin arrastrar decimales (0,1 + 0,2 = 0,3). */
export const sumar2 = (xs: number[]): number => round2(xs.reduce((a, x) => a + round2(x), 0));
