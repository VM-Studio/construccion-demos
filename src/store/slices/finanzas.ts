import type { ArqueoCaja, Caja, Cheque, Circuito, Cobranza, Comprobante, ConciliacionBancaria, EstadoCheque, Imputacion, MedioCobro, Moneda, MovimientoBanco, MovimientoCaja, PagoProveedor } from "@/domain/types";
import { movimientosDeBanco, saldoBanco } from "@/domain/tesoreria";
import { ajustesSugeridos, conciliar, type LineaExtracto } from "@/domain/conciliacion";
import { aceptaMoneda, cajaPorDefecto, saldoCaja, prestamosPendientes } from "@/domain/caja";
import { estadoPorSaldo } from "@/domain/cuentasCorrientes";
import { formatMoney } from "@/lib/format";
import { MEDIO_PAGO_LABEL } from "@/domain/estados";
import { newId } from "@/lib/utils";
import { ErrorNegocio, ejecutar, exigir, r2 } from "../helpers";
import { anularMovimientosDe, aplicarAComprobante, desaplicarDeComprobante, mediosMultiempresa, movimientoCajaDeMedio, normalizarMedios, puntoVentaDe, validarRazonSocial } from "../ops";
import type { Tx } from "../tx";
import { puede } from "@/domain/permisos";

const puedeAjustar = (tx: Tx) => puede(tx.find("usuarios", tx.usuarioId), "caja.administrar");
import type { GetFn, SetFn } from "../types";

export interface CobranzaInput {
  clienteId: string;
  circuito: Circuito;
  fecha: string;
  sucursalId?: string;
  medios: MedioCobro[];
  imputaciones: Imputacion[];
  observaciones?: string;
  /** Razón social (multiempresa) elegida a mano. */
  razonSocialId?: string;
}

export interface PagoInput {
  proveedorId: string;
  circuito: Circuito;
  fecha: string;
  medios: MedioCobro[];
  imputaciones: Imputacion[];
  observaciones?: string;
  /** Razón social (multiempresa) elegida a mano. */
  razonSocialId?: string;
}

/**
 * Registra un recibo (RC1/RC2): imputa a comprobantes (facturas de venta o de acopio),
 * actualiza saldos y la cartera de cheques. Lo no imputado queda como saldo a favor.
 */
export function registrarCobro(tx: Tx, data: CobranzaInput, interno: { compensacion?: boolean; existente?: Cobranza } = {}): Cobranza {
  const razonSocialId = validarRazonSocial(tx, data.razonSocialId);
  const medios = mediosMultiempresa(tx, normalizarMedios(data.medios, true, interno.compensacion, true), razonSocialId);
  // Total del recibo = lo que entregó menos el vuelto (si pagó de más en efectivo y se le devolvió la diferencia).
  const total = r2(medios.reduce((a, m) => a + m.importe, 0));
  const imputaciones = data.imputaciones.filter((i) => i.importe > 0).map((i) => ({ ...i, importe: r2(i.importe) }));
  const imputado = r2(imputaciones.reduce((a, i) => a + i.importe, 0));
  if (imputado > total + 0.005) throw new ErrorNegocio("Lo imputado supera el total recibido.");
  const cliente = tx.must("clientes", data.clienteId);
  const sucursalId = data.sucursalId ?? cliente.sucursalPreferidaId;
  const previo = interno.existente;
  const cob: Cobranza = {
    id: previo?.id ?? newId("cob"),
    // Al modificar un recibo se conserva su número.
    numero: previo?.numero ?? tx.numero("RC", data.circuito, puntoVentaDe(tx, sucursalId)),
    circuito: data.circuito,
    clienteId: cliente.id,
    sucursalId,
    ...(razonSocialId ? { razonSocialId } : {}),
    fecha: data.fecha,
    medios: medios.map((m) => ({ ...m })),
    imputaciones,
    total,
    saldoAFavor: r2(total - imputado) || undefined,
    usuarioId: previo?.usuarioId ?? tx.usuarioId,
    observaciones: data.observaciones,
    ...tx.meta(),
    ...(previo ? { creadoEn: previo.creadoEn } : {}),
  };
  for (const m of cob.medios)
    if (m.medio === "CHEQUE" || m.medio === "ECHEQ") {
      const ch: Cheque = {
        id: newId("chq"),
        tipo: m.medio,
        banco: m.banco!,
        numero: m.numeroCheque!,
        importe: m.importe,
        fechaCobro: m.fechaCobro!,
        clienteId: cliente.id,
        cobranzaId: cob.id,
        estado: "EN_CARTERA",
        ...tx.meta(),
      };
      tx.insert("cheques", ch);
      m.chequeId = ch.id;
    }
  for (const m of cob.medios) movimientoCajaDeMedio(tx, m, { signo: 1, fecha: data.fecha, concepto: `Cobro ${cob.numero} · ${cliente.nombreFantasia ?? cliente.razonSocial}`, referenciaTipo: "RECIBO", referenciaId: cob.id, sucursalId });
  if (previo) tx.patch("cobranzas", cob.id, { ...cob, razonSocialId: cob.razonSocialId, saldoAFavor: cob.saldoAFavor, observaciones: cob.observaciones, anulado: undefined, motivoAnulacion: undefined });
  else tx.insert("cobranzas", cob);
  for (const i of imputaciones) {
    const c = tx.must("comprobantes", i.comprobanteId);
    if (c.clienteId !== cliente.id) throw new ErrorNegocio("Hay comprobantes de otro cliente en la imputación.");
    aplicarAComprobante(tx, i.comprobanteId, i.importe);
    if (c.acopioId) {
      const a = tx.find("acopios", c.acopioId);
      if (a && !a.reciboIds.includes(cob.id)) tx.patch("acopios", a.id, { reciboIds: [...a.reciboIds, cob.id] });
    }
  }
  if (cob.saldoAFavor && cob.saldoAFavor > 0) {
    // Al modificar, el saldo a favor anterior del recibo (anulado al revertirlo) se reutiliza: el número es único.
    const safPrevio = previo ? tx.get("comprobantes").find((c) => c.tipo === "SALDO_A_FAVOR" && c.numero === `${cob.numero} (a favor)`) : undefined;
    const saf: Comprobante = {
      id: safPrevio?.id ?? newId("cmp"),
      tipo: "SALDO_A_FAVOR",
      circuito: data.circuito,
      numero: `${cob.numero} (a favor)`,
      clienteId: cliente.id,
      sucursalId,
      fecha: data.fecha,
      subtotal: cob.saldoAFavor,
      iva: 0,
      total: cob.saldoAFavor,
      saldoPendiente: -cob.saldoAFavor,
      estado: "PENDIENTE",
      observaciones: `Saldo a favor del recibo ${cob.numero}`,
      ...tx.meta(),
      ...(safPrevio ? { creadoEn: safPrevio.creadoEn } : {}),
    };
    if (safPrevio) tx.patch("comprobantes", saf.id, { ...saf, aplicadoA: undefined });
    else tx.insert("comprobantes", saf);
  }
  if (!previo) tx.auditar("Registró recibo", "Cobranza", cob.id, `${cob.numero} · ${cliente.razonSocial} · ${formatMoney(total)}`);
  return cob;
}

/**
 * Registra una orden de pago (OP1/OP2): imputa a facturas de compra, saca el efectivo de la caja,
 * entrega los cheques de terceros y, con banco elegido, sale del banco.
 */
