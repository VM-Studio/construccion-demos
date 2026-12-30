/**
 * Lista de pagos (lo que debemos) y lista de cobros (lo que nos deben), armadas solas con lo que ya
 * está en el sistema. Marcar pagado / cobrado registra el documento de siempre (orden de pago,
 * recibo, depósito del cheque o pago del vencimiento), así que la cuenta corriente, los bancos, las
 * cajas, la posición financiera y la conciliación quedan iguales que si se hubiera cargado a mano.
 *
 * Pagos pendientes:
 * - facturas de proveedores con saldo (se pagan con una orden de pago);
 * - pagos programados del calendario (alquiler, sueldos, VEP…);
 * - cheques y eCheqs propios y cuotas de préstamos: el banco los debita solo (se muestran para saber
 *   qué sale, no se marcan).
 * Cobros pendientes:
 * - facturas, notas de débito (cheques rechazados) y saldos iniciales de clientes con saldo (se cobran
 *   con un recibo);
 * - cheques y eCheqs de terceros en cartera (se depositan en un banco).
 * Funciones puras.
 */
import { round2 as r2 } from "@/lib/redondeo";
import type { Banco, Caja, Cheque, Circuito, Comprobante, EstadoInicial, MedioCobro, Prestamo, Vencimiento } from "./types";
import { esComprobanteDeuda } from "./cuentasCorrientes";
import { calendarioVencimientos } from "./vencimientos";

/** Día local (AAAA-MM-DD) de una fecha ISO. */
const diaLocal = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const diasEntre = (desde: string, hasta: string) => Math.round((Date.parse(`${hasta}T12:00:00`) - Date.parse(`${desde}T12:00:00`)) / 86_400_000);

/** VENCIDO: ya pasó la fecha · HOY · SEMANA: en los próximos 7 días · MAS_ADELANTE. */
export type Plazo = "VENCIDO" | "HOY" | "SEMANA" | "MAS_ADELANTE";
export const PLAZO_LABEL: Record<Plazo, string> = { VENCIDO: "Vencido", HOY: "Vence hoy", SEMANA: "Próximos 7 días", MAS_ADELANTE: "Más adelante" };

export function plazoDe(fecha: string, hoy: string): { plazo: Plazo; dias: number } {
  const dias = diasEntre(diaLocal(hoy), diaLocal(fecha));
  return { plazo: dias < 0 ? "VENCIDO" : dias === 0 ? "HOY" : dias <= 7 ? "SEMANA" : "MAS_ADELANTE", dias };
}

// ───────────────────────── Pagos ─────────────────────────

export type TipoPago = "FACTURA_PROVEEDOR" | "PROGRAMADO" | "CHEQUE_PROPIO" | "CUOTA_PRESTAMO";
export const TIPO_PAGO_LABEL: Record<TipoPago, string> = {
  FACTURA_PROVEEDOR: "Factura de proveedor",
  PROGRAMADO: "Pago programado",
  CHEQUE_PROPIO: "Cheque / eCheq propio",
  CUOTA_PRESTAMO: "Cuota de préstamo",
};

export interface PagoPendiente {
  clave: string;
  tipo: TipoPago;
  /** Fecha de vencimiento (o de débito). */
  fecha: string;
  plazo: Plazo;
  /** Días: negativo = días de atraso. */
  dias: number;
  /** A quién se le paga (proveedor, concepto). */
  concepto: string;
  detalle: string;
  /** Lo que falta pagar. */
  importe: number;
  /** Total del documento (facturas con pagos parciales). */
  total: number;
  /** Banco sugerido (programado con banco, cheque propio, préstamo). */
  bancoId?: string;
  /** Efectivo, VEP… */
  medio?: string;
  razonSocialId?: string;
  proveedorId?: string;
  circuito?: Circuito;
  /** Factura de compra (FACTURA_PROVEEDOR) o vencimiento (PROGRAMADO). */
  refId: string;
  /** Lo debita el banco solo: no se marca. */
  automatico: boolean;
  /** Pago programado en efectivo. */
  efectivo?: boolean;
  href: string;
}

export interface Destino {
  /** Banco, caja, cheque… legible. */
  cuenta: string;
  bancoId?: string;
  cajaId?: string;
  moneda?: "ARS" | "USD";
  importe: number;
  importeME?: number;
}

