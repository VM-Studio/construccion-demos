import { importeOC, totalesOC, totalesOCUSD } from "@/domain/compras";
import { redondear, round2, round3, sumar2 } from "@/lib/redondeo";
import { esAlternativa, lineaDesdeVenta } from "@/domain/unidades";
import { pedidoDelAcopio, retiradoAcopioProveedor } from "@/domain/acopiosProveedor";
import { addDays, parseISO } from "date-fns";
import type { AcopioProveedor, Circuito, Comprobante, DiferenciaRecepcion, EstadoOC, FormaPagoAcopio, ItemOC, Moneda, OrdenCompra, OrigenVenta, Percepcion, RecepcionMercaderia, Unidad } from "@/domain/types";
import { saldoDisponible as saldoACP } from "@/domain/acopiosProveedor";
import { formatMoney } from "@/lib/format";
import { recalcularCostoPromedio, variacionCosto } from "@/domain/costos";
import { costoEnPesos, markupEfectivo, obtenerPrecio } from "@/domain/precios";
import { diasPagoProveedor, recalcularFacturaCompra, totalesFacturaCompra, vencimientoPorPlazo } from "@/domain/facturaCompra";
import { newId } from "@/lib/utils";
import { ErrorNegocio, ejecutar, exigir, r2 } from "../helpers";
import type { GetFn, SetFn } from "../types";
import type { Tx } from "../tx";
import { tipoCambioVigente } from "./catalogo";
import { aplicarAComprobante, validarRazonSocial } from "../ops";
import { imputarSaldosAFavorProveedor } from "./finanzas";

export interface OCInput {
  proveedorId: string;
  circuito: Circuito;
  origen: OrigenVenta;
  acopioProveedorId?: string;
  depositoDestinoId: string;
  sucursalId: string;
  fechaEmision: string;
  fechaEntregaEstimada: string;
  items: ItemOC[];
  observaciones?: string;
  /**
   * USD: los ítems se cargan en dólares (`costoUSD`); el servidor guarda `costoUnitario` en pesos
   * (al vigente mientras es borrador y al tipo de cambio de la OC desde que se confirma).
   */
  moneda?: Moneda;
  /** Razón social (multiempresa) elegida a mano. */
  razonSocialId?: string;
}

export interface RecepcionInput {
  ordenCompraId: string;
  remitoProveedor: string;
  /** Número de la factura del proveedor (compras nuevas). */
  facturaProveedor?: string;
  /** Datos de la factura del proveedor (compras nuevas). Sin ellos: IVA por circuito y vencimiento por su plazo de pago. */
  factura?: DatosFacturaProveedor;
  fecha: string;
  depositoId: string;
  observaciones?: string;
  /** `costoUSD`: OC en USD (el servidor lo pasa a pesos con el tipo de cambio del día). */
  items: { itemOCId: string; cantidad: number; costoUnitario: number; costoUSD?: number; diferencia: DiferenciaRecepcion; observacion?: string }[];
}

export interface DatosFacturaProveedor {
  /** Fecha de emisión de la factura (si no, la de la recepción). */
  fecha?: string;
  /** Vencimiento de pago; si no viene, fecha + `plazoPagoDias` (o el plazo del proveedor). */
  vencimiento?: string;
  plazoPagoDias?: number;
  /** Flete, seguro y otros conceptos gravados. */
  otrosConceptos?: number;
  /** IVA de la factura (el que figura impreso). */
  iva?: number;
  percepciones?: Percepcion[];
  observaciones?: string;
}

/**
 * Carga directa de una factura de proveedor: con artículos (ingresan al stock, contra una OC
 * pendiente o con una OC que se arma sola) o sin artículos (servicios, fletes, gastos).
 */
export interface FacturaProveedorInput {
  proveedorId: string;
  circuito: Circuito;
  sucursalId: string;
  depositoId: string;
  /** Número tal como figura (ej. "FC A 0007-00649572"). */
  numero: string;
  fecha: string;
  vencimiento?: string;
  plazoPagoDias?: number;
  /** Contra una OC confirmada pendiente de recibir (sus ítems llevan `itemOCId`). */
  ordenCompraId?: string;
  remitoProveedor?: string;
  items: { itemOCId?: string; productoId: string; cantidad: number; unidadVenta?: Unidad; cantidadVenta?: number; costoUnitario: number; descuentoPct?: number }[];
  otrosConceptos?: number;
  iva: number;
  percepciones?: Percepcion[];
  observaciones?: string;
  razonSocialId?: string;
}

export interface AvisoSubaCosto {
  productoId: string;
  costoAnterior: number;
  costoNuevo: number;
  subaPct: number;
  markupMayorista: number;
}

export interface AcopioProveedorInput {
  proveedorId: string;
  sucursalId: string;
  depositoDestinoId: string;
  circuito: Circuito;
  fechaCreacion: string;
  fechaVencimiento: string;
  modalidad: "MONTO" | "CANTIDAD";
  importe?: number;
  items?: { productoId: string; cantidadPactada: number }[];
  formaPago: FormaPagoAcopio;
  /** productoId → costo a congelar (snapshot editable). */
  costos: Record<string, number>;
  observaciones?: string;
  /** USD: importe y costos llegan en dólares y se guardan en pesos al tipo de cambio de alta. */
  moneda?: Moneda;
  /** Razón social (multiempresa) elegida a mano. */
  razonSocialId?: string;
}

/** Ítems en USD → costo en pesos al tipo de cambio dado. */
function itemsAPesos(items: ItemOC[], tc: number): ItemOC[] {
  return items.map((i) => ({ ...i, costoUnitario: redondear((i.costoUSD ?? 0) * tc, 6) }));
}

function exigirCostosUSD(tx: Tx, items: ItemOC[]) {
  const sin = items.find((i) => !((i.costoUSD ?? 0) > 0));
  if (sin) throw new ErrorNegocio(`Falta el costo en USD de ${tx.find("productos", sin.productoId)?.nombre ?? "un producto"}.`);
}