export function registrarOrdenPago(tx: Tx, data: PagoInput, interno: { compensacion?: boolean } = {}): PagoProveedor {
// Cheques propios: alcanza con la referencia (banco / número).
const razonSocialId = validarRazonSocial(tx, data.razonSocialId);
const medios = mediosMultiempresa(tx, normalizarMedios(data.medios, false, interno.compensacion), razonSocialId);
const total = r2(medios.reduce((a, m) => a + m.importe, 0));
const imputaciones = data.imputaciones.filter((i) => i.importe > 0).map((i) => ({ ...i, importe: r2(i.importe) }));
const imputado = r2(imputaciones.reduce((a, i) => a + i.importe, 0));
if (imputado > total + 0.005) throw new ErrorNegocio("Lo imputado a facturas supera el total pagado.");
// Lo que no se imputa a facturas es un pago a cuenta: queda a favor con el proveedor.
const saldoAFavor = r2(total - imputado);
const prov = tx.must("proveedores", data.proveedorId);
const op: PagoProveedor = {
  id: newId("op"),
  numero: tx.numero("OP", data.circuito, "0001"),
  circuito: data.circuito,
  proveedorId: prov.id,
  ...(razonSocialId ? { razonSocialId } : {}),
  fecha: data.fecha,
  medios,
  imputaciones,
  total,
  ...(saldoAFavor > 0.009 ? { saldoAFavor } : {}),
  usuarioId: tx.usuarioId,
  observaciones: data.observaciones,
  ...tx.meta(),
};
for (const m of medios)
  if (m.chequeId) {
    const ch = tx.must("cheques", m.chequeId);
    if (ch.estado !== "EN_CARTERA") throw new ErrorNegocio(`El cheque ${ch.numero} ya no está en cartera.`);
    tx.patch("cheques", ch.id, { estado: "ENTREGADO", proveedorId: prov.id, pagoProveedorId: op.id });
  }
for (const m of op.medios) {
  if (m.medio !== "EFECTIVO") continue;
  const moneda: Moneda = m.moneda === "USD" ? "USD" : "ARS";
  const caja = m.cajaId ? tx.find("cajas", m.cajaId) : cajaPorDefecto(tx.get("cajas"), undefined, moneda);
  if (caja) m.cajaId = caja.id;
  const imp = moneda === "USD" ? (m.importeME ?? 0) : m.importe;
  if (caja && imp > saldoCaja(caja.id, moneda, tx.get("movimientosCaja")) + 0.009) throw new ErrorNegocio(`No hay efectivo suficiente en ${caja.nombre} para este pago.`);
  movimientoCajaDeMedio(tx, m, { signo: -1, fecha: data.fecha, concepto: `Pago ${op.numero} · ${prov.razonSocial}`, referenciaTipo: "ORDEN_PAGO", referenciaId: op.id });
}
tx.insert("pagosProveedores", op);
for (const i of imputaciones) {
  const c = tx.must("comprobantes", i.comprobanteId);
  if (c.proveedorId !== prov.id) throw new ErrorNegocio("Hay comprobantes de otro proveedor en la imputación.");
    if (!interno.compensacion && c.circuito !== data.circuito) throw new ErrorNegocio(`La factura ${c.numero} es de otro circuito: pagala con una orden de pago de ese circuito.`);
  aplicarAComprobante(tx, i.comprobanteId, i.importe);
  if (c.acopioProveedorId) {
    const acp = tx.must("acopiosProveedor", c.acopioProveedorId);
    if (!acp.ordenPagoIds.includes(op.id)) tx.patch("acopiosProveedor", acp.id, { ordenPagoIds: [...acp.ordenPagoIds, op.id] });
  }
}
if (saldoAFavor > 0.009) {
  const saf: Comprobante = {
    id: newId("cmp"),
    tipo: "SALDO_A_FAVOR",
    circuito: data.circuito,
    numero: `${op.numero} (a favor)`,
    proveedorId: prov.id,
    ...(razonSocialId ? { razonSocialId } : {}),
    fecha: data.fecha,
    subtotal: saldoAFavor,
    iva: 0,
    total: saldoAFavor,
    saldoPendiente: -saldoAFavor,
    estado: "PENDIENTE",
    observaciones: `Pago a cuenta de la orden de pago ${op.numero}`,
    ...tx.meta(),
  };
  tx.insert("comprobantes", saf);
}
tx.auditar("Registró orden de pago", "PagoProveedor", op.id, `${op.numero} · ${prov.razonSocial} · ${formatMoney(total)}`);
return op;
}

/**
 * Anula un recibo: las facturas imputadas vuelven a tener saldo, el saldo a favor que generó se
 * anula (también lo que se había aplicado de él), sus cheques salen de cartera y el efectivo sale
 * de la caja chica. El recibo queda visible como anulado.
 */
export function anularRecibo(tx: Tx, id: string, motivo: string) {
  const cob = tx.must("cobranzas", id);
  if (cob.anulado) throw new ErrorNegocio("El recibo ya está anulado.");
  if (!motivo.trim()) throw new ErrorNegocio("Indicá el motivo de la anulación.");
  revertirRecibo(tx, cob, `Recibo anulado: ${motivo.trim()}`);
  tx.patch("cobranzas", cob.id, { anulado: true, motivoAnulacion: motivo.trim() });
  const cliente = tx.find("clientes", cob.clienteId);
  tx.auditar("Anuló recibo", "Cobranza", cob.id, `${cob.numero} · ${cliente?.razonSocial ?? ""} · ${formatMoney(cob.total)} · ${motivo.trim()}`);
  // Compensación: la orden de pago del otro lado se anula con el recibo (las dos cuentas vuelven a deber).
  for (const m of cob.medios)
    if (m.medio === "COMPENSACION" && m.referencia) {
      const op = tx.get("pagosProveedores").find((p) => !p.anulado && p.numero === m.referencia && p.medios.some((x) => x.medio === "COMPENSACION" && x.referencia === cob.numero));
      if (op) anularOrdenPagoTx(tx, op.id, `Compensación anulada con el recibo ${cob.numero}`);
    }
}

/**
 * Modifica un recibo cargado con error (importe, medios, fecha, a qué facturas se aplica, observaciones):
 * deshace lo que hizo y lo vuelve a registrar con los datos nuevos, con el mismo número.
 */
export function modificarRecibo(tx: Tx, id: string, data: CobranzaInput) {
  const cob = tx.must("cobranzas", id);
  if (cob.anulado) throw new ErrorNegocio("El recibo está anulado: registrá uno nuevo.");
  if (cob.medios.some((m) => m.medio === "COMPENSACION")) throw new ErrorNegocio("Es una compensación de cuentas: anulala y volvé a compensar.");
  if (data.clienteId !== cob.clienteId) throw new ErrorNegocio("No se puede cambiar el cliente de un recibo: anulalo y registralo en el cliente correcto.");
  if (data.circuito !== cob.circuito) throw new ErrorNegocio(`No se puede pasar el recibo a otro circuito (es ${cob.numero.slice(0, 3)}): anulalo y registrá uno nuevo.`);
  const antes = `${formatMoney(cob.total)} · ${cob.medios.map((m) => MEDIO_PAGO_LABEL[m.medio] ?? m.medio).join(", ")}`;
  revertirRecibo(tx, cob, `Recibo ${cob.numero} modificado`);
  const nuevo = registrarCobro(tx, { ...data, sucursalId: data.sucursalId ?? cob.sucursalId }, { existente: cob });
  const cliente = tx.find("clientes", cob.clienteId);
  tx.auditar("Modificó recibo", "Cobranza", cob.id, `${cob.numero} · ${cliente?.razonSocial ?? ""} · antes ${antes} → ${formatMoney(nuevo.total)} · ${nuevo.medios.map((m) => MEDIO_PAGO_LABEL[m.medio] ?? m.medio).join(", ")}`);
  return nuevo;
}

/** Deshace los efectos de un recibo (imputaciones, saldos a favor, cheques en cartera y caja) sin marcarlo anulado. */
function revertirRecibo(tx: Tx, cob: Cobranza, motivoMovimientos: string) {
  const cheques = tx.get("cheques").filter((ch) => ch.cobranzaId === cob.id);
  const usado = cheques.find((ch) => ch.estado !== "EN_CARTERA");
  if (usado) throw new ErrorNegocio(`El cheque ${usado.banco} Nº ${usado.numero} ya no está en cartera: anulá primero la orden de pago o revertí su estado.`);
  // Saldos a favor del recibo (lo no imputado y lo liberado al anular facturas): lo que ya se
  // había aplicado de ellos vuelve a quedar adeudado.
  for (const saf of tx.get("comprobantes").filter((c) => c.tipo === "SALDO_A_FAVOR" && c.clienteId === cob.clienteId && c.numero.startsWith(`${cob.numero} (a favor`) && c.estado !== "ANULADO")) {
    for (const ap of saf.aplicadoA ?? []) desaplicarDeComprobante(tx, ap.comprobanteId, ap.importe);
    tx.patch("comprobantes", saf.id, { estado: "ANULADO", saldoPendiente: 0 });
  }
  for (const ch of cheques) tx.remove("cheques", ch.id);
  for (const i of cob.imputaciones) {
    desaplicarDeComprobante(tx, i.comprobanteId, i.importe);
    const c = tx.find("comprobantes", i.comprobanteId);
    const a = c?.acopioId ? tx.find("acopios", c.acopioId) : undefined;
    if (a?.reciboIds.includes(cob.id)) tx.patch("acopios", a.id, { reciboIds: a.reciboIds.filter((x) => x !== cob.id) });
  }
  anularMovimientosDe(tx, cob.id, motivoMovimientos);
}

