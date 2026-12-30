/**
 * Disponibilidad de stock. Por producto y depósito:
 * - Físico: Σ movimientos.
 * - Pendiente de entrega: lo vendido o retirado de acopio (NP confirmadas) que sigue en el galpón.
 * - Reservado: cantidades de remitos en PICKING (ya se están preparando).
 * - Disponible para vender = Físico − Pendiente de entrega − Reservado.
 * - En tránsito: OC confirmadas sin recibir (+ por retirar de acopios con proveedores por cantidad).
 */
import type { AcopioProveedor, NotaPedido, OrdenCompra, Producto, Remito, TransferenciaStock } from "./types";
import { round2 } from "@/lib/redondeo";
import { pedidoDelAcopio } from "./acopiosProveedor";
import { pendienteLinea } from "./acopios";

const NP_ACTIVAS = new Set(["PENDIENTE", "ENTREGADA_PARCIAL"]);

/** Cantidad de cada línea de NP que está en remitos en PICKING (reservada). */
export function reservadoPorLinea(remitos: Remito[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of remitos)
    if (r.estado === "PICKING") for (const it of r.items) if (it.itemNPId) m.set(it.itemNPId, (m.get(it.itemNPId) ?? 0) + it.cantidad);
  return m;
}

export interface LineaPendiente {
  notaPedidoId: string;
  itemId: string;
  clienteId: string;
  obraId?: string;
  productoId: string;
  depositoId: string;
  pendiente: number;
  /** Precio neto de los descuentos de la línea y de la venta. */
  precio: number;
  /** Lo que vale esta parte: la porción del importe de la línea (con sus descuentos), en centavos. */
  importe: number;
}

/** Precio unitario que efectivamente se cobró: sin el descuento de la línea ni el general de la venta. */
export function precioNeto(n: Pick<NotaPedido, "descuentoPct">, it: Pick<NotaPedido["items"][number], "precioUnitario" | "descuentoPct">): number {
  return it.precioUnitario * (1 - (it.descuentoPct ?? 0) / 100) * (1 - (n.descuentoPct ?? 0) / 100);
}

/** Importe neto de una parte de la línea (lo pendiente, lo que se está preparando): sale del importe guardado, no de la cantidad redondeada. */
export function importeNetoParte(n: Pick<NotaPedido, "descuentoPct">, it: NotaPedido["items"][number], cantidad: number): number {
  return it.cantidad > 0 ? round2(((it.subtotal * cantidad) / it.cantidad) * (1 - (n.descuentoPct ?? 0) / 100)) : 0;
}

/** Depósito del que sale una línea: el suyo si el artículo sale siempre de otro lado (CD); si no, el de la venta. */
export function depositoDeLinea(n: Pick<NotaPedido, "depositoId">, it: Pick<NotaPedido["items"][number], "depositoId">): string {
  return it.depositoId || n.depositoId;
}

/** Artículos que salen del centro de distribución: arena, piedra, tosca, cascote y ladrillos (no los productos "para ladrillo"). */
const SALE_DE_CD = /\b(arenas?|piedras?|toscas?|cascotes?|ladrillos?)\b/i;
const PARA_OTRO = /\b(para|p\/|s[ií]mil|tipo)\b.*\b(arena|piedra|tosca|cascote|ladrillo)/i;
/** ¿La sucursal es el centro de distribución (CD)? */
export const esCentroDistribucion = (nombre: string) => /^\s*c\.?\s?d\.?\s*$|\bcentro de distribuci[oó]n\b/i.test(nombre);

/** Depósito de salida sugerido para un artículo nuevo: el de CD si es arena, piedra, tosca, cascote o ladrillo del corralón. */
export function depositoSalidaSugerido(p: { nombre: string; unidadNegocioId?: string }, sucursales: { nombre: string; depositoId: string }[], unidades: { id: string; nombre: string }[]): string | undefined {
  if (!SALE_DE_CD.test(p.nombre) || PARA_OTRO.test(p.nombre)) return undefined;
  if (/ferreter/i.test(unidades.find((u) => u.id === p.unidadNegocioId)?.nombre ?? "")) return undefined;
  return sucursales.find((s) => esCentroDistribucion(s.nombre))?.depositoId || undefined;
}

/** Depósito del que sale un artículo vendido desde `depositoVenta`. */
export function depositoSalida(p: Pick<Producto, "depositoSalidaId"> | undefined, depositoVenta: string): string {
  return p?.depositoSalidaId || depositoVenta;
}

/** Nombre corto del lugar del que sale: la sucursal si el depósito es el principal; si no, el depósito. */
export function nombreSalida(depositoId: string, db: { depositos: { id: string; nombre: string }[]; sucursales: { nombre: string; depositoId: string }[] }): string {
  return db.sucursales.find((s) => s.depositoId === depositoId)?.nombre ?? db.depositos.find((d) => d.id === depositoId)?.nombre ?? "otro depósito";
}

