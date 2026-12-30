import { round2 } from "@/lib/redondeo";
import type { ListaPrecios, PrecioProducto, Producto } from "./types";

export type Redondeo = 1 | 10 | 100;

/** Redondea un precio al múltiplo indicado ($1, $10, $100). */
export function redondearPrecio(precio: number, redondeo: Redondeo = 10): number {
  return Math.round(precio / redondeo) * redondeo;
}

/** Precio de venta = costo × (1 + markup). `markupPct` en base 100 (ej. 28). */
export function calcularPrecioDesdeMarkup(costo: number, markupPct: number, redondeo: Redondeo = 10): number {
  return redondearPrecio(costo * (1 + markupPct / 100), redondeo);
}

/** Markup efectivo de un precio sobre un costo (base 100). */
export function markupEfectivo(precio: number, costo: number): number {
  if (!costo) return 0;
  return ((precio - costo) / costo) * 100;
}

/** Busca el precio de un producto en una lista. */
export function obtenerPrecio(productoId: string, listaId: string, precios: PrecioProducto[]): number {
  return precios.find((p) => p.productoId === productoId && p.listaPreciosId === listaId)?.precio ?? 0;
}

export interface FiltroActualizacion {
  productoIds: string[];
  listaIds: string[];
}

export type ModoActualizacion =
  | { tipo: "AUMENTAR"; pct: number }
  | { tipo: "DISMINUIR"; pct: number }
  | { tipo: "MARKUP"; markups: Record<string, number> }
  /** Solo artículos con costo en USD: costo USD × tipo de cambio × (1 + markup de la lista). */
  | { tipo: "DESDE_USD"; markups: Record<string, number>; tipoCambio: number };

/** Costo en pesos de un costo en dólares (redondeado a centavos). */
export function costoEnPesos(costoUSD: number, tipoCambio: number): number {
  return round2(costoUSD * tipoCambio);
}

/** El artículo tiene su costo de referencia en dólares. */
export function costoEnDolares(p: Pick<Producto, "monedaCosto" | "costoUSD">): boolean {
  return p.monedaCosto === "USD" && (p.costoUSD ?? 0) > 0;
}

/** Precio de venta desde el costo en USD: costo USD × tipo de cambio × (1 + markup). */
export function calcularPrecioDesdeUSD(costoUSD: number, tipoCambio: number, markupPct: number, redondeo: Redondeo = 10): number {
  return calcularPrecioDesdeMarkup(costoUSD * tipoCambio, markupPct, redondeo);
}

export interface CambioPrecio {
  productoId: string;
  listaPreciosId: string;
  anterior: number;
  nuevo: number;
}

/**
 * Calcula los cambios de una actualización masiva de precios.
 * - AUMENTAR / DISMINUIR aplican el % sobre el precio actual.
 * - MARKUP recalcula desde el costo promedio + markup por lista.
 * - DESDE_USD recalcula desde el costo en dólares × tipo de cambio + markup por lista; los
 *   artículos con costo en pesos se saltean.
 * Devuelve sólo los cambios (no muta).
 */
export function calcularActualizacionMasiva(
  precios: PrecioProducto[],
  productos: Producto[],
  filtro: FiltroActualizacion,
  modo: ModoActualizacion,
  redondeo: Redondeo = 10,
): CambioPrecio[] {
  const prods = new Map(productos.map((p) => [p.id, p]));
  const listas = new Set(filtro.listaIds);
  const cambios: CambioPrecio[] = [];
  for (const productoId of filtro.productoIds) {
    const p = prods.get(productoId);
    if (!p) continue;
    if (modo.tipo === "DESDE_USD" && !costoEnDolares(p)) continue;
    for (const listaId of listas) {
      const anterior = obtenerPrecio(productoId, listaId, precios);
      let nuevo = anterior;
      if (modo.tipo === "AUMENTAR") nuevo = redondearPrecio(anterior * (1 + modo.pct / 100), redondeo);
      else if (modo.tipo === "DISMINUIR") nuevo = redondearPrecio(anterior * (1 - modo.pct / 100), redondeo);
      else if (modo.tipo === "DESDE_USD") nuevo = calcularPrecioDesdeUSD(p.costoUSD ?? 0, modo.tipoCambio, modo.markups[listaId] ?? 0, redondeo);
      else nuevo = calcularPrecioDesdeMarkup(p.costoPromedio, modo.markups[listaId] ?? 0, redondeo);
      cambios.push({ productoId, listaPreciosId: listaId, anterior, nuevo });
    }
  }
  return cambios;
}