/** Anula una orden de pago: las facturas de compra vuelven a tener saldo y los cheques de terceros vuelven a cartera. */
export function anularOrdenPagoTx(tx: Tx, id: string, motivo: string) {
  const op = tx.must("pagosProveedores", id);
  if (op.anulado) throw new ErrorNegocio("La orden de pago ya está anulada.");
  if (!motivo.trim()) throw new ErrorNegocio("Indicá el motivo de la anulación.");
  for (const ch of tx.get("cheques").filter((x) => x.pagoProveedorId === op.id))
    tx.patch("cheques", ch.id, { estado: "EN_CARTERA", proveedorId: undefined, pagoProveedorId: undefined });
  // Pago a cuenta: lo que se había aplicado de su saldo a favor vuelve a quedar adeudado.
  for (const saf of tx.get("comprobantes").filter((c) => c.tipo === "SALDO_A_FAVOR" && c.proveedorId === op.proveedorId && c.numero === `${op.numero} (a favor)` && c.estado !== "ANULADO")) {
    for (const ap of saf.aplicadoA ?? []) desaplicarDeComprobante(tx, ap.comprobanteId, ap.importe);
    tx.patch("comprobantes", saf.id, { estado: "ANULADO", saldoPendiente: 0, aplicadoA: undefined });
  }
  for (const i of op.imputaciones) {
    desaplicarDeComprobante(tx, i.comprobanteId, i.importe);
    const c = tx.find("comprobantes", i.comprobanteId);
    const acp = c?.acopioProveedorId ? tx.find("acopiosProveedor", c.acopioProveedorId) : undefined;
    if (acp?.ordenPagoIds.includes(op.id)) tx.patch("acopiosProveedor", acp.id, { ordenPagoIds: acp.ordenPagoIds.filter((x) => x !== op.id) });
  }
  anularMovimientosDe(tx, op.id, `Orden de pago anulada: ${motivo.trim()}`);
  tx.patch("pagosProveedores", op.id, { anulado: true, motivoAnulacion: motivo.trim() });
  const prov = tx.find("proveedores", op.proveedorId);
  tx.auditar("Anuló orden de pago", "PagoProveedor", op.id, `${op.numero} · ${prov?.razonSocial ?? ""} · ${formatMoney(op.total)} · ${motivo.trim()}`);
  // Compensación: el recibo del otro lado se anula con la orden de pago.
  for (const m of op.medios)
    if (m.medio === "COMPENSACION" && m.referencia) {
      const rc = tx.get("cobranzas").find((c) => !c.anulado && c.numero === m.referencia && c.medios.some((x) => x.medio === "COMPENSACION" && x.referencia === op.numero));
      if (rc) anularRecibo(tx, rc.id, `Compensación anulada con la orden de pago ${op.numero}`);
    }
}

export interface CompensacionInput {
  clienteId: string;
  proveedorId: string;
  fecha?: string;
  /** Deudas del cliente que se cancelan (facturas, ND, saldos iniciales) y cuánto de cada una. */
  deudasCliente: Imputacion[];
  /** Facturas del proveedor que se cancelan y cuánto de cada una. Tiene que sumar lo mismo. */
  deudasProveedor: Imputacion[];
  observaciones?: string;
  /** Deja vinculados cliente y proveedor (la próxima vez se sugiere solo). */
  vincular?: boolean;
}

/**
 * Compensa la cuenta corriente del cliente con la del proveedor (la misma persona o empresa): lo que
 * nos debe se cancela contra lo que le debemos, por el mismo importe. Queda un recibo y una orden de
 * pago con medio COMPENSACION, vinculados entre sí (anular uno anula el otro). No mueve plata.
 */
export function compensarCuentasTx(tx: Tx, data: CompensacionInput) {
  const cli = tx.must("clientes", data.clienteId);
  const prov = tx.must("proveedores", data.proveedorId);
  const limpiar = (xs: Imputacion[]) => xs.filter((i) => i.importe > 0).map((i) => ({ ...i, importe: r2(i.importe) }));
  const dc = limpiar(data.deudasCliente);
  const dp = limpiar(data.deudasProveedor);
  if (!dc.length || !dp.length) throw new ErrorNegocio("Elegí al menos una deuda de cada cuenta para compensar.");
  const total = r2(dc.reduce((a, i) => a + i.importe, 0));
  const totalP = r2(dp.reduce((a, i) => a + i.importe, 0));
  if (Math.abs(total - totalP) > 0.009) throw new ErrorNegocio(`Lo que se cancela de cada cuenta tiene que ser igual: cliente ${formatMoney(total)}, proveedor ${formatMoney(totalP)}.`);
  const fecha = data.fecha ?? tx.ahora;
  if (fecha.slice(0, 10) > tx.ahora.slice(0, 10)) throw new ErrorNegocio("La fecha de la compensación no puede ser futura.");
  const docs = (xs: Imputacion[], de: "cliente" | "proveedor") =>
    xs.map((i) => {
      const c = tx.must("comprobantes", i.comprobanteId);
      if (de === "cliente" ? c.clienteId !== cli.id : c.proveedorId !== prov.id) throw new ErrorNegocio(`${c.numero} no es de ${de === "cliente" ? cli.razonSocial : prov.razonSocial}.`);
      if (c.estado === "ANULADO" || c.tipo === "NOTA_CREDITO" || c.tipo === "SALDO_A_FAVOR") throw new ErrorNegocio(`${c.numero} no es una deuda para compensar.`);
      if (i.importe > c.saldoPendiente + 0.009) throw new ErrorNegocio(`De ${c.numero} quedan ${formatMoney(c.saldoPendiente)}: no se puede compensar más.`);
      return c;
    });
  const cs = docs(dc, "cliente");
  const ps = docs(dp, "proveedor");
  // Circuito: el de la deuda de mayor importe de cada lado.
  const circuitoDe = (xs: Imputacion[], cmp: Comprobante[]) => cmp[xs.reduce((m, x, k) => (x.importe > xs[m].importe ? k : m), 0)].circuito;
  const detalle = `Compensación de cuentas corrientes con ${prov.razonSocial} (proveedor) · ${cli.razonSocial} (cliente)`;
  const rc = registrarCobro(
    tx,
    { clienteId: cli.id, circuito: circuitoDe(dc, cs), fecha, medios: [{ medio: "COMPENSACION", importe: total, referencia: "" }], imputaciones: dc, observaciones: [detalle, data.observaciones?.trim()].filter(Boolean).join(" · ") },
    { compensacion: true },
  );
  const op = registrarOrdenPago(
    tx,
    { proveedorId: prov.id, circuito: circuitoDe(dp, ps), fecha, medios: [{ medio: "COMPENSACION", importe: total, referencia: rc.numero }], imputaciones: dp, observaciones: [detalle, `Recibo ${rc.numero}`, data.observaciones?.trim()].filter(Boolean).join(" · ") },
    { compensacion: true },
  );
  // Cada documento apunta al otro (por número): así se ven juntos y se anulan juntos.
  tx.patch("cobranzas", rc.id, (x) => ({ ...x, medios: x.medios.map((m) => (m.medio === "COMPENSACION" ? { ...m, referencia: op.numero } : m)), observaciones: [x.observaciones, `Orden de pago ${op.numero}`].filter(Boolean).join(" · ") }));
  if (data.vincular && cli.proveedorId !== prov.id) tx.patch("clientes", cli.id, { proveedorId: prov.id });
  tx.auditar("Compensó cuentas corrientes", "Cobranza", rc.id, `${rc.numero} ↔ ${op.numero} · ${cli.razonSocial} / ${prov.razonSocial} · ${formatMoney(total)}`);
  return { reciboId: rc.id, reciboNumero: rc.numero, ordenPagoId: op.id, ordenPagoNumero: op.numero, importe: total };
}

