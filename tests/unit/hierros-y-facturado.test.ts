import { describe, expect, it } from "vitest";
import { facturadoPorLinea, lineasPorFacturar } from "@/domain/ventas";
import { barrasDeHierroEnTN, barrasPorTonelada, baseDesdeBarras, errorUnidadAlternativa, pareceBarrasEnTN } from "@/domain/unidades";
import type { Comprobante, ItemNP, NotaPedido } from "@/domain/types";

const item = (id: string, cantidad: number): ItemNP => ({ id, productoId: `p_${id}`, cantidad, entregados: 0, precioUnitario: 100, costoUnitarioSnapshot: 50, subtotal: cantidad * 100 });
const np = (items: ItemNP[], comprobanteIds: string[] = []) => ({ id: "np1", items, comprobanteIds }) as Pick<NotaPedido, "id" | "items" | "comprobanteIds">;
const factura = (id: string, items: { id: string; cantidad: number }[] | undefined, estado: Comprobante["estado"] = "PENDIENTE") =>
  ({ id, tipo: "FACTURA", estado, notaPedidoId: "np1", items: items?.map((i) => ({ ...i, productoId: `p_${i.id}`, precioUnitario: 100, costoUnitarioSnapshot: 50, descuentoPct: 0 })) }) as Pick<Comprobante, "id" | "tipo" | "estado" | "notaPedidoId" | "items">;

describe("Facturado por línea (venta modificada)", () => {
  it("sin facturas: todo por facturar", () => {
    expect(lineasPorFacturar(np([item("a", 2)]), [])).toHaveLength(1);
  });
  it("factura completa + línea agregada: solo lo agregado", () => {
    const n = np([item("a", 2), item("b", 3)], ["f1"]);
    const r = lineasPorFacturar(n, [factura("f1", [{ id: "a", cantidad: 2 }])]);
    expect(r.map((l) => [l.item.id, l.cantidad])).toEqual([["b", 3]]);
  });
  it("cantidad aumentada: factura la diferencia", () => {
    const n = np([item("a", 5)], ["f1"]);
    expect(lineasPorFacturar(n, [factura("f1", [{ id: "a", cantidad: 2 }])])[0].cantidad).toBe(3);
  });
  it("facturas anuladas no cuentan", () => {
    const n = np([item("a", 2)], ["f1"]);
    expect(lineasPorFacturar(n, [factura("f1", [{ id: "a", cantidad: 2 }], "ANULADO")])).toHaveLength(1);
  });
  it("factura sin detalle (datos viejos) cubre toda la venta", () => {
    const n = np([item("a", 2), item("b", 1)], ["f1"]);
    expect(facturadoPorLinea(n, [factura("f1", undefined)]).get("b")).toBe(1);
    expect(lineasPorFacturar(n, [factura("f1", undefined)])).toHaveLength(0);
  });
});

describe("Hierro vendido por tonelada", () => {
  const h8 = { nombre: "Hierro ADN 420 8mm", unidad: "TN" as const };
  it("barras por tonelada según el diámetro del nombre", () => {
    expect(barrasDeHierroEnTN(h8)).toBe(211);
    expect(barrasDeHierroEnTN({ nombre: "Hierro ADN 420 10mm", unidad: "TN" })).toBe(135);
  });
  it("no aplica a mallas, alambres ni artículos en otra unidad", () => {
    expect(barrasDeHierroEnTN({ nombre: "Malla hierro 15x15 6mm", unidad: "TN" })).toBeNull();
    expect(barrasDeHierroEnTN({ nombre: "Alambre Fardo 1kg", unidad: "KG" })).toBeNull();
    expect(barrasDeHierroEnTN({ nombre: "Hierro 8mm", unidad: "UN", unidadAlternativa: "TN", factorAlternativa: 211 })).toBeNull();
  });
  it("la calculadora pasa barras a toneladas", () => {
    expect(baseDesdeBarras(150, h8).cantidad).toBe(0.711);
  });
  it("150 'toneladas' de hierro del 8 con 9,64 disponibles parecen barras", () => {
    expect(pareceBarrasEnTN(150, 9.64)).toBe(true);
    expect(pareceBarrasEnTN(0.711, 9.64)).toBe(false);
    expect(pareceBarrasEnTN(5, 1)).toBe(false);
    expect(pareceBarrasEnTN(12, 20)).toBe(false);
  });
  it("unidad TN con otra unidad en barras está mal configurada y se avisa", () => {
    expect(errorUnidadAlternativa({ unidad: "TN", unidadAlternativa: "UN", factorAlternativa: 375 })).toMatch(/barra/);
    // Y la calculadora no la toma como 1 barra = 375 toneladas: usa la tabla por diámetro.
    expect(barrasPorTonelada({ nombre: "Hierro 6mm", unidad: "TN", unidadAlternativa: "UN", factorAlternativa: 375 })).toBe(375);
  });
});
