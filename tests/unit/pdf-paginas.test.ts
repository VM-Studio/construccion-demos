import { describe, expect, it } from "vitest";
import { nombreArchivoPdf, tramosDePagina } from "@/lib/pdf/paginas";

describe("tramosDePagina", () => {
  it("un documento corto entra en una sola página", () => {
    expect(tramosDePagina(800, [100, 400], () => 1000)).toEqual([[0, 800]]);
  });

  it("corta en el último corte permitido antes del tope, nunca en el medio de una fila", () => {
    const filas = Array.from({ length: 60 }, (_, i) => 100 + i * 27);
    const tramos = tramosDePagina(1800, filas, () => 1000);
    expect(tramos[0]).toEqual([0, 991]);
    expect(filas).toContain(tramos[0][1]);
    expect(tramos.at(-1)?.[1]).toBe(1800);
  });

  it("las páginas son contiguas y cubren todo el documento", () => {
    const tramos = tramosDePagina(5000, [300, 900, 1500, 2100, 2950, 3800, 4400], (i) => (i === 0 ? 1100 : 1050));
    tramos.forEach(([desde, hasta], i) => {
      expect(hasta).toBeGreaterThan(desde);
      if (i > 0) expect(desde).toBe(tramos[i - 1][1]);
    });
    expect(tramos[0][0]).toBe(0);
    expect(tramos.at(-1)?.[1]).toBe(5000);
  });

  it("sin cortes útiles (bloque más alto que media página) corta al tope", () => {
    expect(tramosDePagina(2500, [50], () => 1000)).toEqual([[0, 1000], [1000, 2000], [2000, 2500]]);
  });

  it("la primera página puede tener otro alto", () => {
    expect(tramosDePagina(2000, [], (i) => (i === 0 ? 1200 : 1000))[0]).toEqual([0, 1200]);
  });
});

describe("nombreArchivoPdf", () => {
  it("usa el título del documento", () => {
    expect(nombreArchivoPdf("Factura F1 0001-00000123")).toBe("Factura F1 0001-00000123.pdf");
  });

  it("saca los caracteres que Windows no acepta", () => {
    expect(nombreArchivoPdf('Orden de pago OP1 0001/00000012 · "ANULADA"')).toBe("Orden de pago OP1 0001-00000012 · -ANULADA-.pdf");
  });

  it("nunca queda vacío", () => {
    expect(nombreArchivoPdf("  ")).toBe("documento.pdf");
  });
});

describe("nombreArchivoPdf en Windows", () => {
  it("no termina en punto ni en espacio", () => {
    expect(nombreArchivoPdf("Resumen de cuenta al 14/12/2026 ...")).toBe("Resumen de cuenta al 14-12-2026.pdf");
  });

  it("corta nombres larguísimos", () => {
    expect(nombreArchivoPdf("x".repeat(400)).length).toBe(154);
  });
});
