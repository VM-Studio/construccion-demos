import { pesoKgDe } from "@/domain/unidades";
import type { Despacho, Producto } from "@/domain/types";

/** Peso total de un despacho en kg. */
export function pesoDespacho(d: Pick<Despacho, "items">, productos: Producto[]): number {
  const prod = new Map(productos.map((p) => [p.id, p]));
  return d.items.reduce((a, i) => a + pesoKgDe(i.cantidad, prod.get(i.productoId)), 0);
}