/**
 * Aplica un saldo a favor (pago a cuenta sin imputar, nota de crédito o saldo inicial a favor) a
 * facturas pendientes del mismo cliente: la factura deja de figurar como adeudada.
 */
export function aplicarCredito(tx: Tx, creditoId: string, imputaciones: Imputacion[]) {
  const cr = tx.must("comprobantes", creditoId);
  if (cr.estado === "ANULADO" || cr.saldoPendiente > -0.009) throw new ErrorNegocio("Ese saldo a favor ya está aplicado.");
  const imps = imputaciones.filter((i) => i.importe > 0).map((i) => ({ ...i, importe: r2(i.importe) }));
  if (!imps.length) throw new ErrorNegocio("Indicá a qué factura aplicar el saldo.");
  const total = r2(imps.reduce((a, i) => a + i.importe, 0));
  if (total > -cr.saldoPendiente + 0.005) throw new ErrorNegocio(`Solo hay ${formatMoney(-cr.saldoPendiente)} a favor para aplicar.`);
  for (const i of imps) {
    const f = tx.must("comprobantes", i.comprobanteId);
    if ((f.clienteId ?? f.proveedorId) !== (cr.clienteId ?? cr.proveedorId)) throw new ErrorNegocio("La factura es de otra cuenta.");
    aplicarAComprobante(tx, f.id, i.importe);
  }
  const saldo = r2(cr.saldoPendiente + total);
  const aplicado = [...(cr.aplicadoA ?? [])];
  for (const i of imps) {
    const prev = aplicado.find((a) => a.comprobanteId === i.comprobanteId);
    if (prev) prev.importe = r2(prev.importe + i.importe);
    else aplicado.push({ ...i });
  }
  tx.patch("comprobantes", cr.id, { saldoPendiente: saldo, aplicadoA: aplicado, estado: saldo > -0.009 ? "PAGADO" : estadoPorSaldo(cr.total, -saldo) === "PENDIENTE" ? "PENDIENTE" : "PARCIAL" });
  const nros = imps.map((i) => tx.find("comprobantes", i.comprobanteId)?.numero).join(", ");
  tx.auditar("Aplicó saldo a favor", "Comprobante", cr.id, `${cr.numero} → ${nros} · ${formatMoney(total)}`);
}

/**
 * Descuenta solo los saldos a favor del cliente (notas de crédito, pagos de más) de lo que debe,
 * de la deuda más vieja a la más nueva. Lo que sobra queda a favor para la próxima compra.
 * `creditoIds` limita qué créditos se usan; `deudaIds`, a qué comprobantes se aplican.
 */
export function imputarSaldosAFavor(tx: Tx, clienteId: string, filtro: { creditoIds?: string[]; deudaIds?: string[] } = {}): number {
  const delCliente = () => tx.get("comprobantes").filter((c) => c.clienteId === clienteId && c.estado !== "ANULADO");
  const creditos = delCliente()
    .filter((c) => (c.tipo === "NOTA_CREDITO" || c.tipo === "SALDO_A_FAVOR") && c.saldoPendiente < -0.009 && (!filtro.creditoIds || filtro.creditoIds.includes(c.id)))
    .sort((a, b) => a.fecha.localeCompare(b.fecha));
  let total = 0;
  for (const cr of creditos) {
    let libre = r2(-tx.must("comprobantes", cr.id).saldoPendiente);
    const deudas = delCliente()
      .filter((d) => (d.tipo === "FACTURA" || d.tipo === "NOTA_DEBITO" || d.tipo === "SALDO_INICIAL") && d.saldoPendiente > 0.009 && (!filtro.deudaIds || filtro.deudaIds.includes(d.id)))
      .sort((a, b) => (a.vencimiento ?? a.fecha).localeCompare(b.vencimiento ?? b.fecha) || a.fecha.localeCompare(b.fecha));
    const imps: Imputacion[] = [];
    for (const d of deudas) {
      if (libre < 0.01) break;
      const imp = r2(Math.min(libre, d.saldoPendiente));
      imps.push({ comprobanteId: d.id, importe: imp });
      libre = r2(libre - imp);
    }
    if (!imps.length) continue;
    aplicarCredito(tx, cr.id, imps);
    total = r2(total + imps.reduce((a, i) => a + i.importe, 0));
  }
  return total;
}

/**
 * Descuenta los saldos a favor con un proveedor (pagos a cuenta, notas de crédito, saldos iniciales
 * a favor) de sus facturas pendientes del mismo circuito, de la más vieja a la más nueva.
 */
export function imputarSaldosAFavorProveedor(tx: Tx, proveedorId: string, circuito: Circuito): number {
  const delProveedor = () => tx.get("comprobantes").filter((c) => c.proveedorId === proveedorId && c.circuito === circuito && c.estado !== "ANULADO");
  const creditos = delProveedor()
    .filter((c) => (c.tipo === "NOTA_CREDITO" || c.tipo === "SALDO_A_FAVOR") && c.saldoPendiente < -0.009)
    .sort((a, b) => a.fecha.localeCompare(b.fecha));
  let total = 0;
  for (const cr of creditos) {
    let libre = r2(-tx.must("comprobantes", cr.id).saldoPendiente);
    const deudas = delProveedor()
      .filter((d) => (d.tipo === "FACTURA" || d.tipo === "NOTA_DEBITO" || d.tipo === "SALDO_INICIAL") && d.saldoPendiente > 0.009)
      .sort((a, b) => (a.vencimiento ?? a.fecha).localeCompare(b.vencimiento ?? b.fecha) || a.fecha.localeCompare(b.fecha));
    const imps: Imputacion[] = [];
    for (const d of deudas) {
      if (libre < 0.01) break;
      const imp = r2(Math.min(libre, d.saldoPendiente));
      imps.push({ comprobanteId: d.id, importe: imp });
      libre = r2(libre - imp);
    }
    if (!imps.length) continue;
    aplicarCredito(tx, cr.id, imps);
    total = r2(total + imps.reduce((a, i) => a + i.importe, 0));
  }
  return total;
}

/** Saldo a favor libre del cliente (lo que todavía no se descontó de ninguna deuda). */
export function saldoAFavorLibre(tx: Tx, clienteId: string): number {
  return r2(-tx.get("comprobantes").filter((c) => c.clienteId === clienteId && c.estado !== "ANULADO" && (c.tipo === "NOTA_CREDITO" || c.tipo === "SALDO_A_FAVOR") && c.saldoPendiente < -0.009).reduce((a, c) => a + c.saldoPendiente, 0));
}

/**
 * Cambia el estado de un cheque de terceros. Depositado en un banco propio: entra a ese banco el día
 * indicado (o el día de cobro); rechazado: nota de débito al cliente; vuelve a cartera: se deshace.
 */
