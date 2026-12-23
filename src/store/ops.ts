/**
 * Operaciones transaccionales reutilizadas por varias slices.
 * Todas reciben la transacción y aplican reglas de `src/domain`.
 */
import { soloSusClientes, veCliente } from "@/domain/visibilidad";
import { addDays, parseISO } from "date-fns";
import type { Circuito, Cliente, Comprobante, CondicionIVA, ItemVenta, MedioCobro, MovimientoCaja, NotaPedido, Remito } from "@/domain/types";
import { parteDeLinea, pesoKgDe } from "@/domain/unidades";
import { validarCUIT, buscarPorCuit } from "@/domain/cuit";
import { aceptaMoneda, cajaPorDefecto, entregadoYVuelto, esVuelto, cuentaMercadoPago } from "@/domain/caja";
import { calcularDisponible, calcularPendienteEntrega, calcularReservado, depositoDeLinea, lineasPendientes } from "@/domain/stock";
import { estadoDerivado, pendienteLinea, saldoDisponible } from "@/domain/acopios";
import { diasCondicionPago, letraFacturaPara } from "@/domain/ventas";
import { estadoPorSaldo } from "@/domain/cuentasCorrientes";
import { formatQty } from "@/lib/format";
import { newId } from "@/lib/utils";
import { ErrorNegocio, r2 } from "./helpers";
import type { Tx } from "./tx";

export function nombreProducto(tx: Tx, productoId: string) {
  const p = tx.find("productos", productoId);
  return p ? `${p.codigo} ${p.nombre}` : productoId;
}

export function puntoVentaDe(tx: Tx, sucursalId: string) {
  return tx.find("sucursales", sucursalId)?.puntoVenta ?? "0001";
}

export function puntoVentaRemitoDe(tx: Tx, sucursalId: string) {
  return tx.find("sucursales", sucursalId)?.puntoVentaRemito ?? "00016";
}

/** Pendiente de entrega (NP confirmadas sin remitir, fuera de picking). */
export function pendienteEntrega(tx: Tx, productoId: string, depositoId: string) {
  return calcularPendienteEntrega(productoId, depositoId, tx.get("notasPedido"), tx.get("remitos"));
}

/** Reservado: remitos en picking. */
export function reservado(tx: Tx, productoId: string, depositoId: string) {
  return calcularReservado(productoId, depositoId, tx.get("remitos"));
}

/** Disponible para vender = físico − pendiente de entrega − reservado. */
export function disponible(tx: Tx, productoId: string, depositoId: string) {
  return calcularDisponible(tx.fisico(productoId, depositoId), pendienteEntrega(tx, productoId, depositoId), reservado(tx, productoId, depositoId));
}

/** Mensaje estándar de sobreventa. */
export function mensajeSinDisponible(tx: Tx, productoId: string, depositoId: string, pedido: number) {
  const u = tx.find("productos", productoId)?.unidad ?? "UN";
  const dep = tx.find("depositos", depositoId)?.nombre ?? "el depósito";
  const fis = tx.fisico(productoId, depositoId);
  const pend = pendienteEntrega(tx, productoId, depositoId) + reservado(tx, productoId, depositoId);
  return `No hay disponible suficiente de ${nombreProducto(tx, productoId)} en ${dep}: físico ${formatQty(fis, u)}, pendiente de entrega ${formatQty(pend, u)}, disponible ${formatQty(Math.max(0, fis - pend), u)} (pedido ${formatQty(pedido, u)}).`;
}

/** Recalcula estado y bandera de pendiente de entrega de una NP (no toca BORRADOR ni ANULADA). */
export function actualizarEstadoNP(tx: Tx, npId: string) {
  const np = tx.must("notasPedido", npId);
  if (np.estado === "BORRADOR" || np.estado === "ANULADA") return np;
  const pend = np.items.some((i) => pendienteLinea(i) > 0.0005);
  const algo = np.items.some((i) => i.entregados > 0);
  const estado: NotaPedido["estado"] = !pend ? "ENTREGADA" : algo ? "ENTREGADA_PARCIAL" : "PENDIENTE";
  // pendienteEntrega es la intención del vendedor (retira después / entrega programada); se apaga al completar.
  const pendienteEntrega = pend && np.pendienteEntrega;
  if (estado !== np.estado || pendienteEntrega !== np.pendienteEntrega) return tx.patch("notasPedido", np.id, { estado, pendienteEntrega });
  return np;
}

