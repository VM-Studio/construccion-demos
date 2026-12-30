/** Importes de órdenes de compra y recepciones: cada renglón en centavos con la cantidad exacta cargada. */
import { round2, sumar2 } from "@/lib/redondeo";
import type { ItemOC, Producto } from "./types";
import { parteDeLinea } from "./unidades";

type BuscarProducto = (id: string) => Producto | undefined;
type LineaOC = Pick<ItemOC, "productoId" | "cantidadPedida" | "costoUnitario" | "unidadVenta" | "cantidadVenta"> & { descuentoPct?: number };

/** Importe de `cantidad` (lo pedido, lo recibido, lo que falta) de una línea de la orden, con su descuento. */
export function importeOC(i: LineaOC, cantidad: number, producto: BuscarProducto, costo = i.costoUnitario): number {
  const { exacta } = parteDeLinea(cantidad, { cantidad: i.cantidadPedida, unidadVenta: i.unidadVenta, cantidadVenta: i.cantidadVenta }, producto(i.productoId));
  return round2(exacta * costo * (1 - (i.descuentoPct || 0) / 100));
}

function totales(importes: number[], ivaPct: number) {
  const subtotal = sumar2(importes);
  const iva = round2(subtotal * (ivaPct / 100));
  return { subtotal, iva, total: round2(subtotal + iva) };
}

export function totalesOC(items: ItemOC[], ivaPct: number, producto: BuscarProducto) {
  return totales(items.map((i) => importeOC(i, i.cantidadPedida, producto)), ivaPct);
}

/** Totales en dólares de una OC en USD (desde `costoUSD`). */
export function totalesOCUSD(items: ItemOC[], ivaPct: number, producto: BuscarProducto) {
  return totales(items.map((i) => importeOC(i, i.cantidadPedida, producto, i.costoUSD ?? 0)), ivaPct);
}