export function cambiarEstadoChequeTx(tx: Tx, id: string, estado: EstadoCheque, bancoId?: string, fecha?: string) {
  const ch = tx.must("cheques", id);
  if (ch.estado === "ENTREGADO") throw new ErrorNegocio("El cheque ya fue entregado a un proveedor.");
  if (ch.estado === estado && estado !== "DEPOSITADO") throw new ErrorNegocio("El cheque ya está en ese estado.");
  const rcCheque = tx.find("cobranzas", ch.cobranzaId);
  let notaDebitoId = ch.notaDebitoId;
  let fechaRechazo = ch.fechaRechazo;
  // Sale de rechazado: la nota de débito se anula si todavía no se cobró nada de ella.
  if (ch.estado === "RECHAZADO" && estado !== "RECHAZADO" && notaDebitoId) {
    const nd = tx.find("comprobantes", notaDebitoId);
    if (nd && nd.estado !== "ANULADO") {
      if (nd.saldoPendiente < nd.total - 0.009) throw new ErrorNegocio(`La nota de débito ${nd.numero} del rechazo ya se cobró en parte: no se puede cambiar el estado.`);
      tx.patch("comprobantes", nd.id, { estado: "ANULADO", saldoPendiente: 0, motivoAnulacion: "El cheque dejó de estar rechazado" });
    }
    notaDebitoId = undefined;
    fechaRechazo = undefined;
  }
  // Rechazado: la deuda vuelve a la cuenta del cliente con una nota de débito por el importe del cheque.
  if (estado === "RECHAZADO" && ch.estado !== "RECHAZADO") {
    const cli = tx.must("clientes", ch.clienteId);
    const circuito = rcCheque?.circuito ?? 2;
    const sucursalId = rcCheque?.sucursalId ?? cli.sucursalPreferidaId;
    const nd: Comprobante = {
      id: newId("cmp"),
      tipo: "NOTA_DEBITO",
      circuito,
      numero: tx.numero("ND", circuito, sucursalId ? puntoVentaDe(tx, sucursalId) : "0001"),
      clienteId: cli.id,
      razonSocialId: rcCheque?.razonSocialId,
      sucursalId,
      fecha: tx.ahora,
      vencimiento: tx.ahora,
      subtotal: r2(ch.importe),
      iva: 0,
      total: r2(ch.importe),
      saldoPendiente: r2(ch.importe),
      estado: "PENDIENTE",
      observaciones: `Cheque rechazado ${ch.tipo === "ECHEQ" ? "eCheq " : ""}${ch.banco} Nº ${ch.numero}${rcCheque ? ` (recibo ${rcCheque.numero})` : ""}`,
      ...tx.meta(),
    };
    tx.insert("comprobantes", nd);
    notaDebitoId = nd.id;
    fechaRechazo = tx.ahora;
  }
  tx.patch("cheques", id, { estado, notaDebitoId, fechaRechazo });
  // El depósito anterior (si lo había) deja de contar.
  for (const m of tx.get("movimientosBanco")) if (m.referenciaTipo === "CHEQUE" && m.referenciaId === id && !m.anulado) tx.patch("movimientosBanco", m.id, { anulado: true, motivoAnulacion: `Cheque ${estado === "RECHAZADO" ? "rechazado" : "cambiado de estado"}` });
  if (estado === "DEPOSITADO" && bancoId) {
    // Se acredita el día del depósito, o el día de cobro si el cheque es diferido.
    if (fecha && fecha.slice(0, 10) > tx.ahora.slice(0, 10)) throw new ErrorNegocio("La fecha del depósito no puede ser futura.");
    const b = tx.must("bancos", bancoId);
    if (!b.activo) throw new ErrorNegocio(`${b.nombre} está dado de baja.`);
    tx.insert("movimientosBanco", { id: newId("mbc"), bancoId: b.id, razonSocialId: rcCheque?.razonSocialId, fecha: ch.fechaCobro > (fecha ?? tx.ahora) ? ch.fechaCobro : (fecha ?? tx.ahora), tipo: "DEPOSITO", signo: 1, importe: r2(ch.importe), concepto: `Depósito ${ch.tipo === "ECHEQ" ? "eCheq" : "cheque"} ${ch.banco} Nº ${ch.numero}`, referenciaTipo: "CHEQUE", referenciaId: ch.id, usuarioId: tx.usuarioId, ...tx.meta() });
  }
  tx.auditar("Cambió estado de cheque", "Cheque", id, `${ch.banco} Nº ${ch.numero} → ${estado}${bancoId ? ` · ${tx.find("bancos", bancoId)?.nombre ?? ""}` : ""}`);
}

export interface MovimientoCajaInput {
  cajaId: string;
  fecha: string;
  tipo: "INGRESO" | "EGRESO" | "APERTURA";
  moneda: Moneda;
  importe: number;
  /** Dólares: tipo de cambio cargado a mano ese día (para saber cuántos pesos son). */
  tipoCambio?: number;
  concepto: string;
  categoria?: string;
  observaciones?: string;
}

export interface AjusteSaldoBancoInput {
  /** Lo que tiene que quedar como saldo. */
  saldo: number;
  modo: "INICIAL" | "AJUSTE";
  motivo?: string;
}

export interface MovimientoBancoInput {
  bancoId: string;
  fecha: string;
  tipo: "INGRESO" | "EGRESO";
  importe: number;
  concepto: string;
  categoria?: string;
  razonSocialId?: string;
  observaciones?: string;
}

export interface TransferenciaTesoreriaInput {
  tipo: "TRANSFERENCIA" | "DEPOSITO" | "EXTRACCION";
  fecha: string;
  importe: number;
  origenBancoId?: string;
  destinoBancoId?: string;
  cajaId?: string;
  razonSocialId?: string;
  concepto?: string;
}

export interface ConciliacionInput {
  bancoId: string;
  archivoNombre: string;
  lineas: LineaExtracto[];
  /** Líneas (índice en el orden por fecha) a registrar en el sistema, con su categoría. */
  registrar: { indice: number; categoria?: string }[];
  toleranciaDias?: number;
  razonSocialId?: string;
  observaciones?: string;
}

export interface TransferenciaCajaInput {
  origenId: string;
  destinoId: string;
  fecha: string;
  moneda: Moneda;
  importe: number;
  tipo: "TRANSFERENCIA" | "PRESTAMO" | "DEVOLUCION_PRESTAMO";
  concepto?: string;
}