/** Saldo disponible actual de un acopio. */
export function saldoAcopio(tx: Tx, acopioId: string) {
  const a = tx.must("acopios", acopioId);
  return saldoDisponible(a, tx.get("notasPedido"), tx.get("devoluciones"), tx.get("ajustesAcopio"));
}

/** Recalcula el estado derivado de un acopio (vigente / vencido / agotado). */
export function actualizarEstadoAcopio(tx: Tx, acopioId: string) {
  const a = tx.must("acopios", acopioId);
  const e = estadoDerivado(a, new Date(), saldoAcopio(tx, acopioId));
  if (e !== a.estado) tx.patch("acopios", a.id, { estado: e });
}

/** Cantidad pendiente de una línea que todavía no está en ningún remito abierto (INICIAL/PICKING). */
export function pendienteSinRemito(tx: Tx, np: NotaPedido, itemId: string) {
  const it = np.items.find((i) => i.id === itemId);
  if (!it) return 0;
  let enRemitos = 0;
  for (const r of tx.get("remitos"))
    if ((r.estado === "INICIAL" || r.estado === "PICKING") && r.notaPedidoId === np.id) for (const x of r.items) if (x.itemNPId === itemId) enRemitos += x.cantidad;
  return Math.max(0, pendienteLinea(it) - enRemitos);
}

/** Sucursal dueña de un depósito (la que prepara y emite el remito). */
export function sucursalDeDeposito(tx: Tx, depositoId: string, porDefecto: string) {
  return tx.find("depositos", depositoId)?.sucursalId ?? porDefecto;
}

/** Agrupa líneas de una NP por el depósito del que salen (primero el de la venta). */
export function porDeposito<T extends { itemId: string }>(np: NotaPedido, lineas: T[]): { depositoId: string; lineas: T[] }[] {
  const m = new Map<string, T[]>();
  for (const l of lineas) {
    const it = np.items.find((i) => i.id === l.itemId);
    const dep = it ? depositoDeLinea(np, it) : np.depositoId;
    m.set(dep, [...(m.get(dep) ?? []), l]);
  }
  return [...m].map(([depositoId, ls]) => ({ depositoId, lineas: ls })).sort((a, b) => Number(b.depositoId === np.depositoId) - Number(a.depositoId === np.depositoId));
}

/** Remitos de una NP: uno por cada depósito del que sale la mercadería (ej. la arena sale de CD). */
export function crearRemitosNP(...[tx, npId, lineas, estado, fecha = tx.ahora, opciones = {}]: Parameters<typeof crearRemitoNP>): Remito[] {
  const np = tx.must("notasPedido", npId);
  const ls = (lineas ?? np.items.map((i) => ({ itemId: i.id, cantidad: pendienteSinRemito(tx, np, i.id) }))).filter((l) => l.cantidad > 0);
  // Remito ya emitido en otro sistema que no mueve stock: es uno solo.
  if (!ls.length || (opciones.sinStock && opciones.numero)) return [crearRemitoNP(tx, npId, ls, estado, fecha, opciones)];
  return porDeposito(np, ls).map((g, i) => crearRemitoNP(tx, npId, g.lineas, estado, fecha, i ? { ...opciones, numero: undefined } : opciones));
}

/** Crea un remito de venta o desacopio para una NP (estado INICIAL, PICKING o HECHO), con líneas de un mismo depósito. */
/**
 * `opciones.numero`: número de un remito ya emitido en otro sistema (se carga tal cual); `sinStock`:
 * la mercadería ya se había entregado antes de empezar con el sistema y no se descuenta del stock.
 */