const TRANSICIONES: Record<EstadoOC, EstadoOC[]> = {
  BORRADOR: ["ENVIADA", "CONFIRMADA", "CANCELADA"],
  ENVIADA: ["CONFIRMADA", "BORRADOR", "CANCELADA"],
  CONFIRMADA: ["BORRADOR", "CANCELADA"],
  RECIBIDA_PARCIAL: ["RECIBIDA"],
  RECIBIDA: [],
  CANCELADA: [],
};

const ETIQUETA: Partial<Record<EstadoOC, string>> = {
  ENVIADA: "Envió orden de compra al proveedor",
  CONFIRMADA: "Confirmó orden de compra",
  BORRADOR: "Volvió orden de compra a borrador",
  CANCELADA: "Canceló orden de compra",
};

/**
 * Número con el que se guarda la factura del proveedor. La misma factura del mismo proveedor no se
 * carga dos veces; si otro proveedor usa el mismo número, se le agrega quién es (el número es único).
 */
export function numeroFacturaProveedor(tx: Tx, proveedorId: string, numero: string, etiqueta: string): string {
  const limpio = numero.trim().replace(/\s+/g, " ");
  if (!limpio) throw new ErrorNegocio("Ingresá el número de la factura del proveedor.");
  const existente = tx.get("comprobantes").find((c) => c.numero.toLowerCase() === limpio.toLowerCase());
  if (!existente) return limpio;
  if (existente.proveedorId === proveedorId && existente.estado !== "ANULADO") throw new ErrorNegocio(`La factura ${limpio} de este proveedor ya está cargada.`);
  const conProveedor = `${limpio} · ${etiqueta.trim()}`;
  if (tx.get("comprobantes").some((c) => c.numero.toLowerCase() === conProveedor.toLowerCase())) throw new ErrorNegocio(`La factura ${limpio} ya está cargada.`);
  return conProveedor;
}

/** Costos de las líneas: 6 decimales, para que cantidad × costo dé el importe de la factura. */
const r6 = (n: number) => redondear(n, 6);
const r4 = (n: number) => redondear(n, 4);
const productoDe = (tx: Tx) => (id: string) => tx.find("productos", id);

/** Línea de la orden como se guarda: lo cargado en su unidad (50 barras) y la cantidad del artículo que le corresponde. */
function itemOC(tx: Tx, i: ItemOC): ItemOC {
  const p = tx.find("productos", i.productoId);
  const { unidadVenta, cantidadVenta, ...resto } = i;
  if (!esAlternativa(p, unidadVenta) || !(cantidadVenta! > 0)) return { ...resto, cantidadPedida: round3(i.cantidadPedida) };
  const l = lineaDesdeVenta(cantidadVenta!, p, unidadVenta);
  return { ...resto, cantidadPedida: l.cantidad, unidadVenta, cantidadVenta: l.cantidadVenta };
}