/** Cuentas corrientes: recibos (entrada de fondos), órdenes de pago (salida) y cartera de cheques. */
export function crearSliceFinanzas(set: SetFn, get: GetFn) {
  return {
    registrarCobranza: (data: CobranzaInput) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "ctacte.cobrar");
        const cob = registrarCobro(tx, data);
        return { cobranzaId: cob.id, numero: cob.numero };
      }),

    registrarPagoProveedor: (data: PagoInput) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "ctacte.pagar");
        const op = registrarOrdenPago(tx, data);
        return { pagoId: op.id, numero: op.numero };
      }),

    /**
     * Anula un recibo: las facturas imputadas vuelven a tener saldo, el saldo a favor que generó
     * se anula y sus cheques salen de cartera. El recibo queda visible como anulado.
     */
    anularCobranza: (id: string, motivo: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "ctacte.cobrar");
        // Si es una compensación, también se anula la orden de pago del otro lado.
        if (tx.must("cobranzas", id).medios.some((m) => m.medio === "COMPENSACION")) exigir(tx, "ctacte.pagar");
        anularRecibo(tx, id, motivo);
      }),

    /** Corrige un recibo cargado con error: mismo número, con los datos nuevos. */
    modificarCobranza: (id: string, data: CobranzaInput) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "ctacte.cobrar");
        const cob = modificarRecibo(tx, id, data);
        return { cobranzaId: cob.id, numero: cob.numero };
      }),

    /** Descuenta los pagos a cuenta / saldos a favor con un proveedor de sus facturas pendientes (más viejas primero). */
    aplicarSaldoAFavorProveedor: (proveedorId: string, circuito: Circuito) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "ctacte.pagar");
        const prov = tx.must("proveedores", proveedorId);
        const aplicado = imputarSaldosAFavorProveedor(tx, prov.id, circuito);
        if (aplicado < 0.01) throw new ErrorNegocio("No hay saldo a favor ni facturas pendientes para descontar en este circuito.");
        tx.auditar("Aplicó saldo a favor con proveedor", "Proveedor", prov.id, `${prov.razonSocial} · AC${circuito} · ${formatMoney(aplicado)}`);
        return aplicado;
      }),

    /** Aplica un pago a cuenta / saldo a favor a facturas pendientes. */
    aplicarSaldoAFavor: (creditoId: string, imputaciones: Imputacion[]) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "ctacte.cobrar");
        aplicarCredito(tx, creditoId, imputaciones);
      }),

    // ── Caja chica ──
    guardarCaja: (data: { nombre: string; descripcion?: string; sucursalId?: string; activa: boolean; moneda?: Moneda }, id?: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "caja.administrar");
        const nombre = data.nombre.trim();
        if (!nombre) throw new ErrorNegocio("Poné un nombre a la caja.");
        if (tx.get("cajas").some((c) => c.id !== id && c.nombre.toLowerCase() === nombre.toLowerCase())) throw new ErrorNegocio("Ya hay una caja con ese nombre.");
        if (id) {
          const c = tx.must("cajas", id);
          if (!data.activa && c.activa) {
            const conSaldo = (["ARS", "USD"] as Moneda[]).some((m) => Math.abs(saldoCaja(id, m, tx.get("movimientosCaja"))) > 0.009);
            if (conSaldo) throw new ErrorNegocio("La caja tiene saldo: pasalo a otra caja antes de desactivarla.");
          }
          // Pasar a una sola moneda: no puede quedarle saldo en la otra.
          const otra: Moneda | undefined = data.moneda === "USD" ? "ARS" : data.moneda === "ARS" ? "USD" : undefined;
          if (otra && data.moneda !== c.moneda && Math.abs(saldoCaja(id, otra, tx.get("movimientosCaja"))) > 0.009)
            throw new ErrorNegocio(`La caja tiene saldo en ${otra === "USD" ? "dólares" : "pesos"}: pasalo a otra caja antes de dejarla solo en ${data.moneda === "USD" ? "dólares" : "pesos"}.`);
          tx.patch("cajas", id, { ...data, moneda: data.moneda, nombre });
          tx.auditar("Editó caja", "Caja", id, nombre);
          return id;
        }
        const caja: Caja = { id: newId("caja"), ...data, nombre, orden: tx.get("cajas").length, ...tx.meta() };
        tx.insert("cajas", caja);
        tx.auditar("Creó caja", "Caja", caja.id, nombre);
        return caja.id;
      }),

    registrarMovimientoCaja: (data: MovimientoCajaInput) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "caja.operar");
        const caja = tx.must("cajas", data.cajaId);
        if (!caja.activa) throw new ErrorNegocio("La caja está desactivada.");
        if (!aceptaMoneda(caja, data.moneda)) throw new ErrorNegocio(`${caja.nombre} es una caja en ${caja.moneda === "USD" ? "dólares" : "pesos"}.`);
        const importe = r2(data.importe);
        if (!(importe > 0)) throw new ErrorNegocio("Ingresá un importe mayor a cero.");
        if (!data.concepto.trim()) throw new ErrorNegocio("Escribí el concepto (ej. Flete Gabriel).");
        const signo = data.tipo === "EGRESO" ? -1 : 1;
        if (signo === -1 && importe > saldoCaja(caja.id, data.moneda, tx.get("movimientosCaja")) + 0.009) throw new ErrorNegocio(`No hay ${data.moneda === "USD" ? "dólares" : "pesos"} suficientes en ${caja.nombre}.`);
        const mov: MovimientoCaja = { id: newId("mcj"), cajaId: caja.id, fecha: data.fecha, tipo: data.tipo, signo, moneda: data.moneda, importe, ...(data.moneda === "USD" && data.tipoCambio ? { tipoCambio: data.tipoCambio } : {}), concepto: data.concepto.trim(), categoria: data.categoria || undefined, referenciaTipo: "MANUAL", usuarioId: tx.usuarioId, observaciones: data.observaciones || undefined, ...tx.meta() };
        tx.insert("movimientosCaja", mov);
        tx.auditar(data.tipo === "EGRESO" ? "Registró egreso de caja" : "Registró ingreso de caja", "Caja", caja.id, `${caja.nombre} · ${mov.concepto} · ${data.moneda === "USD" ? `US$ ${importe}` : formatMoney(importe)}`);
        return mov.id;
      }),

    /** Transferencia, préstamo o devolución de préstamo entre dos cajas (dos movimientos unidos). */
    transferirEntreCajas: (data: TransferenciaCajaInput) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "caja.operar");
        if (data.origenId === data.destinoId) throw new ErrorNegocio("Elegí dos cajas distintas.");
        const o = tx.must("cajas", data.origenId);
        const d = tx.must("cajas", data.destinoId);
        for (const c of [o, d]) if (!aceptaMoneda(c, data.moneda)) throw new ErrorNegocio(`${c.nombre} es una caja en ${c.moneda === "USD" ? "dólares" : "pesos"}.`);
        if (!o.activa || !d.activa) throw new ErrorNegocio("Las dos cajas tienen que estar activas.");
        const importe = r2(data.importe);
        if (!(importe > 0)) throw new ErrorNegocio("Ingresá un importe mayor a cero.");
        if (importe > saldoCaja(o.id, data.moneda, tx.get("movimientosCaja")) + 0.009) throw new ErrorNegocio(`No hay saldo suficiente en ${o.nombre}.`);
        if (data.tipo === "DEVOLUCION_PRESTAMO") {
          const deuda = prestamosPendientes(tx.get("movimientosCaja")).find((p) => p.deudorId === o.id && p.acreedorId === d.id && p.moneda === data.moneda)?.saldo ?? 0;
          if (importe > deuda + 0.009) throw new ErrorNegocio(`${o.nombre} le debe ${data.moneda === "USD" ? `US$ ${deuda}` : formatMoney(deuda)} a ${d.nombre}.`);
        }
        const texto = data.tipo === "PRESTAMO" ? "Préstamo" : data.tipo === "DEVOLUCION_PRESTAMO" ? "Devolución de préstamo" : "Transferencia";
        const concepto = data.concepto?.trim() || texto;
        const grupoId = newId("grp");
        const base = { fecha: data.fecha, tipo: data.tipo, moneda: data.moneda, importe, grupoId, usuarioId: tx.usuarioId, referenciaTipo: "MANUAL" as const };
        tx.insert("movimientosCaja", { ...base, id: newId("mcj"), cajaId: o.id, signo: -1, cajaRelacionadaId: d.id, concepto: `${concepto} a ${d.nombre}`, ...tx.meta() });
        tx.insert("movimientosCaja", { ...base, id: newId("mcj"), cajaId: d.id, signo: 1, cajaRelacionadaId: o.id, concepto: `${concepto} de ${o.nombre}`, ...tx.meta() });
        tx.auditar(`Registró ${texto.toLowerCase()} entre cajas`, "Caja", o.id, `${o.nombre} → ${d.nombre} · ${data.moneda === "USD" ? `US$ ${importe}` : formatMoney(importe)}`);
        return grupoId;
      }),

    anularMovimientoCaja: (id: string, motivo: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "caja.operar");
        const m = tx.must("movimientosCaja", id);
        if (m.anulado) throw new ErrorNegocio("El movimiento ya está anulado.");
        if (!motivo.trim()) throw new ErrorNegocio("Indicá el motivo.");
        if (m.referenciaTipo === "RECIBO") throw new ErrorNegocio("Este ingreso es de un recibo: anulá el recibo y se corrige solo.");
        if (m.referenciaTipo === "ORDEN_PAGO") throw new ErrorNegocio("Este egreso es de una orden de pago: anulá la orden de pago y se corrige solo.");
        const grupo = m.grupoId ? tx.get("movimientosCaja").filter((x) => x.grupoId === m.grupoId) : [m];
        for (const x of grupo) tx.patch("movimientosCaja", x.id, { anulado: true, motivoAnulacion: motivo.trim() });
        tx.auditar("Anuló movimiento de caja", "Caja", m.cajaId, `${m.concepto} · ${motivo.trim()}`);
      }),

    /** Arqueo: compara lo contado con el saldo del sistema; opcionalmente ajusta la diferencia. */
    registrarArqueo: (data: { cajaId: string; moneda: Moneda; contado: number; billetes?: { denominacion: number; cantidad: number }[]; observaciones?: string; ajustar?: boolean }) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "caja.operar");
        const caja = tx.must("cajas", data.cajaId);
        const saldoSistema = saldoCaja(caja.id, data.moneda, tx.get("movimientosCaja"));
        const contado = r2(data.contado);
        const diferencia = r2(contado - saldoSistema);
        const a: ArqueoCaja = { id: newId("arq"), cajaId: caja.id, fecha: tx.ahora, moneda: data.moneda, saldoSistema, contado, diferencia, billetes: data.billetes?.filter((b) => b.cantidad > 0), usuarioId: tx.usuarioId, observaciones: data.observaciones || undefined, ...tx.meta() };
        tx.insert("arqueosCaja", a);
        if (data.ajustar && Math.abs(diferencia) > 0.009) {
          if (!puedeAjustar(tx)) throw new ErrorNegocio("Solo Dueño o Administración pueden ajustar la caja.");
          tx.insert("movimientosCaja", { id: newId("mcj"), cajaId: caja.id, fecha: tx.ahora, tipo: "AJUSTE", signo: diferencia > 0 ? 1 : -1, moneda: data.moneda, importe: Math.abs(diferencia), concepto: `Ajuste por arqueo (${diferencia > 0 ? "sobrante" : "faltante"})`, referenciaTipo: "ARQUEO", referenciaId: a.id, usuarioId: tx.usuarioId, ...tx.meta() });
        }
        tx.auditar("Hizo arqueo de caja", "Caja", caja.id, `${caja.nombre} · sistema ${formatMoney(saldoSistema)} · contado ${formatMoney(contado)} · diferencia ${formatMoney(diferencia)}`);
        return { arqueoId: a.id, diferencia };
      }),

    /** Anula una orden de pago: las facturas de compra vuelven a tener saldo y los cheques de terceros vuelven a cartera. */
    anularPagoProveedor: (id: string, motivo: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "ctacte.pagar");
        // Si es una compensación, anular el recibo del otro lado también exige poder cobrar.
        if (tx.must("pagosProveedores", id).medios.some((m) => m.medio === "COMPENSACION")) exigir(tx, "ctacte.cobrar");
        anularOrdenPagoTx(tx, id, motivo);
      }),

    /** Compensa la cuenta corriente de un cliente con la del mismo como proveedor (ver `compensarCuentasTx`). */
    compensarCuentas: (data: CompensacionInput) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "ctacte.cobrar");
        exigir(tx, "ctacte.pagar");
        return compensarCuentasTx(tx, data);
      }),

    /**
     * Saldo inicial de cuenta corriente (migración desde el sistema anterior): comprobante SALDO_INICIAL
     * sin ítems. Si el saldo es a favor del cliente / proveedor, queda como saldo a favor (negativo).
     */
    cargarSaldoInicial: (data: { tipo: "cliente" | "proveedor"; entidadId: string; importe: number; fecha: string; circuito: Circuito; aFavor?: boolean; vencimiento?: string; observaciones?: string }) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, data.tipo === "cliente" ? "ctacte.cobrar" : "ctacte.pagar");
        const importe = r2(data.importe);
        if (!(importe > 0)) throw new ErrorNegocio("Ingresá un importe mayor a cero.");
        const esCliente = data.tipo === "cliente";
        const ent = esCliente ? tx.must("clientes", data.entidadId) : tx.must("proveedores", data.entidadId);
        const sucursalId = esCliente ? (ent as { sucursalPreferidaId: string }).sucursalPreferidaId : tx.get("sucursales")[0]?.id;
        const numero = tx.numero("SI", data.circuito, sucursalId ? puntoVentaDe(tx, sucursalId) : "0001");
        const c: Comprobante = {
          id: newId("cmp"),
          tipo: data.aFavor ? "SALDO_A_FAVOR" : "SALDO_INICIAL",
          circuito: data.circuito,
          numero: data.aFavor ? `${numero} (a favor)` : numero,
          ...(esCliente ? { clienteId: ent.id } : { proveedorId: ent.id }),
          sucursalId,
          fecha: data.fecha,
          vencimiento: data.aFavor ? undefined : (data.vencimiento ?? data.fecha),
          subtotal: importe,
          iva: 0,
          total: importe,
          saldoPendiente: data.aFavor ? -importe : importe,
          estado: "PENDIENTE",
          observaciones: data.observaciones || "Saldo inicial (sistema anterior)",
          ...tx.meta(),
        };
        tx.insert("comprobantes", c);
        tx.auditar("Cargó saldo inicial", esCliente ? "Cliente" : "Proveedor", ent.id, `${c.numero} · ${ent.razonSocial} · ${data.aFavor ? "a favor " : ""}${formatMoney(importe)}`);
        return { comprobanteId: c.id, numero: c.numero };
      }),

    /** Cambia el estado de un cheque de terceros. Depositado en un banco propio: entra a ese banco; si después se rechaza, sale. */
    cambiarEstadoCheque: (id: string, estado: EstadoCheque, bancoId?: string, fecha?: string) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "ctacte.cobrar");
        cambiarEstadoChequeTx(tx, id, estado, bancoId, fecha);
      }),

    // ── Tesorería: bancos ──
    /** Movimiento de banco cargado a mano: gastos e impuestos bancarios, ingresos sin documento, ajustes. */
    registrarMovimientoBanco: (data: MovimientoBancoInput) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "caja.operar");
        const b = tx.must("bancos", data.bancoId);
        if (!b.activo) throw new ErrorNegocio(`${b.nombre} está dado de baja.`);
        const importe = r2(data.importe);
        if (!(importe > 0)) throw new ErrorNegocio("Ingresá un importe mayor a cero.");
        if (!data.concepto.trim()) throw new ErrorNegocio("Escribí el concepto (ej. Impuesto al cheque).");
        const mov: MovimientoBanco = { id: newId("mbc"), bancoId: b.id, razonSocialId: validarRazonSocial(tx, data.razonSocialId), fecha: data.fecha, tipo: data.tipo, signo: data.tipo === "EGRESO" ? -1 : 1, importe, concepto: data.concepto.trim(), categoria: data.categoria || undefined, referenciaTipo: "MANUAL", usuarioId: tx.usuarioId, observaciones: data.observaciones || undefined, ...tx.meta() };
        tx.insert("movimientosBanco", mov);
        tx.auditar(data.tipo === "EGRESO" ? "Registró egreso de banco" : "Registró ingreso de banco", "Banco", b.id, `${b.nombre} · ${mov.concepto} · ${formatMoney(importe)}`);
        return mov.id;
      }),

    /**
     * Modificar el saldo de un banco para que dé lo que hay de verdad en la cuenta.
     * - INICIAL: corrige el saldo inicial (primera carga o se cargó mal); no agrega movimientos.
     * - AJUSTE: deja un movimiento de hoy por la diferencia (se puede anular).
     */
    ajustarSaldoBanco: (bancoId: string, data: AjusteSaldoBancoInput) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "caja.administrar");
        const b = tx.must("bancos", bancoId);
        const movs = movimientosDeBanco({ cobranzas: tx.get("cobranzas"), pagosProveedores: tx.get("pagosProveedores"), cheques: tx.get("cheques"), movimientosBanco: tx.get("movimientosBanco"), clientes: tx.get("clientes"), proveedores: tx.get("proveedores"), prestamos: tx.get("prestamos") }, b.id, tx.ahora);
        const antes = saldoBanco(b, movs);
        const saldo = r2(data.saldo);
        const dif = r2(saldo - antes);
        if (Math.abs(dif) < 0.01) throw new ErrorNegocio(`${b.nombre} ya tiene ese saldo.`);
        const motivo = data.motivo?.trim();
        if (data.modo === "INICIAL") tx.patch("bancos", b.id, { saldoInicial: r2((b.saldoInicial || 0) + dif) });
        else {
          if (b.saldoInicialFecha && b.saldoInicialFecha > tx.ahora) throw new ErrorNegocio("El saldo inicial del banco tiene una fecha futura: corregí el saldo inicial.");
          tx.insert("movimientosBanco", { id: newId("mbc"), bancoId: b.id, fecha: tx.ahora, tipo: dif > 0 ? "INGRESO" : "EGRESO", signo: dif > 0 ? 1 : -1, importe: Math.abs(dif), concepto: `Ajuste de saldo${motivo ? ` · ${motivo}` : ""}`, categoria: "Ajuste de saldo", referenciaTipo: "MANUAL", usuarioId: tx.usuarioId, ...tx.meta() });
        }
        tx.auditar("Modificó saldo de banco", "Banco", b.id, [`${b.nombre} · ${formatMoney(antes)} → ${formatMoney(saldo)}`, data.modo === "INICIAL" ? "saldo inicial" : "ajuste", motivo].filter(Boolean).join(" · "));
        return { antes, saldo };
      }),

    /** Transferencia entre bancos, depósito de efectivo (caja → banco) o extracción (banco → caja). */
    transferenciaTesoreria: (data: TransferenciaTesoreriaInput) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "caja.operar");
        const importe = r2(data.importe);
        if (!(importe > 0)) throw new ErrorNegocio("Ingresá un importe mayor a cero.");
        const grupoId = newId("grp");
        const razonSocialId = validarRazonSocial(tx, data.razonSocialId);
        const banco = (id?: string) => {
          if (!id) throw new ErrorNegocio("Elegí el banco.");
          const b = tx.must("bancos", id);
          if (!b.activo) throw new ErrorNegocio(`${b.nombre} está dado de baja.`);
          return b;
        };
        const caja = () => {
          if (!data.cajaId) throw new ErrorNegocio("Elegí la caja.");
          const c = tx.must("cajas", data.cajaId);
          if (!c.activa) throw new ErrorNegocio(`La caja ${c.nombre} está desactivada.`);
          if (!aceptaMoneda(c, "ARS")) throw new ErrorNegocio(`${c.nombre} es una caja en dólares: el banco mueve pesos.`);
          return c;
        };
        const base = { fecha: data.fecha, importe, grupoId, razonSocialId, referenciaTipo: "MANUAL" as const, usuarioId: tx.usuarioId, observaciones: data.concepto?.trim() || undefined };
        let detalle = "";
        if (data.tipo === "TRANSFERENCIA") {
          const o = banco(data.origenBancoId);
          const d = banco(data.destinoBancoId);
          if (o.id === d.id) throw new ErrorNegocio("Elegí dos bancos distintos.");
          tx.insert("movimientosBanco", { ...base, id: newId("mbc"), bancoId: o.id, tipo: "TRANSFERENCIA", signo: -1, concepto: `Transferencia a ${d.nombre}`, ...tx.meta() });
          tx.insert("movimientosBanco", { ...base, id: newId("mbc"), bancoId: d.id, tipo: "TRANSFERENCIA", signo: 1, concepto: `Transferencia de ${o.nombre}`, ...tx.meta() });
          detalle = `${o.nombre} → ${d.nombre}`;
        } else if (data.tipo === "DEPOSITO") {
          const c = caja();
          const d = banco(data.destinoBancoId);
          if (importe > saldoCaja(c.id, "ARS", tx.get("movimientosCaja")) + 0.009) throw new ErrorNegocio(`No hay pesos suficientes en ${c.nombre}.`);
          tx.insert("movimientosCaja", { id: newId("mcj"), cajaId: c.id, fecha: data.fecha, tipo: "EGRESO", signo: -1, moneda: "ARS", importe, concepto: `Depósito en ${d.nombre}`, categoria: "Depósitos en banco", referenciaTipo: "BANCO", referenciaId: grupoId, grupoId, usuarioId: tx.usuarioId, ...tx.meta() });
          tx.insert("movimientosBanco", { ...base, id: newId("mbc"), bancoId: d.id, tipo: "DEPOSITO", signo: 1, concepto: `Depósito de efectivo (${c.nombre})`, cajaId: c.id, ...tx.meta() });
          detalle = `${c.nombre} → ${d.nombre}`;
        } else {
          const o = banco(data.origenBancoId);
          const c = caja();
          tx.insert("movimientosBanco", { ...base, id: newId("mbc"), bancoId: o.id, tipo: "EXTRACCION", signo: -1, concepto: `Extracción a ${c.nombre}`, cajaId: c.id, ...tx.meta() });
          tx.insert("movimientosCaja", { id: newId("mcj"), cajaId: c.id, fecha: data.fecha, tipo: "INGRESO", signo: 1, moneda: "ARS", importe, concepto: `Extracción de ${o.nombre}`, categoria: "Extracciones de banco", referenciaTipo: "BANCO", referenciaId: grupoId, grupoId, usuarioId: tx.usuarioId, ...tx.meta() });
          detalle = `${o.nombre} → ${c.nombre}`;
        }
        tx.auditar(data.tipo === "TRANSFERENCIA" ? "Transfirió entre bancos" : data.tipo === "DEPOSITO" ? "Depositó efectivo en banco" : "Extrajo efectivo del banco", "Banco", grupoId, `${detalle} · ${formatMoney(importe)}`);
        return grupoId;
      }),

    /** Anula un movimiento de banco cargado a mano (y su otra pata: la del otro banco o la de la caja). */
    anularMovimientoBanco: (id: string, motivo = "") =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "caja.operar");
        const m = tx.must("movimientosBanco", id);
        if (m.anulado) throw new ErrorNegocio("Ya está anulado.");
        if (m.referenciaTipo === "CHEQUE") throw new ErrorNegocio("Es el depósito de un cheque: cambiá el estado del cheque en la cartera.");
        if (m.referenciaTipo === "PRESTAMO") throw new ErrorNegocio("Es la acreditación de un préstamo: anulá el préstamo desde Préstamos.");
        if (m.referenciaTipo === "VENCIMIENTO") throw new ErrorNegocio("Es el pago de un vencimiento: anulá el pago desde el calendario de vencimientos.");
        const motivoTxt = motivo.trim() || "Anulado";
        const grupo = m.grupoId ? tx.get("movimientosBanco").filter((x) => x.grupoId === m.grupoId) : [m];
        for (const x of grupo) tx.patch("movimientosBanco", x.id, { anulado: true, motivoAnulacion: motivoTxt });
        if (m.grupoId) for (const c of tx.get("movimientosCaja")) if (c.grupoId === m.grupoId && !c.anulado) tx.patch("movimientosCaja", c.id, { anulado: true, motivoAnulacion: motivoTxt });
        tx.auditar("Anuló movimiento de banco", "Banco", m.bancoId, `${m.concepto} · ${formatMoney(m.importe)}${motivo.trim() ? ` · ${motivo.trim()}` : ""}`);
      }),

    /**
     * Guarda la conciliación de un extracto: cruza (en el servidor) las líneas con los movimientos
     * del banco y registra las que se eligieron (impuestos, comisiones, diferencias).
     */
    registrarConciliacion: (data: ConciliacionInput) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "caja.administrar");
        const b = tx.must("bancos", data.bancoId);
        if (!data.lineas.length) throw new ErrorNegocio("El extracto no tiene movimientos.");
        const movs = movimientosDeBanco({ cobranzas: tx.get("cobranzas"), pagosProveedores: tx.get("pagosProveedores"), cheques: tx.get("cheques"), movimientosBanco: tx.get("movimientosBanco"), clientes: tx.get("clientes"), proveedores: tx.get("proveedores"), prestamos: tx.get("prestamos") }, b.id, tx.ahora);
        const r = conciliar(data.lineas, movs, { toleranciaDias: data.toleranciaDias });
        const sugeridos = new Map(ajustesSugeridos(r).map((a) => [a.indice, a]));
        const concId = newId("conc");
        const lineas = r.lineas.map((l) => ({ fecha: l.fecha, descripcion: l.descripcion, importe: l.importe, estado: l.estado, movimientoClave: l.movimientoClave, diferencia: l.diferencia, registradoId: undefined as string | undefined }));
        let registrados = 0;
        for (const reg of data.registrar) {
          const sug = sugeridos.get(reg.indice);
          if (!sug) continue;
          const mov: MovimientoBanco = { id: newId("mbc"), bancoId: b.id, razonSocialId: validarRazonSocial(tx, data.razonSocialId), fecha: r.lineas[reg.indice].fecha, tipo: "AJUSTE", signo: sug.importe < 0 ? -1 : 1, importe: r2(Math.abs(sug.importe)), concepto: sug.concepto.slice(0, 200), categoria: reg.categoria || sug.categoria, referenciaTipo: "CONCILIACION", referenciaId: concId, usuarioId: tx.usuarioId, ...tx.meta() };
          tx.insert("movimientosBanco", mov);
          lineas[reg.indice].registradoId = mov.id;
          registrados++;
        }
        const conc: ConciliacionBancaria = {
          id: concId,
          bancoId: b.id,
          desde: r.desde,
          hasta: r.hasta,
          archivoNombre: data.archivoNombre.slice(0, 200),
          lineas: lineas.map((l) => Object.fromEntries(Object.entries(l).filter(([, v]) => v !== undefined)) as typeof l),
          sinExtracto: r.sinExtracto.map((m) => ({ clave: m.clave, fecha: m.fecha, concepto: m.concepto, importe: r2(m.signo * m.importe) })),
          totalExtracto: r.totalExtracto,
          totalSistema: r2(r.totalSistema + lineas.reduce((a, l, i) => a + (l.registradoId ? (sugeridos.get(i)?.importe ?? 0) : 0), 0)),
          usuarioId: tx.usuarioId,
          fecha: tx.ahora,
          observaciones: data.observaciones?.trim() || undefined,
          ...tx.meta(),
        };
        tx.insert("conciliaciones", conc);
        const ok = r.lineas.filter((l) => l.estado === "OK").length;
        tx.auditar("Concilió extracto bancario", "Banco", b.id, `${b.nombre} · ${data.archivoNombre} · ${ok} de ${r.lineas.length} coinciden${registrados ? ` · ${registrados} registrados` : ""}`);
        return { id: concId, coinciden: ok, diferencias: r.lineas.filter((l) => l.estado === "DIFERENCIA").length, soloBanco: r.lineas.filter((l) => l.estado === "SOLO_BANCO").length, registrados };
      }),
  };
}