export function crearRemitoNP(tx: Tx, npId: string, lineas: { itemId: string; cantidad: number }[] | null, estado: "INICIAL" | "PICKING" | "HECHO", fecha = tx.ahora, opciones: { numero?: string; sinStock?: boolean } = {}): Remito {
  const np = tx.must("notasPedido", npId);
  if (np.estado === "BORRADOR" || np.estado === "ANULADA") throw new ErrorNegocio("La nota de pedido no está confirmada.");
  const ls = (lineas ?? np.items.map((i) => ({ itemId: i.id, cantidad: pendienteSinRemito(tx, np, i.id) }))).filter((l) => l.cantidad > 0);
  if (!ls.length) throw new ErrorNegocio("No hay cantidades pendientes para remitir.");
  for (const l of ls) {
    const max = pendienteSinRemito(tx, np, l.itemId);
    if (l.cantidad > max + 1e-9) throw new ErrorNegocio(`${nombreProducto(tx, np.items.find((i) => i.id === l.itemId)?.productoId ?? "")}: se pueden remitir hasta ${max}.`);
  }
  const grupos = porDeposito(np, ls);
  if (grupos.length > 1 && !opciones.sinStock) throw new ErrorNegocio("Los artículos salen de depósitos distintos: va un remito por cada uno.");
  const depositoId = grupos.length > 1 ? np.depositoId : grupos[0].depositoId;
  const sucursalId = depositoId === np.depositoId ? np.sucursalId : sucursalDeDeposito(tx, depositoId, np.sucursalId);
  const items = ls.map((l) => {
    const it = np.items.find((i) => i.id === l.itemId)!;
    return { productoId: it.productoId, cantidad: l.cantidad, itemNPId: it.id, obraId: it.obraId };
  });
  const r: Remito = {
    id: newId("rem"),
    numero: opciones.numero ?? tx.numero("RM", np.circuito, puntoVentaRemitoDe(tx, sucursalId)),
    circuito: np.circuito,
    tipo: np.origen === "ACOPIO" ? "DESACOPIO" : "VENTA",
    notaPedidoId: np.id,
    acopioId: np.acopioId,
    clienteId: np.clienteId,
    obraId: items.find((i) => i.obraId)?.obraId,
    sucursalId,
    depositoId,
    fecha,
    direccionEntrega: np.direccionEntrega,
    contactoEntrega: np.contactoEntrega,
    items,
    // En la unidad en que se vendió (50 barras, no 0,37 tn) y con el importe exacto de lo vendido.
    cantidadTotal: Math.round(1000 * items.reduce((a, i) => {
      const l = np.items.find((x) => x.id === i.itemNPId);
      return a + (l ? (parteDeLinea(i.cantidad, l, tx.find("productos", i.productoId)).enVenta ?? i.cantidad) : i.cantidad);
    }, 0)) / 1000,
    pesoTotalKg: Math.round(items.reduce((a, i) => a + pesoKgDe(i.cantidad, tx.find("productos", i.productoId)), 0)),
    valorDeclarado: r2(items.reduce((a, i) => {
      const l = np.items.find((x) => x.id === i.itemNPId);
      return a + (l ? parteDeLinea(i.cantidad, l, tx.find("productos", i.productoId)).exacta * l.precioUnitario : 0);
    }, 0)),
    estado: "INICIAL",
    facturado: np.origen === "ACOPIO" || tx.get("comprobantes").some((c) => np.comprobanteIds.includes(c.id) && c.tipo === "FACTURA" && c.estado !== "ANULADO"),
    facturasRef: tx.get("comprobantes").filter((c) => np.comprobanteIds.includes(c.id) && c.tipo === "FACTURA").map((c) => c.numero),
    ...tx.meta(),
  };
  tx.insert("remitos", r);
  tx.patch("notasPedido", np.id, { remitoIds: [...np.remitoIds, r.id] });
  tx.auditar("Generó remito", "Remito", r.id, `${r.numero} · ${np.numero}`);
  if (estado === "PICKING" || estado === "HECHO") pasarAPicking(tx, r.id);
  if (estado === "HECHO") marcarHecho(tx, r.id, fecha, { sinStock: opciones.sinStock });
  return tx.must("remitos", r.id);
}