export type TipoPagoHecho = "ORDEN_PAGO" | "PROGRAMADO" | "CHEQUE_PROPIO" | "CUOTA_PRESTAMO";

export interface PagoHecho {
  clave: string;
  tipo: TipoPagoHecho;
  fecha: string;
  concepto: string;
  detalle: string;
  importe: number;
  destinos: Destino[];
  razonSocialId?: string;
  proveedorId?: string;
  /** Orden de pago o vencimiento (para deshacer). */
  refId: string;
  /** Se puede deshacer desde la lista (anular la OP / el pago del vencimiento). */
  deshacer?: "ORDEN_PAGO" | "VENCIMIENTO";
  href: string;
}

type DatosPagos = Pick<EstadoInicial, "pagosProveedores" | "proveedores" | "comprobantes" | "cheques"> & { prestamos?: Prestamo[]; vencimientos?: Vencimiento[]; bancos?: Banco[]; cajas?: Caja[] };

/** Destinos (de dónde salió / adónde entró la plata) de los medios de un recibo u orden de pago. */
export function destinosDeMedios(medios: MedioCobro[], bancos: Banco[] = [], cajas: Caja[] = [], salida = false): Destino[] {
  const banco = (id?: string) => bancos.find((b) => b.id === id)?.nombre;
  const caja = (id?: string) => cajas.find((c) => c.id === id)?.nombre;
  return medios.map((m) => {
    if (m.medio === "EFECTIVO") {
      const usd = m.moneda === "USD";
      const vuelto = m.importe < 0;
      return { cuenta: `${caja(m.cajaId) ?? "Caja"} · ${vuelto ? "vuelto en " : ""}${usd ? "dólares" : "efectivo"}`, cajaId: m.cajaId, moneda: usd ? "USD" : "ARS", importe: r2(m.importe), ...(usd ? { importeME: vuelto ? -(m.importeME ?? 0) : m.importeME } : {}) };
    }
    if (m.medio === "COMISION") return { cuenta: "Comisión / retención", importe: r2(m.importe) };
    if (m.medio === "COMPENSACION") return { cuenta: `Compensación de cuentas${m.referencia ? ` · ${m.referencia}` : ""}`, importe: r2(m.importe) };
    if (m.medio === "CHEQUE" || m.medio === "ECHEQ") {
      const tipo = m.medio === "ECHEQ" ? "eCheq" : "Cheque";
      if (salida && !m.chequeId) return { cuenta: `${tipo} propio${banco(m.bancoId) ? ` · ${banco(m.bancoId)}` : ""}${m.numeroCheque ? ` Nº ${m.numeroCheque}` : ""}`, bancoId: m.bancoId, importe: r2(m.importe) };
      return { cuenta: `${tipo} de terceros${m.numeroCheque ? ` Nº ${m.numeroCheque}` : ""}`, importe: r2(m.importe) };
    }
    return { cuenta: banco(m.bancoId) ?? (m.medio === "TARJETA" ? "Tarjeta" : m.medio === "MERCADOPAGO" ? "Mercado Pago" : "Transferencia (sin banco)"), bancoId: m.bancoId, importe: r2(m.importe) };
  });
}