/**
 * Aplica una actualización masiva y devuelve la nueva lista de precios.
 * `pct` positivo aumenta, negativo disminuye.
 */
export function aplicarActualizacionMasiva(
  precios: PrecioProducto[],
  filtro: FiltroActualizacion,
  pct: number,
  redondeo: Redondeo = 10,
  ahora = new Date().toISOString(),
): PrecioProducto[] {
  const prods = new Set(filtro.productoIds);
  const listas = new Set(filtro.listaIds);
  return precios.map((p) =>
    prods.has(p.productoId) && listas.has(p.listaPreciosId)
      ? { ...p, precio: redondearPrecio(p.precio * (1 + pct / 100), redondeo), actualizadoEn: ahora }
      : p,
  );
}

/** Aplica una lista de cambios ya calculados. */
export function aplicarCambiosPrecio(precios: PrecioProducto[], cambios: CambioPrecio[], ahora: string): PrecioProducto[] {
  const key = (a: string, b: string) => `${a}|${b}`;
  const map = new Map(cambios.map((c) => [key(c.productoId, c.listaPreciosId), c.nuevo]));
  return precios.map((p) => {
    const n = map.get(key(p.productoId, p.listaPreciosId));
    return n !== undefined ? { ...p, precio: n, actualizadoEn: ahora } : p;
  });
}

// ───────────────────────── Listas especiales por cliente ─────────────────────────

interface DatosPrecio {
  precios: PrecioProducto[];
  listasPrecios: ListaPrecios[];
  productos: Pick<Producto, "id" | "rubroId" | "costoPromedio">[];
}

/**
 * Precio de un artículo en una lista. Las listas generales tienen un precio por artículo. Las
 * especiales de un cliente: precio cargado a mano → markup sobre costo del rubro (ej. hierro al
 * 12 %) → lista base con su ajuste (ej. Mayorista − 3 %).
 */
export function precioLista(productoId: string, listaId: string, db: DatosPrecio): number {
  const propio = db.precios.find((p) => p.productoId === productoId && p.listaPreciosId === listaId);
  if (propio) return propio.precio;
  const lista = db.listasPrecios.find((l) => l.id === listaId);
  if (!lista?.clienteId) return 0;
  const prod = db.productos.find((p) => p.id === productoId);
  const regla = prod && lista.reglasRubro?.find((r) => r.rubroId === prod.rubroId);
  if (prod && regla && prod.costoPromedio > 0) return calcularPrecioDesdeMarkup(prod.costoPromedio, regla.markupPct);
  if (!lista.listaBaseId) return 0;
  const base = obtenerPrecio(productoId, lista.listaBaseId, db.precios);
  return base ? redondearPrecio(base * (1 + (lista.ajustePct ?? 0) / 100), 1) : 0;
}

/** De dónde sale el precio de una lista especial (para mostrarlo en la ficha). */
export function origenPrecioEspecial(productoId: string, lista: ListaPrecios, db: DatosPrecio): "MANUAL" | "RUBRO" | "BASE" | "SIN_PRECIO" {
  if (db.precios.some((p) => p.productoId === productoId && p.listaPreciosId === lista.id)) return "MANUAL";
  const prod = db.productos.find((p) => p.id === productoId);
  if (prod && lista.reglasRubro?.some((r) => r.rubroId === prod.rubroId) && prod.costoPromedio > 0) return "RUBRO";
  return lista.listaBaseId && obtenerPrecio(productoId, lista.listaBaseId, db.precios) ? "BASE" : "SIN_PRECIO";
}