export function pasarAPicking(tx: Tx, remitoId: string) {
  const r = tx.must("remitos", remitoId);
  if (r.estado !== "INICIAL") throw new ErrorNegocio("Solo se puede iniciar el picking de un remito en estado Inicial.");
  tx.patch("remitos", r.id, { estado: "PICKING" });
  tx.auditar("Inició picking", "Remito", r.id, r.numero);
}

/**
 * Marca un remito como HECHO: genera los movimientos de stock (egreso de venta o
 * desacopio; ingreso si es devolución), actualiza `entregados` en la NP y su estado.
 */
export function marcarHecho(tx: Tx, remitoId: string, fecha = tx.ahora, opciones: { sinStock?: boolean } = {}) {
  const r = tx.must("remitos", remitoId);
  if (r.estado === "HECHO") return r;
  if (r.estado === "ANULADO") throw new ErrorNegocio("El remito está anulado.");
  if (opciones.sinStock) {
    // Mercadería entregada antes de usar el sistema (venta cargada de otro sistema): no mueve stock.
  } else if (r.tipo === "VENTA" || r.tipo === "DESACOPIO") {
    for (const it of r.items) {
      if (it.cantidad <= 0) continue;
      const fis = tx.fisico(it.productoId, r.depositoId);
      if (fis + 1e-9 < it.cantidad) {
        const dep = tx.find("depositos", r.depositoId)?.nombre ?? "el depósito";
        const u = tx.find("productos", it.productoId)?.unidad ?? "UN";
        throw new ErrorNegocio(`Sin stock físico suficiente de ${nombreProducto(tx, it.productoId)} en ${dep} (hay ${formatQty(fis, u)}). Transferí o ingresá mercadería primero.`, "SIN_STOCK");
      }
    }
    for (const it of r.items)
      if (it.cantidad > 0)
        tx.movimiento({ productoId: it.productoId, depositoId: r.depositoId, tipo: r.tipo === "DESACOPIO" ? "EGRESO_ACOPIO" : "EGRESO_VENTA", cantidad: it.cantidad, signo: -1, referenciaTipo: "REMITO", referenciaId: r.id, fecha });
  } else if (r.tipo === "DEVOLUCION") {
    for (const it of r.items)
      if (it.cantidad > 0) tx.movimiento({ productoId: it.productoId, depositoId: r.depositoId, tipo: "DEVOLUCION_CLIENTE", cantidad: it.cantidad, signo: 1, referenciaTipo: "REMITO", referenciaId: r.id, fecha });
  }
  tx.patch("remitos", r.id, { estado: "HECHO", fechaEntrega: fecha, stockAplicado: !opciones.sinStock });
  if (r.notaPedidoId && (r.tipo === "VENTA" || r.tipo === "DESACOPIO")) {
    const signo = 1;
    tx.patch("notasPedido", r.notaPedidoId, (np) => ({
      ...np,
      items: np.items.map((i) => {
        const q = r.items.filter((x) => x.itemNPId === i.id).reduce((a, x) => a + x.cantidad, 0);
        return q ? { ...i, entregados: i.entregados + signo * q } : i;
      }),
    }));
    actualizarEstadoNP(tx, r.notaPedidoId);
  }
  tx.auditar("Marcó remito como hecho", "Remito", r.id, `${r.numero}${opciones.sinStock ? " · sin mover stock (entregado antes)" : r.tipo === "DEVOLUCION" ? " · reingreso de stock" : " · egreso de stock"}`);
  return tx.must("remitos", r.id);
}