/** Líneas de NP con pendiente de entrega (sin contar lo que ya está en picking). */
export function lineasPendientes(notas: NotaPedido[], remitos: Remito[]): LineaPendiente[] {
  const res = reservadoPorLinea(remitos);
  const out: LineaPendiente[] = [];
  for (const n of notas) {
    if (!NP_ACTIVAS.has(n.estado)) continue;
    for (const it of n.items) {
      const p = pendienteLinea(it) - (res.get(it.id) ?? 0);
      if (p > 0.0005) out.push({ notaPedidoId: n.id, itemId: it.id, clienteId: n.clienteId, obraId: it.obraId, productoId: it.productoId, depositoId: depositoDeLinea(n, it), pendiente: p, precio: precioNeto(n, it), importe: importeNetoParte(n, it, p) });
    }
  }
  return out;
}

/** Líneas que ya se están preparando (remito en picking): todavía no se entregaron. */
export function lineasEnPreparacion(notas: NotaPedido[], remitos: Remito[]): LineaPendiente[] {
  const res = reservadoPorLinea(remitos);
  const out: LineaPendiente[] = [];
  if (!res.size) return out;
  for (const n of notas) {
    if (!NP_ACTIVAS.has(n.estado)) continue;
    for (const it of n.items) {
      const q = Math.min(res.get(it.id) ?? 0, pendienteLinea(it));
      if (q > 0.0005) out.push({ notaPedidoId: n.id, itemId: it.id, clienteId: n.clienteId, obraId: it.obraId, productoId: it.productoId, depositoId: depositoDeLinea(n, it), pendiente: q, precio: precioNeto(n, it), importe: importeNetoParte(n, it, q) });
    }
  }
  return out;
}

export function calcularPendienteEntrega(productoId: string, depositoId: string, notas: NotaPedido[], remitos: Remito[]): number {
  return lineasPendientes(notas, remitos)
    .filter((l) => l.productoId === productoId && l.depositoId === depositoId)
    .reduce((a, l) => a + l.pendiente, 0);
}

export function calcularReservado(productoId: string, depositoId: string, remitos: Remito[]): number {
  let q = 0;
  for (const r of remitos) if (r.estado === "PICKING" && r.depositoId === depositoId && (r.tipo === "VENTA" || r.tipo === "DESACOPIO")) for (const it of r.items) if (it.productoId === productoId) q += it.cantidad;
  return q;
}

/** OC confirmadas sin recibir hacia ese depósito. */
export function calcularEnTransito(productoId: string, depositoId: string, ordenesCompra: OrdenCompra[]): number {
  let q = 0;
  for (const oc of ordenesCompra) {
    if (oc.depositoDestinoId !== depositoId || (oc.estado !== "CONFIRMADA" && oc.estado !== "RECIBIDA_PARCIAL")) continue;
    for (const it of oc.items) if (it.productoId === productoId) q += Math.max(0, it.cantidadPedida - it.cantidadRecibida);
  }
  return q;
}

/** Unidades por retirar de acopios con proveedores por cantidad (aún no pedidas en OC). */
export function porRetirarAcopiosProveedor(productoId: string, depositoId: string, acopios: AcopioProveedor[], ordenesCompra: OrdenCompra[]): number {
  let q = 0;
  for (const a of acopios) {
    if (a.depositoDestinoId !== depositoId || a.modalidad !== "CANTIDAD" || a.estado === "CANCELADO") continue;
    const pactado = a.items?.find((i) => i.productoId === productoId)?.cantidadPactada ?? 0;
    if (!pactado) continue;
    const pedido = pedidoDelAcopio(a, ordenesCompra, productoId);
    q += Math.max(0, pactado - pedido);
  }
  return q;
}

export function calcularEnTransferencia(productoId: string, transferencias: TransferenciaStock[], depositoDestinoId?: string): number {
  let q = 0;
  for (const t of transferencias) {
    if (t.estado !== "EN_TRANSITO" || (depositoDestinoId && t.depositoDestinoId !== depositoDestinoId)) continue;
    for (const it of t.items) if (it.productoId === productoId) q += it.cantidad;
  }
  return q;
}

/** Disponible para vender = físico − pendiente de entrega − reservado. */
export function calcularDisponible(fisico: number, pendienteEntrega: number, reservado = 0): number {
  return fisico - pendienteEntrega - reservado;
}

export function estaBajoMinimo(producto: Pick<Producto, "stockMinimo">, fisico: number): boolean {
  return producto.stockMinimo > 0 && fisico < producto.stockMinimo;
}

export type EstadoStock = "OK" | "BAJO_MINIMO" | "SIN_STOCK";

export function estadoStock(producto: Pick<Producto, "stockMinimo">, fisico: number): EstadoStock {
  if (fisico <= 0) return "SIN_STOCK";
  if (estaBajoMinimo(producto, fisico)) return "BAJO_MINIMO";
  return "OK";
}
