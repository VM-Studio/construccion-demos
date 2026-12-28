/**
 * Sucursales: todo lo de una sucursal en un lugar (sus depósitos, el stock, lo que entra y sale de
 * mercadería, ventas, facturación y cobros). Funciones puras sobre el espejo de datos: los
 * movimientos de mercadería se arman desde los documentos (ingresos de compras, remitos hechos,
 * transferencias y ajustes), así no hace falta leer el kardex completo.
 */
import type { Comprobante, EstadoInicial, Producto, Sucursal } from "./types";
import { ventaNeta } from "./ventas";

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export type TipoMovMercaderia = "COMPRA" | "VENTA" | "DEVOLUCION" | "TRANSFERENCIA_ENTRADA" | "TRANSFERENCIA_SALIDA" | "AJUSTE";

export const TIPO_MOV_MERCADERIA_LABEL: Record<TipoMovMercaderia, string> = {
  COMPRA: "Ingreso de compra",
  VENTA: "Entrega de venta",
  DEVOLUCION: "Devolución de cliente",
  TRANSFERENCIA_ENTRADA: "Transferencia recibida",
  TRANSFERENCIA_SALIDA: "Transferencia enviada",
  AJUSTE: "Ajuste",
};

export interface MovMercaderia {
  clave: string;
  fecha: string;
  tipo: TipoMovMercaderia;
  depositoId: string;
  /** El otro depósito (transferencias). */
  otroDepositoId?: string;
  numero: string;
  /** Detalle: cliente, proveedor o motivo. */
  detalle: string;
  /** 1 entra, -1 sale. */
  signo: 1 | -1;
  /** Total de unidades (de distintas unidades: solo orientativo). */
  cantidad: number;
  items: { productoId: string; cantidad: number }[];
  href: string;
}

type Datos = Pick<EstadoInicial, "depositos" | "recepciones" | "remitos" | "transferencias" | "ajustes" | "clientes" | "proveedores" | "ordenesCompra"> & { config?: Pick<EstadoInicial["config"], "motivosAjuste"> };

export const depositosDe = (db: Pick<EstadoInicial, "depositos">, sucursalId: string) => db.depositos.filter((d) => d.sucursalId === sucursalId);

/** Movimientos de mercadería de los depósitos de una sucursal (o de un depósito), del más nuevo al más viejo. */
export function movimientosMercaderia(db: Datos, depositoIds: string[]): MovMercaderia[] {
  const deps = new Set(depositoIds);
  const out: MovMercaderia[] = [];
  const total = (items: { cantidad: number }[]) => r3(items.reduce((a, i) => a + i.cantidad, 0));
  for (const r of db.recepciones) {
    if (!deps.has(r.depositoId)) continue;
    const oc = db.ordenesCompra.find((o) => o.id === r.ordenCompraId);
    const prov = db.proveedores.find((p) => p.id === oc?.proveedorId)?.razonSocial ?? "";
    const items = r.items.filter((i) => i.cantidadRecibida > 0).map((i) => ({ productoId: i.productoId, cantidad: i.cantidadRecibida }));
    out.push({ clave: `REC:${r.id}`, fecha: r.fecha, tipo: "COMPRA", depositoId: r.depositoId, numero: r.numero, detalle: [prov, r.remitoProveedor && `Remito ${r.remitoProveedor}`].filter(Boolean).join(" · "), signo: 1, cantidad: total(items), items, href: `/compras/recepciones?id=${r.id}` });
  }
  for (const r of db.remitos) {
    if (!deps.has(r.depositoId) || r.estado !== "HECHO" || r.tipo === "TRANSFERENCIA") continue;
    const cli = db.clientes.find((c) => c.id === r.clienteId)?.razonSocial ?? "";
    const devolucion = r.tipo === "DEVOLUCION";
    out.push({ clave: `RM:${r.id}`, fecha: r.fechaEntrega ?? r.fecha, tipo: devolucion ? "DEVOLUCION" : "VENTA", depositoId: r.depositoId, numero: r.numero, detalle: cli, signo: devolucion ? 1 : -1, cantidad: total(r.items), items: r.items.map((i) => ({ productoId: i.productoId, cantidad: i.cantidad })), href: `/remitos/${r.id}` });
  }
  for (const t of db.transferencias) {
    if (t.estado === "CANCELADA" || t.estado === "PENDIENTE") continue;
    const items = t.items.map((i) => ({ productoId: i.productoId, cantidad: i.cantidad }));
    // Sale del origen al despachar; entra al destino al recibir.
    if (deps.has(t.depositoOrigenId)) out.push({ clave: `TRS:${t.id}`, fecha: t.fechaDespacho ?? t.fecha, tipo: "TRANSFERENCIA_SALIDA", depositoId: t.depositoOrigenId, otroDepositoId: t.depositoDestinoId, numero: t.numero, detalle: `A ${db.depositos.find((d) => d.id === t.depositoDestinoId)?.nombre ?? ""}${t.estado === "EN_TRANSITO" ? " · en tránsito" : ""}`, signo: -1, cantidad: total(items), items, href: `/stock/transferencias?id=${t.id}` });
    if (deps.has(t.depositoDestinoId) && t.estado === "RECIBIDA") out.push({ clave: `TRE:${t.id}`, fecha: t.fechaRecepcion ?? t.fecha, tipo: "TRANSFERENCIA_ENTRADA", depositoId: t.depositoDestinoId, otroDepositoId: t.depositoOrigenId, numero: t.numero, detalle: `De ${db.depositos.find((d) => d.id === t.depositoOrigenId)?.nombre ?? ""}`, signo: 1, cantidad: total(items), items, href: `/stock/transferencias?id=${t.id}` });
  }
  for (const a of db.ajustes) {
    if (!deps.has(a.depositoId)) continue;
    for (const signo of [1, -1] as const) {
      const items = a.items.filter((i) => i.signo === signo).map((i) => ({ productoId: i.productoId, cantidad: i.cantidad }));
      if (!items.length) continue;
      const motivos = [...new Set(a.items.filter((i) => i.signo === signo).map((i) => db.config?.motivosAjuste?.find((m) => m.codigo === i.motivo)?.nombre ?? i.motivo))].join(", ");
      out.push({ clave: `AJ:${a.id}:${signo}`, fecha: a.fecha, tipo: "AJUSTE", depositoId: a.depositoId, numero: a.numero, detalle: [motivos, a.observacion].filter(Boolean).join(" · "), signo, cantidad: total(items), items, href: `/stock/ajustes?id=${a.id}` });
    }
  }
  return out.sort((a, b) => b.fecha.localeCompare(a.fecha) || a.clave.localeCompare(b.clave));
}