/** Factura de venta: F1 (letra A/B según condición de IVA) o F2 interna sin IVA. */
export function crearFacturaVenta(
  tx: Tx,
  o: {
    clienteId: string;
    sucursalId: string;
    circuito: Circuito;
    fecha?: string;
    total: number;
    neto?: number;
    npId?: string;
    acopioId?: string;
    items?: ItemVenta[];
    vencimientoDias?: number;
    observaciones?: string;
    datosFactura?: Pick<Comprobante, "ventaML" | "compradorNombre" | "compradorDoc">;
    razonSocialId?: string;
    /** Factura ya emitida en otro sistema (Colppy): con su número y sin pasar por ARCA. */
    numero?: string;
  },
): Comprobante {
  const c = tx.must("clientes", o.clienteId);
  // La factura va a nombre de la razón social de la venta (o del acopio) que factura.
  const razonSocialId = o.razonSocialId ?? (o.npId ? tx.find("notasPedido", o.npId)?.razonSocialId : undefined) ?? (o.acopioId ? tx.find("acopios", o.acopioId)?.razonSocialId : undefined);
  const fecha = o.fecha ?? tx.ahora;
  const subtotal = o.neto ?? (o.circuito === 1 ? r2(o.total / (1 + tx.config.ivaPct / 100)) : r2(o.total));
  const cmp: Comprobante = {
    id: newId("cmp"),
    tipo: "FACTURA",
    letra: o.circuito === 1 ? letraFacturaPara(c.condicionIVA) : undefined,
    circuito: o.circuito,
    numero: o.numero ?? tx.numero("F", o.circuito, puntoVentaDe(tx, o.sucursalId)),
    clienteId: c.id,
    notaPedidoId: o.npId,
    acopioId: o.acopioId,
    sucursalId: o.sucursalId,
    ...(razonSocialId ? { razonSocialId } : {}),
    fecha,
    vencimiento: addDays(parseISO(fecha), o.vencimientoDias ?? diasCondicionPago(c.condicionPago)).toISOString(),
    subtotal: r2(subtotal),
    iva: r2(o.total - subtotal),
    total: r2(o.total),
    saldoPendiente: r2(o.total),
    estado: "PENDIENTE",
    items: o.items,
    observaciones: o.observaciones,
    // F1 va a ARCA (factura electrónica); F2 es interna. La emitida en otro sistema ya tiene su CAE allá.
    arcaEstado: o.circuito === 1 && !o.numero ? "PENDIENTE" : "NO_APLICA",
    ...o.datosFactura,
    ...tx.meta(),
  };
  tx.insert("comprobantes", cmp);
  return cmp;
}

/** Aplica un importe a un comprobante (cobro, pago o nota de crédito). */
export function aplicarAComprobante(tx: Tx, comprobanteId: string, importe: number) {
  const c = tx.must("comprobantes", comprobanteId);
  if (c.estado === "ANULADO") throw new ErrorNegocio(`El comprobante ${c.numero} está anulado.`);
  if (importe > c.saldoPendiente + 0.01) throw new ErrorNegocio(`El importe imputado supera el saldo de ${c.numero}.`);
  const saldo = r2(c.saldoPendiente - importe);
  tx.patch("comprobantes", c.id, { saldoPendiente: saldo, estado: estadoPorSaldo(c.total, saldo) });
  if (c.acopioProveedorId) {
    const acp = tx.must("acopiosProveedor", c.acopioProveedorId);
    tx.patch("acopiosProveedor", acp.id, { pagado: r2(acp.pagado + importe) });
  }
}

/** Inverso de aplicarAComprobante: al anular un recibo u orden de pago, el saldo vuelve. */
export function desaplicarDeComprobante(tx: Tx, comprobanteId: string, importe: number) {
  const c = tx.find("comprobantes", comprobanteId);
  if (!c) return;
  if (c.estado !== "ANULADO") {
    const saldo = r2(Math.min(c.total, c.saldoPendiente + importe));
    tx.patch("comprobantes", c.id, { saldoPendiente: saldo, estado: estadoPorSaldo(c.total, saldo) });
  }
  if (c.acopioProveedorId) {
    const acp = tx.find("acopiosProveedor", c.acopioProveedorId);
    if (acp) tx.patch("acopiosProveedor", acp.id, { pagado: r2(Math.max(0, acp.pagado - importe)) });
  }
}