export function listaPagos(db: DatosPagos, hoy: string = new Date().toISOString()): { pendientes: PagoPendiente[]; pagados: PagoHecho[] } {
  const prov = (id?: string) => db.proveedores.find((p) => p.id === id)?.razonSocial ?? "";
  const comp = new Map(db.comprobantes.map((c) => [c.id, c]));
  const pendientes: PagoPendiente[] = [];
  for (const it of calendarioVencimientos(db, hoy)) {
    if (it.estado === "PAGADO") continue;
    const { plazo, dias } = plazoDe(it.fecha, hoy);
    if (it.tipo === "FACTURA_PROVEEDOR") {
      const c = comp.get(it.clave.slice(3))!;
      pendientes.push({ clave: it.clave, tipo: it.tipo, fecha: it.fecha, plazo, dias, concepto: it.concepto, detalle: c.numero, importe: it.importe, total: r2(c.total), razonSocialId: c.razonSocialId, proveedorId: c.proveedorId, circuito: c.circuito, refId: c.id, automatico: false, href: it.href });
    } else if (it.tipo === "PROGRAMADO") {
      const v = db.vencimientos?.find((x) => x.id === it.vencimientoId);
      pendientes.push({ clave: it.clave, tipo: it.tipo, fecha: it.fecha, plazo, dias, concepto: it.concepto, detalle: [it.categoria, it.numeroCheque ? `Ch. ${it.numeroCheque}` : ""].filter(Boolean).join(" · "), importe: it.importe, total: it.importe, bancoId: it.bancoId ?? v?.bancoId, medio: it.medio, razonSocialId: it.razonSocialId, refId: it.vencimientoId!, automatico: false, efectivo: v?.medio === "EFECTIVO", href: it.href });
    } else {
      pendientes.push({ clave: it.clave, tipo: it.tipo, fecha: it.fecha, plazo, dias, concepto: it.concepto, detalle: it.detalle ?? "", importe: it.importe, total: it.importe, bancoId: it.bancoId, medio: it.medio, razonSocialId: it.razonSocialId, proveedorId: it.proveedorId, refId: it.clave, automatico: true, href: it.href });
    }
  }

  const pagados: PagoHecho[] = [];
  for (const op of db.pagosProveedores) {
    if (op.anulado) continue;
    const facturas = op.imputaciones.map((i) => comp.get(i.comprobanteId)?.numero).filter(Boolean);
    pagados.push({ clave: `OP:${op.id}`, tipo: "ORDEN_PAGO", fecha: op.fecha, concepto: prov(op.proveedorId), detalle: `${op.numero}${facturas.length ? ` · ${facturas.join(", ")}` : ""}${op.saldoAFavor ? " · a cuenta" : ""}`, importe: r2(op.total), destinos: destinosDeMedios(op.medios, db.bancos, db.cajas, true), razonSocialId: op.razonSocialId, proveedorId: op.proveedorId, refId: op.id, deshacer: "ORDEN_PAGO", href: `/compras/ordenes-pago?id=${op.id}` });
  }
  for (const v of db.vencimientos ?? []) {
    if (v.estado !== "PAGADO") continue;
    const cuenta = v.movimientoCajaId ? `${db.cajas?.find((c) => c.id === v.cajaId)?.nombre ?? "Caja"} · efectivo` : (db.bancos?.find((b) => b.id === v.bancoId)?.nombre ?? "Banco");
    pagados.push({ clave: `VN:${v.id}`, tipo: "PROGRAMADO", fecha: v.pagadoEn ?? v.fecha, concepto: v.concepto, detalle: v.categoria, importe: r2(v.importePagado ?? v.importe), destinos: [{ cuenta, bancoId: v.movimientoBancoId ? v.bancoId : undefined, cajaId: v.movimientoCajaId ? v.cajaId : undefined, importe: r2(v.importePagado ?? v.importe) }], razonSocialId: v.razonSocialId, refId: v.id, deshacer: "VENCIMIENTO", href: `/tesoreria/vencimientos?id=${v.id}` });
  }
  // Débitos automáticos ya hechos (cuotas y cheques propios cobrados).
  for (const it of calendarioVencimientos(db, hoy, { facturasProveedor: false })) {
    if (it.estado !== "PAGADO" || (it.tipo !== "CHEQUE_PROPIO" && it.tipo !== "CUOTA_PRESTAMO")) continue;
    pagados.push({ clave: it.clave, tipo: it.tipo, fecha: it.fecha, concepto: it.concepto, detalle: `${it.detalle ?? ""}${it.numeroCheque ? ` · Nº ${it.numeroCheque}` : ""} · débito automático`, importe: it.importe, destinos: [{ cuenta: db.bancos?.find((b) => b.id === it.bancoId)?.nombre ?? "Banco", bancoId: it.bancoId, importe: it.importe }], razonSocialId: it.razonSocialId, proveedorId: it.proveedorId, refId: it.clave, href: it.href });
  }
  pendientes.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.concepto.localeCompare(b.concepto));
  pagados.sort((a, b) => b.fecha.localeCompare(a.fecha) || a.clave.localeCompare(b.clave));
  return { pendientes, pagados };
}

// ───────────────────────── Cobros ─────────────────────────