/** Stock de cada artículo en los depósitos de la sucursal (solo los que tienen algo), valorizado al costo promedio. */
export function stockSucursal(db: Pick<EstadoInicial, "stock" | "productos">, depositoIds: string[]) {
  const deps = new Set(depositoIds);
  const prods = new Map(db.productos.map((p) => [p.id, p]));
  const porProducto = new Map<string, { producto: Producto; total: number; porDeposito: Record<string, number> }>();
  for (const s of db.stock) {
    if (!deps.has(s.depositoId) || !s.cantidadFisica) continue;
    const p = prods.get(s.productoId);
    if (!p) continue;
    const x = porProducto.get(p.id) ?? { producto: p, total: 0, porDeposito: {} };
    x.total = r3(x.total + s.cantidadFisica);
    x.porDeposito[s.depositoId] = r3((x.porDeposito[s.depositoId] ?? 0) + s.cantidadFisica);
    porProducto.set(p.id, x);
  }
  return [...porProducto.values()].map((x) => ({ ...x, valor: r2(Math.max(0, x.total) * (x.producto.costoPromedio || x.producto.costoUltimo || 0)) })).sort((a, b) => a.producto.nombre.localeCompare(b.producto.nombre));
}

/** Sucursal de un comprobante de venta: la suya, la de su venta o la de su punto de venta. */
export function sucursalDeComprobante(c: Comprobante, db: Pick<EstadoInicial, "notasPedido" | "sucursales">): string | undefined {
  if (c.sucursalId) return c.sucursalId;
  const np = c.notaPedidoId ? db.notasPedido.find((n) => n.id === c.notaPedidoId) : undefined;
  if (np) return np.sucursalId;
  const pv = c.numero.match(/ (\d{4})-/)?.[1];
  return pv ? db.sucursales.find((s) => s.puntoVenta === pv)?.id : undefined;
}

export interface ResumenSucursal {
  sucursal: Sucursal;
  depositos: number;
  articulosConStock: number;
  valorStock: number;
  ventas: number;
  cantidadVentas: number;
  facturado: number;
  cobrado: number;
  ingresosMercaderia: number;
  egresosMercaderia: number;
}

/** Números de una sucursal en un período. */
export function resumenSucursal(db: Datos & Pick<EstadoInicial, "stock" | "productos" | "notasPedido" | "comprobantes" | "cobranzas" | "sucursales">, sucursal: Sucursal, desde: string, hasta: string): ResumenSucursal {
  const deps = depositosDe(db, sucursal.id).map((d) => d.id);
  const stock = stockSucursal(db, deps);
  const enPeriodo = (f: string) => f >= desde && f <= hasta;
  const nps = db.notasPedido.filter((n) => n.sucursalId === sucursal.id && n.tipo === "VENTA" && n.estado !== "ANULADA" && n.estado !== "BORRADOR" && enPeriodo(n.fecha));
  const facturas = db.comprobantes.filter((c) => c.clienteId && c.estado !== "ANULADO" && (c.tipo === "FACTURA" || c.tipo === "NOTA_DEBITO" || c.tipo === "NOTA_CREDITO") && enPeriodo(c.fecha) && sucursalDeComprobante(c, db) === sucursal.id);
  const movs = movimientosMercaderia(db, deps).filter((m) => enPeriodo(m.fecha));
  return {
    sucursal,
    depositos: deps.length,
    articulosConStock: stock.filter((s) => s.total > 0).length,
    valorStock: r2(stock.reduce((a, s) => a + s.valor, 0)),
    ventas: r2(nps.reduce((a, n) => a + ventaNeta(n).total, 0)),
    cantidadVentas: nps.length,
    facturado: r2(facturas.reduce((a, c) => a + (c.tipo === "NOTA_CREDITO" ? -1 : 1) * c.total, 0)),
    // Lo cobrado de verdad (sin compensaciones de cuentas).
    cobrado: r2(db.cobranzas.filter((c) => !c.anulado && c.sucursalId === sucursal.id && enPeriodo(c.fecha)).reduce((a, c) => a + c.total - c.medios.filter((m) => m.medio === "COMPENSACION").reduce((b, m) => b + m.importe, 0), 0)),
    ingresosMercaderia: movs.filter((m) => m.signo === 1).length,
    egresosMercaderia: movs.filter((m) => m.signo === -1).length,
  };
}