/** Líneas pendientes de entrega de un cliente (o de todos). */
export function pendientesDe(tx: Tx, clienteId?: string) {
  return lineasPendientes(tx.get("notasPedido"), tx.get("remitos")).filter((l) => !clienteId || l.clienteId === clienteId);
}

// ───────────────────────── Clientes desde ventas ─────────────────────────

export interface DatosClienteVenta {
  razonSocial: string;
  cuit?: string;
  condicionIVA?: CondicionIVA;
  telefono?: string;
  email?: string;
  direccion?: string;
  localidad?: string;
  tipo?: string;
}

/** Lista de precios sugerida para un tipo de cliente nuevo. */
export function listaPorTipo(tx: Tx, tipo: string): string {
  const ids = new Set(tx.get("listasPrecios").filter((l) => l.activa && !l.clienteId).map((l) => l.id));
  const pref = tipo === "CONSUMIDOR_FINAL" || tipo === "PARTICULAR" ? "lst_pub" : tipo === "MAYORISTA" || tipo === "CONSTRUCTORA" ? "lst_may" : "lst_gen";
  return ids.has(pref) ? pref : [...ids][0] ?? "lst_gen";
}

/**
 * Alta de cliente desde una venta (cotización rápida aceptada, Mercado Libre). Si ya existe un
 * cliente con ese CUIT se usa ese. El CUIT es opcional; si se carga tiene que ser válido.
 */
export function crearClienteDesdeVenta(tx: Tx, d: DatosClienteVenta): Cliente {
  const razon = d.razonSocial.trim();
  if (!razon) throw new ErrorNegocio("Cargá el nombre o la razón social del cliente.");
  const cuit = (d.cuit ?? "").trim();
  const yo = tx.find("usuarios", tx.usuarioId);
  const soloVe = !!yo && soloSusClientes(yo);
  if (cuit) {
    const err = validarCUIT(cuit);
    if (err) throw new ErrorNegocio(err);
    const existente = buscarPorCuit(tx.get("clientes"), cuit);
    if (existente) {
      if (yo && !veCliente(yo, existente)) throw new ErrorNegocio("Ese CUIT ya está cargado en un cliente de otro vendedor: pedile a Administración que te lo asigne.");
      // Ya era cliente: si no tenía teléfono, se completa con el que se cargó en la venta.
      const tel = d.telefono?.trim();
      if (tel && !existente.telefono) {
        tx.patch("clientes", existente.id, { telefono: tel });
        return tx.must("clientes", existente.id);
      }
      return existente;
    }
  }
  const tipo = d.tipo || (cuit ? "MAYORISTA" : "CONSUMIDOR_FINAL");
  const max = tx.get("clientes").reduce((m, c) => Math.max(m, Number(c.codigo.replace(/\D/g, "")) || 0), 0);
  const suc = tx.get("sucursales").find((s) => s.id === tx.find("usuarios", tx.usuarioId)?.sucursalId) ?? tx.get("sucursales")[0];
  const cli: Cliente = {
    id: newId("cli"),
    codigo: `C${String(max + 1).padStart(4, "0")}`,
    razonSocial: razon,
    tipo,
    cuit,
    condicionIVA: d.condicionIVA ?? (cuit ? "RI" : "CF"),
    circuitoHabitual: 1,
    email: d.email?.trim() ?? "",
    telefono: d.telefono?.trim() ?? "",
    direccion: d.direccion?.trim() ?? "",
    localidad: d.localidad?.trim() ?? "",
    listaPreciosId: listaPorTipo(tx, tipo),
    condicionPago: "CONTADO",
    limiteCredito: 0,
    sucursalPreferidaId: suc?.id ?? "suc_central",
    // Rol Ventas: el cliente que carga queda a su nombre.
    ...(soloVe ? { vendedorId: tx.usuarioId } : {}),
    activo: true,
    ...tx.meta(),
  };
  tx.insert("clientes", cli);
  tx.auditar("Creó cliente", "Cliente", cli.id, `${razon} · desde una venta`);
  return cli;
}