export type TipoCobro = "FACTURA" | "NOTA_DEBITO" | "SALDO_INICIAL" | "CHEQUE" | "ECHEQ";
export const TIPO_COBRO_LABEL: Record<TipoCobro, string> = {
  FACTURA: "Factura / venta en cuenta corriente",
  NOTA_DEBITO: "Nota de débito",
  SALDO_INICIAL: "Saldo inicial",
  CHEQUE: "Cheque a depositar",
  ECHEQ: "eCheq a depositar",
};

export interface CobroPendiente {
  clave: string;
  tipo: TipoCobro;
  /** Vencimiento de la factura o fecha de cobro del cheque. */
  fecha: string;
  plazo: Plazo;
  dias: number;
  /** Cliente. */
  concepto: string;
  detalle: string;
  importe: number;
  total: number;
  clienteId: string;
  razonSocialId?: string;
  circuito?: Circuito;
  /** Comprobante o cheque. */
  refId: string;
  /** Cheque diferido que todavía no se puede depositar. */
  diferido?: boolean;
  href: string;
}

export type TipoCobroHecho = "RECIBO" | "DEPOSITO_CHEQUE";

export interface CobroHecho {
  clave: string;
  tipo: TipoCobroHecho;
  fecha: string;
  concepto: string;
  detalle: string;
  importe: number;
  destinos: Destino[];
  clienteId: string;
  razonSocialId?: string;
  refId: string;
  deshacer?: "RECIBO" | "CHEQUE";
  href: string;
}

type DatosCobros = Pick<EstadoInicial, "comprobantes" | "clientes" | "cheques" | "cobranzas" | "movimientosBanco"> & { bancos?: Banco[]; cajas?: Caja[] };

export function listaCobros(db: DatosCobros, hoy: string = new Date().toISOString()): { pendientes: CobroPendiente[]; cobrados: CobroHecho[] } {
  const cli = (id: string) => {
    const c = db.clientes.find((x) => x.id === id);
    return c ? (c.nombreFantasia || c.razonSocial) : "";
  };
  const pendientes: CobroPendiente[] = [];
  for (const c of db.comprobantes as Comprobante[]) {
    if (!c.clienteId || c.estado === "ANULADO" || !esComprobanteDeuda(c) || c.saldoPendiente <= 0.009) continue;
    const fecha = c.vencimiento ?? c.fecha;
    const { plazo, dias } = plazoDe(fecha, hoy);
    const tipo: TipoCobro = c.tipo === "NOTA_DEBITO" ? "NOTA_DEBITO" : c.tipo === "SALDO_INICIAL" ? "SALDO_INICIAL" : "FACTURA";
    pendientes.push({
      clave: `CB:${c.id}`,
      tipo,
      fecha,
      plazo,
      dias,
      concepto: cli(c.clienteId),
      detalle: `${c.numero}${c.acopioId ? " · acopio" : ""}${c.saldoPendiente < c.total - 0.009 ? " · saldo" : ""}`,
      importe: r2(c.saldoPendiente),
      total: r2(c.total),
      clienteId: c.clienteId,
      razonSocialId: c.razonSocialId,
      circuito: c.circuito,
      refId: c.id,
      href: `/ventas/comprobantes?id=${c.id}`,
    });
  }
  const recibo = new Map(db.cobranzas.map((r) => [r.id, r]));
  for (const ch of db.cheques) {
    if (ch.estado !== "EN_CARTERA") continue;
    const { plazo, dias } = plazoDe(ch.fechaCobro, hoy);
    const rc = recibo.get(ch.cobranzaId);
    pendientes.push({
      clave: `CH:${ch.id}`,
      tipo: ch.tipo === "ECHEQ" ? "ECHEQ" : "CHEQUE",
      fecha: ch.fechaCobro,
      plazo,
      dias,
      concepto: cli(ch.clienteId),
      detalle: `${ch.banco} Nº ${ch.numero}${rc ? ` · ${rc.numero}` : ""}`,
      importe: r2(ch.importe),
      total: r2(ch.importe),
      clienteId: ch.clienteId,
      razonSocialId: rc?.razonSocialId,
      circuito: rc?.circuito,
      refId: ch.id,
      diferido: dias > 0,
      href: `/cuentas-corrientes/cheques?id=${ch.id}`,
    });
  }

  const cobrados: CobroHecho[] = [];
  const comp = new Map(db.comprobantes.map((c) => [c.id, c]));
  for (const rc of db.cobranzas) {
    if (rc.anulado) continue;
    const imputado = rc.imputaciones.map((i) => comp.get(i.comprobanteId)?.numero).filter(Boolean);
    cobrados.push({ clave: `RC:${rc.id}`, tipo: "RECIBO", fecha: rc.fecha, concepto: cli(rc.clienteId), detalle: `${rc.numero}${imputado.length ? ` · ${imputado.join(", ")}` : rc.saldoAFavor ? " · a cuenta" : ""}`, importe: r2(rc.total), destinos: destinosDeMedios(rc.medios, db.bancos, db.cajas), clienteId: rc.clienteId, razonSocialId: rc.razonSocialId, refId: rc.id, deshacer: "RECIBO", href: `/ventas/recibos?id=${rc.id}` });
  }
  for (const ch of db.cheques) {
    if (ch.estado !== "DEPOSITADO") continue;
    const dep = db.movimientosBanco.find((m) => m.referenciaTipo === "CHEQUE" && m.referenciaId === ch.id && !m.anulado);
    const banco = db.bancos?.find((b) => b.id === dep?.bancoId);
    cobrados.push({ clave: `DP:${ch.id}`, tipo: "DEPOSITO_CHEQUE", fecha: dep?.fecha ?? ch.fechaCobro, concepto: cli(ch.clienteId), detalle: `${ch.tipo === "ECHEQ" ? "eCheq" : "Cheque"} ${ch.banco} Nº ${ch.numero} · depositado`, importe: r2(ch.importe), destinos: [{ cuenta: banco?.nombre ?? "Depositado (sin banco)", bancoId: banco?.id, importe: r2(ch.importe) }], clienteId: ch.clienteId, razonSocialId: recibo.get(ch.cobranzaId)?.razonSocialId, refId: ch.id, deshacer: "CHEQUE", href: `/cuentas-corrientes/cheques?id=${ch.id}` });
  }
  pendientes.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.concepto.localeCompare(b.concepto));
  cobrados.sort((a, b) => b.fecha.localeCompare(a.fecha) || a.clave.localeCompare(b.clave));
  return { pendientes, cobrados };
}

