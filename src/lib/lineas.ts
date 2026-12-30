/** Presentación de líneas de venta en la unidad en que se vendieron (ej. hierro en barras o por tonelada). */
import type { ItemNP, ItemRemito, NotaPedido, Producto, Unidad } from "@/domain/types";
import { barrasDeHierroEnTN, barrasDeHierroEnUN, cantidadEnVenta, importeExacto, esAlternativa, parteDeLinea, precioEn } from "@/domain/unidades";
import { formatNumber, formatQty } from "./format";

type Linea = { cantidad: number; precioUnitario: number; unidadVenta?: Unidad; cantidadVenta?: number; descuentoPct?: number };

/** "50 barras" para hierro en barras (aunque el artículo se lleve en toneladas); si no, la unidad de siempre. */
export function textoCantidad(cantidad: number, unidad: Unidad, p: Producto | undefined): string {
  const enBarras = unidad === "UN" && (barrasDeHierroEnTN(p) || barrasDeHierroEnUN(p));
  if (!enBarras) return formatQty(cantidad, unidad);
  const entera = Math.abs(cantidad - Math.round(cantidad)) < 1e-6;
  return `${formatNumber(cantidad, entera ? 0 : 2)} ${Math.abs(cantidad) === 1 ? "barra" : "barras"}`;
}

type Cantidades = { acopiado: number; retirado: number; entregado: number; queda: number; pendienteRemitir: number; porEntregar: number };

/** Artículo acopiado en la unidad en que se acopió (65 barras y no 0,308 tn): cantidades, textos y precio. */
export function presentarAcopiado(a: Cantidades & { unidadVenta?: Unidad; enVenta?: Cantidades; precio: number }, p: Producto | undefined) {
  const alt = !!a.enVenta && esAlternativa(p, a.unidadVenta);
  const unidad = alt ? a.unidadVenta! : (p?.unidad ?? "UN");
  const q = alt ? a.enVenta! : a;
  const t = (n: number) => textoCantidad(n, unidad, p);
  return { unidad, acopiado: t(q.acopiado), retirado: t(q.retirado), entregado: t(q.entregado), queda: t(q.queda), pendienteRemitir: t(q.pendienteRemitir), porEntregar: t(q.porEntregar), precio: alt ? precioEn(a.precio, p, a.unidadVenta) : a.precio };
}

export function presentarLinea(l: Linea, p: Producto | undefined) {
  const alt = esAlternativa(p, l.unidadVenta);
  const unidad = alt ? l.unidadVenta! : (p?.unidad ?? "UN");
  const cantidad = cantidadEnVenta(l, p);
  // Importe con la cantidad exacta (50 barras × precio por barra), igual que el total del documento.
  const importe = importeExacto({ ...l, precio: l.precioUnitario }, p);
  return { cantidad, unidad, texto: textoCantidad(cantidad, unidad, p), precio: alt ? precioEn(l.precioUnitario, p, l.unidadVenta) : l.precioUnitario, importe };
}

/**
 * Cantidad de un ítem de remito en la unidad en que se vendió la línea de la nota de pedido
 * (50 barras y no 0,37 tn), proporcional si el remito lleva una parte.
 */
export function presentarItemRemito(it: Pick<ItemRemito, "cantidad" | "itemNPId">, np: Pick<NotaPedido, "items"> | undefined, p: Producto | undefined): { cantidad: number; unidad: Unidad; texto: string } {
  const linea: ItemNP | undefined = it.itemNPId ? np?.items.find((i) => i.id === it.itemNPId) : undefined;
  if (linea && esAlternativa(p, linea.unidadVenta)) {
    const enVenta = parteDeLinea(it.cantidad, linea, p).enVenta ?? cantidadEnVenta({ cantidad: it.cantidad, unidadVenta: linea.unidadVenta }, p);
    return { cantidad: enVenta, unidad: linea.unidadVenta!, texto: textoCantidad(enVenta, linea.unidadVenta!, p) };
  }
  const unidad = p?.unidad ?? "UN";
  return { cantidad: it.cantidad, unidad, texto: textoCantidad(it.cantidad, unidad, p) };
}

/** Una parte de la línea (entregado, devuelto, pendiente) en la unidad en que se vendió. */
export function textoParte(cantidadBase: number, linea: Pick<ItemNP, "cantidad" | "unidadVenta" | "cantidadVenta">, p: Producto | undefined): string {
  if (!esAlternativa(p, linea.unidadVenta)) return formatNumber(cantidadBase, Number.isInteger(cantidadBase) ? 0 : 3);
  const q = parteDeLinea(cantidadBase, linea, p).enVenta ?? cantidadEnVenta({ cantidad: cantidadBase, unidadVenta: linea.unidadVenta }, p);
  return formatNumber(q, Math.abs(q - Math.round(q)) < 1e-6 ? 0 : 2);
}