// ───────────────────────── Caja chica ─────────────────────────

/** Movimiento de caja de un medio en efectivo (cobro: entra; pago: sale). */
export function movimientoCajaDeMedio(tx: Tx, m: MedioCobro, o: { signo: 1 | -1; fecha: string; concepto: string; referenciaTipo: "RECIBO" | "ORDEN_PAGO"; referenciaId: string; sucursalId?: string }) {
  if (m.medio !== "EFECTIVO") return;
  const usd = m.moneda === "USD";
  const caja = m.cajaId ? tx.find("cajas", m.cajaId) : cajaPorDefecto(tx.get("cajas"), o.sucursalId, usd ? "USD" : "ARS");
  if (!caja) return;
  if (!caja.activa) throw new ErrorNegocio(`La caja ${caja.nombre} está desactivada.`);
  if (!aceptaMoneda(caja, usd ? "USD" : "ARS")) throw new ErrorNegocio(`${caja.nombre} es una caja en ${caja.moneda === "USD" ? "dólares" : "pesos"}: elegí otra caja para el efectivo en ${usd ? "dólares" : "pesos"}.`);
  m.cajaId = caja.id;
  // El vuelto (importe negativo) va al revés: en un cobro sale de la caja.
  const vuelto = esVuelto(m);
  const signo = vuelto ? (-o.signo as 1 | -1) : o.signo;
  const mov: MovimientoCaja = {
    id: newId("mcj"),
    cajaId: caja.id,
    fecha: o.fecha,
    tipo: signo === 1 ? "INGRESO" : "EGRESO",
    signo,
    moneda: usd ? "USD" : "ARS",
    importe: usd ? r2(Math.abs(m.importeME ?? 0)) : r2(Math.abs(m.importe)),
    ...(usd && m.tipoCambio ? { tipoCambio: m.tipoCambio } : {}),
    concepto: vuelto ? `Vuelto · ${o.concepto}` : o.concepto,
    referenciaTipo: o.referenciaTipo,
    referenciaId: o.referenciaId,
    usuarioId: tx.usuarioId,
    ...tx.meta(),
  };
  tx.insert("movimientosCaja", mov);
}

/** Anula los movimientos de caja generados por un recibo u orden de pago. */
export function anularMovimientosDe(tx: Tx, referenciaId: string, motivo: string) {
  for (const m of tx.get("movimientosCaja")) if (m.referenciaId === referenciaId && !m.anulado) tx.patch("movimientosCaja", m.id, { anulado: true, motivoAnulacion: motivo });
}

/** Normaliza los medios: dólares → pesos con el tipo de cambio cargado; valida cheques. */
export function normalizarMedios(medios: MedioCobro[], validarCheques = true, permitirCompensacion = false, permitirVuelto = false): MedioCobro[] {
  if (!permitirCompensacion && medios.some((m) => m.medio === "COMPENSACION")) throw new ErrorNegocio("La compensación entre cuentas se registra con «Compensar cuentas» (cuenta corriente del cliente o del proveedor).");
  const out = medios
    .map((m) => {
      // Importe negativo = vuelto (solo en cobros y en efectivo): sale de la caja.
      const vuelto = m.importe < 0;
      if (vuelto && !permitirVuelto) throw new ErrorNegocio("Los importes de los medios tienen que ser positivos.");
      if (vuelto && m.medio !== "EFECTIVO") throw new ErrorNegocio("El vuelto se da en efectivo (pesos o dólares).");
      if (m.medio === "EFECTIVO" && m.moneda === "USD") {
        if (!(m.importeME && m.importeME > 0)) throw new ErrorNegocio(vuelto ? "Cargá cuántos dólares se dieron de vuelto." : "Cargá cuántos dólares se recibieron.");
        if (!(m.tipoCambio && m.tipoCambio > 0)) throw new ErrorNegocio("Cargá el tipo de cambio del día para los dólares.");
        return { ...m, importe: (vuelto ? -1 : 1) * r2(m.importeME * m.tipoCambio) };
      }
      const { moneda: _m, importeME: _i, tipoCambio: _t, ...resto } = m;
      void _m;
      void _i;
      void _t;
      return { ...resto, importe: r2(resto.importe) };
    })
    .filter((m) => m.importe !== 0);
  if (!out.some((m) => m.importe > 0)) throw new ErrorNegocio("Agregá al menos un medio de pago con importe.");
  const { entregado, vuelto } = entregadoYVuelto(out);
  if (vuelto > 0 && vuelto >= entregado - 0.009) throw new ErrorNegocio("El vuelto no puede ser igual o mayor a lo que entregó el cliente.");
  if (validarCheques)
    for (const m of out)
      if ((m.medio === "CHEQUE" || m.medio === "ECHEQ") && !m.chequeId && (!m.banco || !m.numeroCheque || !m.fechaCobro))
      throw new ErrorNegocio("Para cheques completá banco, número y fecha de cobro.");
  return out;
}

