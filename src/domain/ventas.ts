import { round2, sumar2 } from "@/lib/redondeo";
import type { Comprobante, CondicionIVA, ItemNP, ItemVenta, LetraComprobante, NotaPedido, Pedido } from "./types";

export interface Totales {
  /** Suma de líneas con descuento por línea, antes del descuento general. */
  subtotal: number;
  descuento: number;
  neto: number;
  iva: number;
  total: number;
}

/** Importe neto de una línea (con su descuento de línea). */
export function importeLinea(item: { cantidad: number; precioUnitario: number; descuentoPct?: number }): number {
  return item.cantidad * item.precioUnitario * (1 - (item.descuentoPct || 0) / 100);
}

/**
 * Totales de un comprobante: subtotal → descuento general → neto → IVA → total. Cada renglón se
 * redondea a centavos antes de sumar y cada paso parte del anterior ya redondeado, así los números
 * impresos siempre cierran: Σ renglones = subtotal, subtotal − descuento = neto, neto + IVA = total.
 * `descuentoPct` e `ivaPct` en base 100.
 */
export function calcularTotales(
  items: { cantidad: number; precioUnitario: number; descuentoPct?: number }[],
  descuentoPct: number,
  ivaPct: number,
): Totales {
  const subtotal = sumar2(items.map(importeLinea));
  const descuento = round2(subtotal * ((descuentoPct || 0) / 100));
  const neto = round2(subtotal - descuento);
  const iva = round2(neto * (ivaPct / 100));
  return { subtotal, descuento, neto, iva, total: round2(neto + iva) };
}

/** Importe de una parte de la línea (lo pendiente, lo entregado): proporcional al importe guardado de la línea. */
export function importeParte(it: Pick<ItemNP, "cantidad" | "subtotal">, cantidad: number): number {
  return it.cantidad > 0 ? round2((it.subtotal * cantidad) / it.cantidad) : 0;
}

export interface Rentabilidad {
  ingreso: number;
  costo: number;
  margenBruto: number;
  margenPct: number;
}

/** Rentabilidad de una línea con su costo snapshot (sin IVA). */
export function calcularRentabilidadItem(item: Pick<ItemVenta, "cantidad" | "precioUnitario" | "costoUnitarioSnapshot"> & { descuentoPct?: number; subtotal?: number }, descuentoGeneralPct = 0, costoUnitario?: number): Rentabilidad {
  // El subtotal guardado sale de la cantidad exacta cargada (65 barras): el costo se lleva a esa misma cantidad.
  const bruto = item.cantidad * item.precioUnitario * (1 - (item.descuentoPct ?? 0) / 100);
  const guardado = bruto > 0 && item.subtotal != null ? item.subtotal / bruto : 1;
  const razon = Math.abs(guardado - 1) < 0.02 ? guardado : 1;
  const neto = razon === 1 ? importeLinea(item) : item.subtotal!;
  const exacta = item.cantidad * razon;
  const ingreso = neto * (1 - descuentoGeneralPct / 100);
  const costo = exacta * (costoUnitario ?? item.costoUnitarioSnapshot);
  const margenBruto = ingreso - costo;
  return { ingreso: round2(ingreso), costo: round2(costo), margenBruto: round2(margenBruto), margenPct: ingreso ? margenBruto / ingreso : 0 };
}

/**
 * Rentabilidad de un pedido = Σ (precio vendido − costo al momento de la venta) × cantidad.
 * Usa SIEMPRE el snapshot de costo de cada línea, nunca el costo actual.
 */
export function calcularRentabilidadPedido(pedido: Pick<Pedido, "items" | "descuentoPct">): Rentabilidad {
  let ingreso = 0;
  let costo = 0;
  for (const it of pedido.items) {
    const r = calcularRentabilidadItem(it, pedido.descuentoPct);
    ingreso += r.ingreso;
    costo += r.costo;
  }
  const margenBruto = ingreso - costo;
  return { ingreso: round2(ingreso), costo: round2(costo), margenBruto: round2(margenBruto), margenPct: ingreso ? margenBruto / ingreso : 0 };
}

/** Rentabilidad "si vendieras hoy": mismo precio con el costo actual. */
export function calcularRentabilidadACostoActual(
  pedido: Pick<Pedido, "items" | "descuentoPct">,
  costoActual: (productoId: string) => number,
): Rentabilidad {
  let ingreso = 0;
  let costo = 0;
  for (const it of pedido.items) {
    const r = calcularRentabilidadItem(it, pedido.descuentoPct, costoActual(it.productoId));
    ingreso += r.ingreso;
    costo += r.costo;
  }
  const margenBruto = ingreso - costo;
  return { ingreso: round2(ingreso), costo: round2(costo), margenBruto: round2(margenBruto), margenPct: ingreso ? margenBruto / ingreso : 0 };
}

/** Letra de factura fiscal (AC1) según la condición de IVA del cliente: RI → A, resto → B. */
export function letraFacturaPara(condicionIVA: CondicionIVA): LetraComprobante {
  return condicionIVA === "RI" ? "A" : "B";
}