/** Totales por plazo (vencido, hoy, 7 días, más adelante). */
export function totalesPorPlazo(items: { plazo: Plazo; importe: number }[]): Record<Plazo | "TOTAL", { importe: number; cantidad: number }> {
  const out = { VENCIDO: { importe: 0, cantidad: 0 }, HOY: { importe: 0, cantidad: 0 }, SEMANA: { importe: 0, cantidad: 0 }, MAS_ADELANTE: { importe: 0, cantidad: 0 }, TOTAL: { importe: 0, cantidad: 0 } };
  for (const i of items) {
    out[i.plazo].importe = r2(out[i.plazo].importe + i.importe);
    out[i.plazo].cantidad++;
    out.TOTAL.importe = r2(out.TOTAL.importe + i.importe);
    out.TOTAL.cantidad++;
  }
  return out;
}

type Hecho = Pick<PagoHecho | CobroHecho, "clave" | "importe" | "destinos">;

/**
 * Total de una lista de pagos o cobros hechos sin contar dos veces la misma plata: el débito de un
 * cheque propio ya está en su orden de pago y el depósito de un cheque en su recibo (si ese documento
 * también está en la lista). Con `bancoId`, solo lo que pasó por ese banco.
 */
export function totalHechos(hechos: Hecho[], cheques: Pick<Cheque, "id" | "cobranzaId">[], bancoId?: string): number {
  const claves = new Set(hechos.map((h) => h.clave));
  const recibo = new Map(cheques.map((c) => [c.id, c.cobranzaId]));
  return r2(
    hechos.reduce((a, h) => {
      if (h.clave.startsWith("CH:") && claves.has(`OP:${h.clave.split(":")[1]}`)) return a;
      if (!bancoId && h.clave.startsWith("DP:") && claves.has(`RC:${recibo.get(h.clave.slice(3))}`)) return a;
      return a + (bancoId ? h.destinos.filter((d) => d.bancoId === bancoId).reduce((s, d) => s + d.importe, 0) : h.importe);
    }, 0),
  );
}