/** Compras: órdenes de compra e ingreso de mercadería. */
export function crearSliceCompras(set: SetFn, get: GetFn) {
  const guardarOCTx = (tx: Tx, data: OCInput, id?: string, modificando = false): string => {
    exigir(tx, "compras.editar");
    if (!data.proveedorId) throw new ErrorNegocio("Elegí un proveedor.");
    let items = data.items.filter((i) => i.productoId && i.cantidadPedida > 0).map((i) => itemOC(tx, i));
    if (!items.length) throw new ErrorNegocio("Agregá al menos un producto con cantidad.");
    // Los retiros de acopio van a costo congelado (en pesos).
    const moneda: Moneda = data.origen === "ACOPIO" ? "ARS" : (data.moneda ?? "ARS");
    data = { ...data, moneda };
    if (moneda === "USD") {
      exigirCostosUSD(tx, items);
      items = itemsAPesos(items, tipoCambioVigente(tx).valor);
    } else items = items.map((i) => ({ ...i, costoUSD: undefined }));
    if (data.origen === "ACOPIO") {
      if (!data.acopioProveedorId) throw new ErrorNegocio("Elegí el acopio con el proveedor.");
      const acp = tx.must("acopiosProveedor", data.acopioProveedorId);
      if (acp.proveedorId !== data.proveedorId) throw new ErrorNegocio("El acopio es de otro proveedor.");
      items = items.map((i) => {
        const c = acp.preciosCongelados.find((x) => x.productoId === i.productoId);
        if (!c) throw new ErrorNegocio(`${tx.find("productos", i.productoId)?.nombre ?? "El producto"} no está en el acopio con el proveedor.`);
        return { ...i, costoUnitario: c.costo, descuentoPct: 0 };
      });
      const otras = tx.get("ordenesCompra").filter((o) => o.id !== id);
      const saldo = saldoACP(acp, otras);
      const monto = totalesOC(items, 0, productoDe(tx)).subtotal;
      if (acp.modalidad === "MONTO" && monto > saldo + 0.01) throw new ErrorNegocio(`El retiro (${formatMoney(monto)}) supera el saldo del acopio (${formatMoney(saldo)}).`);
      if (acp.modalidad === "CANTIDAD")
        for (const it of items) {
          const pactado = acp.items?.find((x) => x.productoId === it.productoId)?.cantidadPactada ?? 0;
          const pedido = pedidoDelAcopio(acp, otras, it.productoId);
          if (it.cantidadPedida > pactado - pedido + 1e-9) throw new ErrorNegocio(`Del acopio quedan ${pactado - pedido} por retirar de ${tx.find("productos", it.productoId)?.nombre}.`);
        }
    }
    const tot = totalesOC(items, data.circuito === 1 ? tx.config.ivaPct : 0, productoDe(tx));
    // Retiro de acopio: la razón social del acopio; si no, la elegida a mano.
    data = { ...data, razonSocialId: (data.origen === "ACOPIO" && data.acopioProveedorId ? tx.find("acopiosProveedor", data.acopioProveedorId)?.razonSocialId : undefined) ?? validarRazonSocial(tx, data.razonSocialId) };
    if (id) {
      const oc = tx.must("ordenesCompra", id);
      if (oc.estado !== "BORRADOR" && !modificando) throw new ErrorNegocio("Sólo se pueden editar órdenes en borrador.");
      tx.patch("ordenesCompra", id, { ...data, items, ...tot });
      tx.auditar("Editó orden de compra", "OrdenCompra", id, oc.numero);
      return id;
    }
    const oc: OrdenCompra = {
      id: newId("oc"),
      numero: tx.numero("OC", data.circuito, "0001"),
      ...data,
      items,
      ...tot,
      estado: "BORRADOR",
      usuarioId: tx.usuarioId,
      ...tx.meta(),
    };
    tx.insert("ordenesCompra", oc);
    tx.auditar("Creó orden de compra", "OrdenCompra", oc.id, `${oc.numero} · ${tx.find("proveedores", oc.proveedorId)?.razonSocial ?? ""}`);
    return oc.id;
  };

  const cambiarEstadoOCTx = (tx: Tx, id: string, estado: EstadoOC) => {
    exigir(tx, estado === "CANCELADA" || estado === "BORRADOR" ? "compras.editar" : "compras.confirmar");
    const oc = tx.must("ordenesCompra", id);
    if (!TRANSICIONES[oc.estado].includes(estado)) throw new ErrorNegocio(`No se puede pasar de ${oc.estado} a ${estado}.`);
    if (estado === "BORRADOR" && oc.items.some((i) => i.cantidadRecibida > 0)) throw new ErrorNegocio("La orden ya tiene mercadería recibida: no puede volver a borrador.");
    // OC en USD: al confirmar queda el tipo de cambio de la OC y los pesos se recalculan con él.
    if (estado === "CONFIRMADA" && oc.moneda === "USD") {
      const tc = tipoCambioVigente(tx);
      const items = itemsAPesos(oc.items, tc.valor);
      tx.patch("ordenesCompra", id, { estado, items, ...totalesOC(items, oc.circuito === 1 ? tx.config.ivaPct : 0, productoDe(tx)), tipoCambioAplicado: tc.valor, tipoCambioFecha: tc.fecha });
      tx.auditar(ETIQUETA[estado]!, "OrdenCompra", id, `${oc.numero} · USD ${totalesOCUSD(oc.items, oc.circuito === 1 ? tx.config.ivaPct : 0, productoDe(tx)).total} · dólar ${tc.valor}`);
      return;
    }
    tx.patch("ordenesCompra", id, { estado });
    tx.auditar(ETIQUETA[estado] ?? "Cambió estado de OC", "OrdenCompra", id, oc.numero);
  };

  const recibirTx = (tx: Tx, data: RecepcionInput) => {
    exigir(tx, "compras.recibir");
    const oc = tx.must("ordenesCompra", data.ordenCompraId);
    if (oc.estado !== "CONFIRMADA" && oc.estado !== "RECIBIDA_PARCIAL")
      throw new ErrorNegocio("Sólo se puede recibir mercadería de órdenes confirmadas.");
    if (!data.remitoProveedor.trim()) throw new ErrorNegocio("Ingresá el número de remito del proveedor.");
    const lineas = data.items.filter((i) => i.cantidad > 0);
    if (!lineas.length) throw new ErrorNegocio("Indicá al menos una cantidad recibida.");

    // OC en USD: el costo que entra al stock es el del día de la recepción, en pesos.
    const tcRecepcion = oc.moneda === "USD" ? tipoCambioVigente(tx) : undefined;
    let diferenciaTipoCambio = 0;
    const avisos: AvisoSubaCosto[] = [];
    const umbral = (tx.config.umbralSubaCostoPct ?? 3) / 100;
    const recepcion: RecepcionMercaderia = {
      id: newId("rcp"),
      numero: tx.numero("RCP", null, "0001"),
      ordenCompraId: oc.id,
      depositoId: data.depositoId,
      remitoProveedor: data.remitoProveedor.trim(),
      fecha: data.fecha,
      items: [],
      usuarioId: tx.usuarioId,
      observaciones: data.observaciones,
      tipoCambioAplicado: tcRecepcion?.valor,
      tipoCambioFecha: tcRecepcion?.fecha,
      ...tx.meta(),
    };
    let neto = 0;
    let facturaId: string | undefined;
    const recibidoPorItem = new Map<string, number>();
    for (const l of lineas) {
      const item = oc.items.find((i) => i.id === l.itemOCId);
      if (!item) throw new ErrorNegocio("Ítem de OC inexistente.");
      let costoUSD: number | undefined;
      if (tcRecepcion) {
        costoUSD = l.costoUSD ?? item.costoUSD ?? 0;
        l.costoUnitario = redondear(costoUSD * tcRecepcion.valor, 6);
        diferenciaTipoCambio += l.cantidad * costoUSD * (tcRecepcion.valor - (oc.tipoCambioAplicado ?? tcRecepcion.valor));
      }
      const prod = tx.must("productos", item.productoId);
      const stockAntes = tx.fisicoTotal(prod.id);
      const promedio = recalcularCostoPromedio(stockAntes, prod.costoPromedio, l.cantidad, l.costoUnitario);
      const suba = variacionCosto(prod.costoUltimo, l.costoUnitario);
      if (suba > umbral) {
        const precioMay = obtenerPrecio(prod.id, "lst_may", tx.get("precios"));
        avisos.push({ productoId: prod.id, costoAnterior: prod.costoUltimo, costoNuevo: l.costoUnitario, subaPct: suba, markupMayorista: markupEfectivo(precioMay, l.costoUnitario) });
      }
      tx.patch("productos", prod.id, { costoUltimo: l.costoUnitario, costoPromedio: promedio, fechaUltimoCosto: data.fecha });
      tx.movimiento({
        productoId: prod.id,
        depositoId: data.depositoId,
        tipo: "INGRESO_COMPRA",
        cantidad: l.cantidad,
        signo: 1,
        costoUnitario: l.costoUnitario,
        referenciaTipo: "OC",
        referenciaId: oc.id,
        observacion: `Remito ${recepcion.remitoProveedor}`,
        fecha: data.fecha,
      });
      recepcion.items.push({ itemOCId: item.id, productoId: prod.id, cantidadRecibida: l.cantidad, costoUnitario: l.costoUnitario, costoUSD, diferencia: l.diferencia, observacion: l.observacion });
      recibidoPorItem.set(item.id, (recibidoPorItem.get(item.id) ?? 0) + l.cantidad);
      neto = round2(neto + importeOC({ ...item, costoUnitario: l.costoUnitario, descuentoPct: 0 }, l.cantidad, productoDe(tx)));
    }
    const itemsOC = oc.items.map((i) => ({ ...i, cantidadRecibida: round3(i.cantidadRecibida + (recibidoPorItem.get(i.id) ?? 0)) }));
    const completa = itemsOC.every((i) => i.cantidadRecibida >= i.cantidadPedida);
    tx.patch("ordenesCompra", oc.id, { items: itemsOC, estado: completa ? "RECIBIDA" : "RECIBIDA_PARCIAL" });

    const prov = tx.must("proveedores", oc.proveedorId);
    // Retiro de acopio: no genera deuda nueva (el acopio ya está facturado / pagado).
    if (oc.origen !== "ACOPIO") {
      const fd = data.factura ?? {};
      const t = totalesFacturaCompra({ netoArticulos: neto, otrosConceptos: fd.otrosConceptos, ivaPct: oc.circuito === 1 ? tx.config.ivaPct : 0, iva: fd.iva, percepciones: fd.percepciones });
      const fechaFac = fd.fecha ?? data.fecha;
      const numero = numeroFacturaProveedor(tx, prov.id, data.facturaProveedor?.trim() || `FC ${oc.circuito === 1 ? "A" : "X"} ${recepcion.remitoProveedor.replace(/^\D+/, "").trim()}`, prov.codigo || prov.razonSocial);
      const factura: Comprobante = {
        id: newId("cmp"),
        tipo: "FACTURA",
        letra: oc.circuito === 1 ? "A" : undefined,
        circuito: oc.circuito,
        numero,
        proveedorId: prov.id,
        ...(oc.razonSocialId ? { razonSocialId: oc.razonSocialId } : {}),
        recepcionId: recepcion.id,
        fecha: fechaFac,
        vencimiento: fd.vencimiento ?? vencimientoPorPlazo(fechaFac, fd.plazoPagoDias ?? diasPagoProveedor(prov)),
        subtotal: t.subtotal,
        iva: t.iva,
        ...(t.otrosConceptos ? { otrosConceptos: t.otrosConceptos } : {}),
        ...(t.percepciones.length ? { percepciones: t.percepciones } : {}),
        total: t.total,
        saldoPendiente: t.total,
        estado: "PENDIENTE",
        ...(fd.observaciones ? { observaciones: fd.observaciones } : {}),
        ...tx.meta(),
      };
      tx.insert("comprobantes", factura);
      recepcion.comprobanteId = factura.id;
      facturaId = factura.id;
    }
    tx.insert("recepciones", recepcion);
    diferenciaTipoCambio = r2(diferenciaTipoCambio);
    tx.auditar(
      "Registró recepción de mercadería",
      "RecepcionMercaderia",
      recepcion.id,
      `${oc.numero} · remito ${recepcion.remitoProveedor} · ${completa ? "completa" : "parcial"}${tcRecepcion ? ` · dólar ${tcRecepcion.valor} (OC ${oc.tipoCambioAplicado ?? "—"}) · diferencia ${formatMoney(diferenciaTipoCambio)}` : ""}`,
    );
    if (facturaId) imputarSaldosAFavorProveedor(tx, oc.proveedorId, oc.circuito);
    return { recepcionId: recepcion.id, numero: recepcion.numero, facturaId, completa, avisos, tipoCambio: tcRecepcion?.valor, diferenciaTipoCambio: tcRecepcion ? diferenciaTipoCambio : undefined };
  };

  return {
    guardarOC: (data: OCInput, id?: string) => ejecutar(get, set, (tx) => guardarOCTx(tx, data, id)),

    /** Guarda y confirma la OC en un paso (sin tener que "enviarla" antes): la mercadería queda en tránsito. */
    confirmarOC: (data: OCInput, id?: string) =>
      ejecutar(get, set, (tx) => {
        const ocId = guardarOCTx(tx, data, id);
        cambiarEstadoOCTx(tx, ocId, "CONFIRMADA");
        return ocId;
      }),

    /**
     * Modifica una orden ya confirmada, enviada o (parcialmente) recibida: cantidades, costos,
     * artículos que faltaban o sobraban, fechas y observaciones. Lo ya recibido no se puede quitar
     * ni pedir por debajo; si se corrige el costo de algo recibido, se recalculan la factura del
     * proveedor de esa recepción (sin bajar de lo ya pagado) y el costo del artículo.
     */
    modificarOC: (id: string, data: OCInput) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "compras.editar");
        const oc = tx.must("ordenesCompra", id);
        if (oc.estado === "BORRADOR") return guardarOCTx(tx, data, id);
        if (oc.estado === "CANCELADA") throw new ErrorNegocio("Una orden cancelada no se puede modificar.");
        const nombre = (pid: string) => tx.find("productos", pid)?.nombre ?? "el artículo";
        const recibidas = oc.items.filter((i) => i.cantidadRecibida > 0);
        if (recibidas.length) {
          if (data.proveedorId !== oc.proveedorId) throw new ErrorNegocio("La orden ya tiene mercadería recibida: no se puede cambiar el proveedor.");
          if (data.circuito !== oc.circuito) throw new ErrorNegocio("La orden ya tiene mercadería recibida: no se puede cambiar el circuito.");
          if (data.origen !== oc.origen || (data.acopioProveedorId ?? "") !== (oc.acopioProveedorId ?? "")) throw new ErrorNegocio("La orden ya tiene mercadería recibida: no se puede cambiar el acopio.");
          if ((data.moneda ?? "ARS") !== (oc.moneda ?? "ARS")) throw new ErrorNegocio("La orden ya tiene mercadería recibida: no se puede cambiar la moneda.");
          if (data.depositoDestinoId !== oc.depositoDestinoId) throw new ErrorNegocio("La orden ya tiene mercadería recibida: no se puede cambiar el depósito de destino.");
        }
        // Lo recibido lo dice el servidor, nunca el navegador.
        const items = data.items.map((i) => ({ ...i, cantidadRecibida: oc.items.find((x) => x.id === i.id)?.cantidadRecibida ?? 0 }));
        for (const v of recibidas) {
          const n = items.find((x) => x.id === v.id && x.cantidadPedida > 0);
          if (!n) throw new ErrorNegocio(`De ${nombre(v.productoId)} ya se recibieron ${v.cantidadRecibida}: no se puede quitar de la orden.`);
          if (n.productoId !== v.productoId) throw new ErrorNegocio(`${nombre(v.productoId)} ya se recibió: no se puede cambiar por otro artículo.`);
          if (n.cantidadPedida < v.cantidadRecibida - 1e-9) throw new ErrorNegocio(`De ${nombre(v.productoId)} ya se recibieron ${v.cantidadRecibida}: no se puede pedir menos.`);
          if (oc.moneda === "USD" && (Math.abs((n.costoUSD ?? 0) - (v.costoUSD ?? 0)) > 1e-6 || n.descuentoPct !== v.descuentoPct))
            throw new ErrorNegocio(`${nombre(v.productoId)} ya se recibió en dólares: su costo no se puede cambiar desde la orden.`);
        }
        guardarOCTx(tx, { ...data, items }, id, true);
        // OC en USD ya confirmada: los pesos siguen al tipo de cambio de la OC, no al de hoy.
        let nueva = tx.must("ordenesCompra", id);
        if (nueva.moneda === "USD" && oc.tipoCambioAplicado) {
          const its = itemsAPesos(nueva.items, oc.tipoCambioAplicado);
          tx.patch("ordenesCompra", id, { items: its, ...totalesOC(its, nueva.circuito === 1 ? tx.config.ivaPct : 0, productoDe(tx)) });
          nueva = tx.must("ordenesCompra", id);
        }
        const algo = nueva.items.some((i) => i.cantidadRecibida > 0);
        const completa = nueva.items.every((i) => i.cantidadRecibida >= i.cantidadPedida - 1e-9);
        const estado: EstadoOC = !algo ? oc.estado : completa ? "RECIBIDA" : "RECIBIDA_PARCIAL";
        tx.patch("ordenesCompra", id, { estado, fechaEmision: oc.fechaEmision });

        // Costo corregido de lo ya recibido (OC en pesos): recepciones, factura del proveedor y costo del artículo.
        const efectivo = (i: ItemOC) => r6(i.costoUnitario * (1 - (i.descuentoPct ?? 0) / 100));
        const cambios: string[] = [];
        for (const v of recibidas) {
          if (oc.moneda === "USD") continue;
          const n = nueva.items.find((x) => x.id === v.id)!;
          const antes = efectivo(v);
          const ahora = efectivo(n);
          if (Math.abs(antes - ahora) < 0.00001) continue;
          cambios.push(`${nombre(v.productoId)}: ${formatMoney(antes)} → ${formatMoney(ahora)}`);
          let cantidadRepreciada = 0;
          for (const rcp of tx.get("recepciones").filter((r) => r.ordenCompraId === oc.id && r.items.some((x) => x.itemOCId === v.id))) {
            const itemsR = rcp.items.map((x) => {
              if (x.itemOCId !== v.id) return x;
              cantidadRepreciada += x.cantidadRecibida;
              return { ...x, costoUnitario: ahora };
            });
            tx.patch("recepciones", rcp.id, { items: itemsR });
            const fac = rcp.comprobanteId ? tx.find("comprobantes", rcp.comprobanteId) : undefined;
            if (!fac || fac.estado === "ANULADO") continue;
            const neto = sumar2(itemsR.map((x) => {
              const it = nueva.items.find((k) => k.id === x.itemOCId);
              return it ? importeOC({ ...it, costoUnitario: x.costoUnitario, descuentoPct: 0 }, x.cantidadRecibida, productoDe(tx)) : round2(x.cantidadRecibida * x.costoUnitario);
            }));
            // El IVA sigue la alícuota de la factura; flete y percepciones se mantienen sobre la nueva base.
            const t = recalcularFacturaCompra(fac, neto, oc.circuito === 1 ? tx.config.ivaPct : 0);
            const total = t.total;
            const pagado = r2(fac.total - fac.saldoPendiente);
            if (total < pagado - 0.01) throw new ErrorNegocio(`La factura ${fac.numero} ya tiene pagado ${formatMoney(pagado)}: el nuevo costo la dejaría en ${formatMoney(total)}.`);
            const saldo = r2(total - pagado);
            tx.patch("comprobantes", fac.id, { subtotal: t.subtotal, iva: t.iva, ...(t.percepciones.length ? { percepciones: t.percepciones } : {}), total, saldoPendiente: saldo, estado: saldo <= 0.005 ? "PAGADO" : pagado > 0.005 ? "PARCIAL" : "PENDIENTE" });
          }
          const prod = tx.find("productos", v.productoId);
          if (prod && cantidadRepreciada > 0) {
            const stock = tx.fisicoTotal(prod.id);
            const promedio = stock > cantidadRepreciada ? r4(prod.costoPromedio + ((ahora - antes) * cantidadRepreciada) / stock) : ahora;
            tx.patch("productos", prod.id, { costoPromedio: promedio, ...(Math.abs(prod.costoUltimo - antes) < 0.01 ? { costoUltimo: ahora } : {}) });
          }
        }
        tx.auditar("Modificó orden de compra", "OrdenCompra", id, [`${oc.numero} · ${formatMoney(oc.total)} → ${formatMoney(nueva.total)}`, ...cambios].join(" · "));
        return id;
      }),

    cambiarEstadoOC: (id: string, estado: EstadoOC) => ejecutar(get, set, (tx) => cambiarEstadoOCTx(tx, id, estado)),

    /** Da por cerrada una OC parcialmente recibida (el saldo deja de estar en tránsito). */
    cancelarSaldoOC: (id: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "compras.editar");
        const oc = tx.must("ordenesCompra", id);
        if (oc.estado !== "CONFIRMADA" && oc.estado !== "RECIBIDA_PARCIAL") throw new ErrorNegocio("La orden no tiene saldo pendiente.");
        const algoRecibido = oc.items.some((i) => i.cantidadRecibida > 0);
        tx.patch("ordenesCompra", id, {
          estado: algoRecibido ? "RECIBIDA" : "CANCELADA",
          observaciones: [oc.observaciones, `Saldo pendiente cancelado el ${tx.ahora.slice(0, 10)}.`].filter(Boolean).join(" "),
        });
        tx.auditar("Canceló saldo pendiente de OC", "OrdenCompra", id, oc.numero);
      }),

    eliminarOC: (id: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "compras.editar");
        const oc = tx.must("ordenesCompra", id);
        if (oc.estado !== "BORRADOR") throw new ErrorNegocio("Sólo se pueden eliminar órdenes en borrador.");
        tx.remove("ordenesCompra", id);
        tx.auditar("Eliminó orden de compra", "OrdenCompra", id, oc.numero);
      }),

    /**
     * Ingreso de mercadería: genera INGRESO_COMPRA por ítem, actualiza lo recibido,
     * el costo último y el costo promedio ponderado, y la factura del proveedor.
     * Devuelve los avisos de suba de costo por encima del umbral configurado.
     */
    recibirMercaderia: (data: RecepcionInput) => ejecutar(get, set, (tx) => recibirTx(tx, data)),

    /**
     * Carga la factura de un proveedor en un paso. Con artículos: ingresan al depósito contra la OC
     * elegida o contra una OC que se arma y confirma sola (stock, costos y deuda, como una recepción).
     * Sin artículos (servicios, fletes, gastos): solo la deuda. En los dos casos con su IVA,
     * percepciones y vencimiento por el plazo pactado.
     */
    cargarFacturaProveedor: (data: FacturaProveedorInput) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "compras.recibir");
        const prov = tx.must("proveedores", data.proveedorId);
        const items = data.items.filter((i) => i.productoId && i.cantidad > 0);
        const factura: DatosFacturaProveedor = {
          fecha: data.fecha,
          vencimiento: data.vencimiento,
          plazoPagoDias: data.plazoPagoDias,
          otrosConceptos: data.otrosConceptos,
          iva: data.iva,
          percepciones: data.percepciones,
          observaciones: data.observaciones,
        };
        if (!data.numero.trim()) throw new ErrorNegocio("Ingresá el número de la factura del proveedor.");
        if (items.length) {
          let ocId = data.ordenCompraId;
          if (ocId) {
            const oc = tx.must("ordenesCompra", ocId);
            if (oc.proveedorId !== prov.id) throw new ErrorNegocio("La orden de compra es de otro proveedor.");
            if (oc.origen === "ACOPIO") throw new ErrorNegocio("Los retiros de acopio no llevan factura: registrá la recepción desde la orden.");
            if (oc.moneda === "USD") throw new ErrorNegocio("La orden está en dólares: registrá la recepción desde la orden.");
            if (items.some((i) => !i.itemOCId || !oc.items.some((x) => x.id === i.itemOCId))) throw new ErrorNegocio("Hay artículos que no están en la orden de compra.");
          } else {
            // Sin OC previa: se arma y confirma sola con lo facturado (queda como compra recibida).
            ocId = guardarOCTx(tx, {
              proveedorId: prov.id,
              circuito: data.circuito,
              origen: "NUEVA",
              depositoDestinoId: data.depositoId,
              sucursalId: data.sucursalId,
              fechaEmision: data.fecha,
              fechaEntregaEstimada: data.fecha,
              items: items.map((i) => ({ id: newId("ioc"), productoId: i.productoId, cantidadPedida: i.cantidad, unidadVenta: i.unidadVenta, cantidadVenta: i.cantidadVenta, cantidadRecibida: 0, costoUnitario: i.costoUnitario, descuentoPct: i.descuentoPct ?? 0 })),
              observaciones: `Factura ${data.numero.trim()}`,
              moneda: "ARS",
              razonSocialId: data.razonSocialId,
            });
            cambiarEstadoOCTx(tx, ocId, "CONFIRMADA");
          }
          const oc = tx.must("ordenesCompra", ocId);
          const r = recibirTx(tx, {
            ordenCompraId: oc.id,
            remitoProveedor: data.remitoProveedor?.trim() || data.numero.trim(),
            facturaProveedor: data.numero,
            factura,
            fecha: data.fecha,
            depositoId: data.depositoId,
            observaciones: data.observaciones,
            items: data.ordenCompraId
              ? items.map((i) => {
                  const it = oc.items.find((x) => x.id === i.itemOCId)!;
                  const pendiente = it.cantidadPedida - it.cantidadRecibida;
                  return { itemOCId: it.id, cantidad: i.cantidad, costoUnitario: r6(i.costoUnitario * (1 - (i.descuentoPct ?? 0) / 100)), diferencia: (i.cantidad > pendiente + 1e-9 ? "EXTRA" : i.cantidad < pendiente - 1e-9 ? "FALTANTE" : "OK") as DiferenciaRecepcion };
                })
              : oc.items.map((it) => ({ itemOCId: it.id, cantidad: it.cantidadPedida, costoUnitario: r6(it.costoUnitario * (1 - (it.descuentoPct ?? 0) / 100)), diferencia: "OK" as DiferenciaRecepcion })),
          });
          return { comprobanteId: r.facturaId!, ordenCompraId: oc.id, ordenCompraNumero: oc.numero, recepcionId: r.recepcionId, avisos: r.avisos };
        }
        // Sin artículos: servicios, fletes, gastos.
        const t = totalesFacturaCompra({ netoArticulos: 0, otrosConceptos: data.otrosConceptos, iva: data.iva, percepciones: data.percepciones });
        if (!(t.total > 0)) throw new ErrorNegocio("Cargá el neto de la factura o al menos un artículo.");
        const razonSocialId = validarRazonSocial(tx, data.razonSocialId);
        const fac: Comprobante = {
          id: newId("cmp"),
          tipo: "FACTURA",
          letra: data.circuito === 1 ? "A" : undefined,
          circuito: data.circuito,
          numero: numeroFacturaProveedor(tx, prov.id, data.numero, prov.codigo || prov.razonSocial),
          proveedorId: prov.id,
          ...(razonSocialId ? { razonSocialId } : {}),
          sucursalId: data.sucursalId,
          fecha: data.fecha,
          vencimiento: data.vencimiento ?? vencimientoPorPlazo(data.fecha, data.plazoPagoDias ?? diasPagoProveedor(prov)),
          subtotal: t.subtotal,
          iva: t.iva,
          ...(t.otrosConceptos ? { otrosConceptos: t.otrosConceptos } : {}),
          ...(t.percepciones.length ? { percepciones: t.percepciones } : {}),
          total: t.total,
          saldoPendiente: t.total,
          estado: "PENDIENTE",
          ...(data.observaciones ? { observaciones: data.observaciones } : {}),
          ...tx.meta(),
        };
        tx.insert("comprobantes", fac);
        tx.auditar("Cargó factura de proveedor", "Comprobante", fac.id, `${fac.numero} · ${prov.razonSocial} · ${formatMoney(fac.total)}`);
        imputarSaldosAFavorProveedor(tx, prov.id, data.circuito);
        return { comprobanteId: fac.id, avisos: [] as AvisoSubaCosto[] };
      }),

    reclamarOC: (id: string, texto: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "compras.editar");
        const oc = tx.must("ordenesCompra", id);
        tx.patch("ordenesCompra", id, { reclamos: [...(oc.reclamos ?? []), `${tx.ahora} · ${texto}`] });
        tx.auditar("Reclamó entrega al proveedor", "OrdenCompra", id, `${oc.numero} · ${texto}`);
      }),

    /** Acopio con proveedor: congela costos, genera la factura de compra y, si es anticipo, queda listo para la OP. */
    crearAcopioProveedor: (data: AcopioProveedorInput) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "acopiosProveedor.editar");
        const prov = tx.must("proveedores", data.proveedorId);
        // Acopio en USD: se carga en dólares y queda en pesos al tipo de cambio del alta (snapshot),
        // así saldos, retiros (OC de acopio) y pagos siguen en pesos.
        const tcAlta = data.moneda === "USD" ? tipoCambioVigente(tx) : undefined;
        if (tcAlta) {
          data = { ...data, importe: data.importe !== undefined ? costoEnPesos(data.importe, tcAlta.valor) : undefined, costos: Object.fromEntries(Object.entries(data.costos).map(([k, v]) => [k, r4(v * tcAlta.valor)])) };
        }
        const preciosCongelados = Object.entries(data.costos).filter(([, c]) => c > 0).map(([productoId, costo]) => ({ productoId, costo: r4(costo) }));
        if (!preciosCongelados.length) throw new ErrorNegocio("No hay costos para congelar.");
        let importe = r2(data.importe ?? 0);
        let items: AcopioProveedor["items"];
        if (data.modalidad === "CANTIDAD") {
          items = (data.items ?? []).filter((i) => i.cantidadPactada > 0);
          if (!items.length) throw new ErrorNegocio("Indicá las cantidades pactadas.");
          importe = sumar2(items.map((i) => i.cantidadPactada * (preciosCongelados.find((c) => c.productoId === i.productoId)?.costo ?? 0)));
        }
        if (!(importe > 0)) throw new ErrorNegocio("Ingresá el importe del acopio.");
        const acp: AcopioProveedor = {
          id: newId("acp"),
          numero: tx.numero("ACP", data.circuito, "0001"),
          circuito: data.circuito,
          proveedorId: prov.id,
          sucursalId: data.sucursalId,
          depositoDestinoId: data.depositoDestinoId,
          fechaCreacion: data.fechaCreacion,
          fechaVencimiento: data.fechaVencimiento,
          modalidad: data.modalidad,
          importe,
          formaPago: data.formaPago,
          preciosCongelados,
          items,
          pagado: 0,
          comprobanteCompraIds: [],
          ordenPagoIds: [],
          estado: "VIGENTE",
          observaciones: data.observaciones,
          ...(validarRazonSocial(tx, data.razonSocialId) ? { razonSocialId: data.razonSocialId } : {}),
          moneda: tcAlta ? "USD" : "ARS",
          tipoCambioAplicado: tcAlta?.valor,
          tipoCambioFecha: tcAlta?.fecha,
          ...tx.meta(),
        };
        const subtotal = data.circuito === 1 ? r2(importe / (1 + tx.config.ivaPct / 100)) : importe;
        const fac: Comprobante = {
          id: newId("cmp"),
          tipo: "FACTURA",
          letra: data.circuito === 1 ? "A" : undefined,
          circuito: data.circuito,
          numero: `FC ${data.circuito === 1 ? "A" : "X"} ${String(Math.floor(Math.random() * 9) + 1).padStart(4, "0")}-${String(Date.now() % 100_000_000).padStart(8, "0")}`,
          proveedorId: prov.id,
          ...(acp.razonSocialId ? { razonSocialId: acp.razonSocialId } : {}),
          acopioProveedorId: acp.id,
          fecha: data.fechaCreacion,
          vencimiento: addDays(parseISO(data.fechaCreacion), data.formaPago === "ANTICIPO" ? 0 : diasPagoProveedor(prov)).toISOString(),
          subtotal,
          iva: r2(importe - subtotal),
          total: importe,
          saldoPendiente: importe,
          estado: "PENDIENTE",
          observaciones: `Acopio ${acp.numero}`,
          ...tx.meta(),
        };
        acp.comprobanteCompraIds.push(fac.id);
        tx.insert("acopiosProveedor", acp);
        tx.insert("comprobantes", fac);
        tx.auditar("Creó acopio con proveedor", "AcopioProveedor", acp.id, `${acp.numero} · ${prov.razonSocial} · ${formatMoney(importe)}`);
        return { id: acp.id, numero: acp.numero, comprobanteId: fac.id };
      }),

    extenderVencimientoACP: (id: string, fecha: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "acopiosProveedor.editar");
        const a = tx.must("acopiosProveedor", id);
        tx.patch("acopiosProveedor", id, { fechaVencimiento: fecha, estado: a.estado === "VENCIDO" ? "VIGENTE" : a.estado });
        tx.auditar("Extendió vencimiento de acopio con proveedor", "AcopioProveedor", id, `${a.numero} → ${fecha.slice(0, 10)}`);
      }),

    /**
     * Cancela un acopio con proveedor: lo que no se retiró deja de deberse. Sin retiros ni pagos, su
     * factura se anula; si no, sale una nota de crédito por lo no retirado que cancela lo impago y,
     * si ya estaba pagado, queda a favor con el proveedor.
     */
    cancelarACP: (id: string, motivo: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "acopiosProveedor.editar");
        const a = tx.must("acopiosProveedor", id);
        if (a.estado === "CANCELADO") throw new ErrorNegocio("El acopio ya está cancelado.");
        const abiertas = tx.get("ordenesCompra").filter((o) => o.acopioProveedorId === id && ["ENVIADA", "CONFIRMADA", "RECIBIDA_PARCIAL"].includes(o.estado));
        if (abiertas.length) throw new ErrorNegocio(`Tiene retiros sin recibir (${abiertas.map((o) => o.numero).join(", ")}): recibilos o cancelá su saldo antes de cancelar el acopio.`);
        const facturas = tx.get("comprobantes").filter((c) => a.comprobanteCompraIds.includes(c.id) && c.tipo === "FACTURA" && c.estado !== "ANULADO");
        const retirado = r2(retiradoAcopioProveedor(a, tx.get("ordenesCompra")));
        const devolver = r2(Math.max(0, a.importe - retirado));
        let detalle = "";
        if (retirado < 0.01 && facturas.every((f) => Math.abs(f.total - f.saldoPendiente) < 0.01)) {
          for (const f of facturas) tx.patch("comprobantes", f.id, { estado: "ANULADO", saldoPendiente: 0, motivoAnulacion: `Acopio ${a.numero} cancelado: ${motivo}` });
          detalle = facturas.map((f) => `factura ${f.numero} anulada`).join(", ");
        } else if (devolver > 0.009 && facturas.length) {
          const neto = a.circuito === 1 ? r2(devolver / (1 + tx.config.ivaPct / 100)) : devolver;
          const aplicadoA: { comprobanteId: string; importe: number }[] = [];
          let resto = devolver;
          for (const f of facturas) {
            const imp = r2(Math.min(resto, f.saldoPendiente));
            if (imp < 0.01) continue;
            aplicarAComprobante(tx, f.id, imp);
            aplicadoA.push({ comprobanteId: f.id, importe: imp });
            resto = r2(resto - imp);
          }
          const nc: Comprobante = {
            id: newId("cmp"),
            tipo: "NOTA_CREDITO",
            letra: facturas[0].letra,
            circuito: a.circuito,
            numero: `NC ${a.numero}`,
            proveedorId: a.proveedorId,
            ...(a.razonSocialId ? { razonSocialId: a.razonSocialId } : {}),
            acopioProveedorId: a.id,
            comprobanteOrigenId: facturas[0].id,
            ...(aplicadoA.length ? { aplicadoA } : {}),
            fecha: tx.ahora,
            subtotal: neto,
            iva: r2(devolver - neto),
            total: devolver,
            saldoPendiente: resto > 0 ? -resto : 0,
            estado: resto > 0.009 ? "PENDIENTE" : "PAGADO",
            observaciones: `Cancelación del acopio ${a.numero}: ${motivo}`,
            ...tx.meta(),
          };
          tx.insert("comprobantes", nc);
          detalle = `${nc.numero} por ${formatMoney(devolver)}${resto > 0.009 ? ` · ${formatMoney(resto)} a favor` : ""}`;
        }
        tx.patch("acopiosProveedor", id, { estado: "CANCELADO", observaciones: [a.observaciones, `Cancelado: ${motivo}`].filter(Boolean).join(" · ") });
        tx.auditar("Canceló acopio con proveedor", "AcopioProveedor", id, [a.numero, detalle, motivo].filter(Boolean).join(" · "));
      }),
  };
}