/** Días de plazo según condición de pago. */
export function diasCondicionPago(c: string): number {
  return { CONTADO: 0, ANTICIPO: 0, CTA_CTE_15: 15, CTA_CTE_30: 30, CTA_CTE_60: 60 }[c] ?? 0;
}

/**
 * La venta como quedó: sin lo devuelto (cantidades, importes y totales netos; las líneas devueltas
 * por completo no figuran). Es lo que se imprime y lo que suman listados, reportes y margen. Una
 * venta anulada se muestra como era.
 */
export function ventaNeta<T extends Pick<NotaPedido, "items" | "monto" | "iva" | "total" | "estado">>(np: T): T {
  if (np.estado === "ANULADA" || !np.items.some((i) => (i.devueltos ?? 0) > 0)) return np;
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const items = np.items.flatMap<ItemNP>((i) => {
    if (!i.devueltos) return [i];
    const cantidad = r3(i.cantidad - i.devueltos);
    if (cantidad < 0.0005) return [];
    const f = cantidad / i.cantidad;
    return [{ ...i, cantidad, devueltos: undefined, cantidadVenta: i.cantidadVenta ? r3(i.cantidadVenta * f) : i.cantidadVenta, subtotal: round2(i.subtotal * f) }];
  });
  const monto = round2(items.reduce((a, i) => a + i.subtotal, 0));
  const f = np.monto > 0 ? monto / np.monto : 0;
  return { ...np, items, monto, iva: round2(np.iva * f), total: round2(np.total * f) };
}

/** Porcentaje entregado de una nota de pedido (0..1), descontando devoluciones. */
export function porcentajeEntregado(np: Pick<Pedido, "items">): number {
  const total = np.items.reduce((a, i) => a + i.cantidad - (i.devueltos ?? 0), 0);
  const ent = np.items.reduce((a, i) => a + Math.min(i.cantidad, i.entregados), 0);
  return total > 0 ? Math.min(1, ent / total) : 1;
}

/**
 * Contacto para la entrega que sale impreso en el remito y la hoja de ruta: el cargado en la venta
 * (persona y/o teléfono) o, si no hay, el contacto de la obra y el teléfono del cliente.
 */
export function contactoEntrega(o: { contacto?: string; obraContacto?: string; clienteContacto?: string; telefonoCliente?: string }): string {
  const explicito = o.contacto?.trim();
  if (explicito) return explicito;
  const tel = o.telefonoCliente?.trim();
  const obra = o.obraContacto?.trim() || o.clienteContacto?.trim();
  return [obra, tel && !(obra ?? "").includes(tel) ? `Tel. ${tel}` : ""].filter(Boolean).join(" · ");
}

/**
 * Cantidad facturada de cada línea de una NP (facturas no anuladas de la NP, por id de línea).
 * Una factura sin detalle de líneas (datos viejos) cubre la NP completa.
 */
export function facturadoPorLinea(np: Pick<NotaPedido, "id" | "items" | "comprobanteIds">, comprobantes: Pick<Comprobante, "id" | "tipo" | "estado" | "notaPedidoId" | "items">[]): Map<string, number> {
  const out = new Map<string, number>();
  const facturas = comprobantes.filter((c) => c.tipo === "FACTURA" && c.estado !== "ANULADO" && (np.comprobanteIds.includes(c.id) || c.notaPedidoId === np.id));
  for (const f of facturas) {
    if (!f.items?.length) {
      for (const i of np.items) out.set(i.id, i.cantidad);
      return out;
    }
    for (const fi of f.items) if (np.items.some((i) => i.id === fi.id)) out.set(fi.id, (out.get(fi.id) ?? 0) + fi.cantidad);
  }
  return out;
}

/**
 * Factura que se puede corregir en el lugar al modificar la venta: la única de la venta, interna
 * (F2), con sus líneas y hecha en este sistema. Una fiscal (F1) se corrige con nota de crédito.
 */
export function facturaCorregible(np: Pick<NotaPedido, "items" | "comprobanteIds">, comprobantes: Comprobante[]): Comprobante | undefined {
  const fs = comprobantes.filter((c) => np.comprobanteIds.includes(c.id) && c.tipo === "FACTURA" && c.estado !== "ANULADO");
  const f = fs.length === 1 ? fs[0] : undefined;
  if (!f || f.circuito !== 2 || f.arcaEstado === "AUTORIZADO" || !f.items?.length || f.ventaML || f.observaciones?.startsWith("Emitida en otro sistema")) return undefined;
  return f.items.every((i) => np.items.some((l) => l.id === i.id)) ? f : undefined;
}

/** Líneas de la NP (o parte de ellas) que todavía no se facturaron: lo agregado al modificar la venta. */
export function lineasPorFacturar(np: Pick<NotaPedido, "id" | "items" | "comprobanteIds">, comprobantes: Pick<Comprobante, "id" | "tipo" | "estado" | "notaPedidoId" | "items">[]): { item: ItemNP; cantidad: number }[] {
  const fact = facturadoPorLinea(np, comprobantes);
  return np.items.map((item) => ({ item, cantidad: Math.round((item.cantidad - (fact.get(item.id) ?? 0)) * 1000) / 1000 })).filter((l) => l.cantidad > 0.0005);
}