/**
 * Multiempresa: valida la razón social elegida a mano para un documento (si se eligió) y el banco y
 * la razón social de cada medio. El banco no arrastra una sociedad; lo único que se completa solo es
 * la billetera de Mercado Pago en los cobros con Mercado Pago.
 * Los medios sin razón social propia toman la del documento.
 */
export function validarRazonSocial(tx: Tx, razonSocialId: string | undefined): string | undefined {
  if (!razonSocialId) return undefined;
  const rs = tx.find("razonesSociales", razonSocialId);
  if (!rs) throw new ErrorNegocio("La razón social elegida no existe.");
  if (!rs.activa) throw new ErrorNegocio(`${rs.nombre} está dada de baja: elegí otra razón social.`);
  return rs.id;
}

export function mediosMultiempresa(tx: Tx, medios: MedioCobro[], razonSocialId: string | undefined): MedioCobro[] {
  return medios.map((m) => {
    const out: MedioCobro = { ...m, razonSocialId: validarRazonSocial(tx, m.razonSocialId) ?? razonSocialId };
    if (!out.razonSocialId) delete out.razonSocialId;
    // Mercado Pago sin cuenta elegida: entra a la billetera de Mercado Pago (hay una sola).
    if (!m.bancoId && m.medio === "MERCADOPAGO") {
      const mp = cuentaMercadoPago(tx.get("bancos"));
      if (mp) return { ...out, bancoId: mp.id };
    }
    if (m.bancoId) {
      const b = tx.find("bancos", m.bancoId);
      if (!b) throw new ErrorNegocio("El banco elegido no existe.");
      if (!b.activo) throw new ErrorNegocio(`${b.nombre} está dado de baja: elegí otro banco.`);
      if (m.medio === "EFECTIVO") delete out.bancoId;
    } else delete out.bancoId;
    return out;
  });
}

/** Cliente genérico de las ventas por Mercado Libre (el comprador real va en la factura). */
export const CLIENTE_MELI = "__MELI__";
export function clienteMercadoLibre(tx: Tx): Cliente {
  const ex = tx.get("clientes").find((c) => c.codigo === "MELI");
  if (ex) return ex;
  const suc = tx.get("sucursales")[0];
  const cli: Cliente = {
    id: newId("cli"),
    codigo: "MELI",
    razonSocial: "Mercado Libre (ventas online)",
    tipo: "MELI",
    cuit: "",
    condicionIVA: "CF",
    circuitoHabitual: 1,
    email: "",
    telefono: "",
    direccion: "",
    localidad: "",
    listaPreciosId: listaPorTipo(tx, "CONSUMIDOR_FINAL"),
    condicionPago: "CONTADO",
    limiteCredito: 0,
    sucursalPreferidaId: suc?.id ?? "suc_central",
    activo: true,
    ...tx.meta(),
  };
  tx.insert("clientes", cli);
  tx.auditar("Creó cliente", "Cliente", cli.id, cli.razonSocial);
  return cli;
}
