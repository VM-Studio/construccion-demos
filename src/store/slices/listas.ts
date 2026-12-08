/**
 * Lista de pagos y lista de cobros: marcar pagado / cobrado varios ítems de una vez, eligiendo la
 * fecha y la cuenta (banco, o efectivo en pesos o dólares de una caja). Cada ítem registra el
 * documento de siempre, en una sola transacción:
 * - facturas de proveedores → una orden de pago por proveedor (y razón social / circuito);
 * - pagos programados → pago del vencimiento (egreso del banco o de la caja);
 * - facturas y notas de débito de clientes → un recibo por cliente; la comisión o retención del banco
 *   (lo que no llegó a la cuenta) va como medio COMISION: cancela la deuda sin entrar plata;
 * - cheques y eCheqs de terceros → depositados en el banco elegido.
 */
import type { Circuito, Comprobante, MedioCobro, Moneda } from "@/domain/types";
import { aceptaMoneda, saldoCaja } from "@/domain/caja";
import { formatMoney } from "@/lib/format";
import { ErrorNegocio, ejecutar, exigir, r2 } from "../helpers";
import type { Tx } from "../tx";
import type { GetFn, SetFn } from "../types";
import { cambiarEstadoChequeTx, registrarCobro, registrarOrdenPago } from "./finanzas";
import { pagarVencimientoTx } from "./tesoreria";

export interface DestinoListaInput {
  tipo: "BANCO" | "EFECTIVO";
  bancoId?: string;
  cajaId?: string;
  moneda?: Moneda;
  /** Dólares: cuántos se pagaron / recibieron y a qué tipo de cambio. */
  importeME?: number;
  tipoCambio?: number;
}

export interface PagoListaInput {
  fecha: string;
  destino: DestinoListaInput;
  items: { tipo: "FACTURA_PROVEEDOR" | "PROGRAMADO"; id: string; importe: number }[];
  /** Nº de transferencia u operación. */
  referencia?: string;
  observaciones?: string;
}

export interface CobroListaInput {
  fecha: string;
  destino: DestinoListaInput;
  items: { tipo: "COMPROBANTE" | "CHEQUE"; id: string; importe: number; comision?: number }[];
  referencia?: string;
  observaciones?: string;
}

const hoyDia = (tx: Tx) => tx.ahora.slice(0, 10);

function validarDestino(tx: Tx, d: DestinoListaInput, fecha: string) {
  if (fecha.slice(0, 10) > hoyDia(tx)) throw new ErrorNegocio("La fecha no puede ser futura.");
  if (d.tipo === "BANCO") {
    if (!d.bancoId) throw new ErrorNegocio("Elegí el banco.");
    const b = tx.must("bancos", d.bancoId);
    if (!b.activo) throw new ErrorNegocio(`${b.nombre} está dado de baja.`);
    return { usd: false };
  }
  if (!d.cajaId) throw new ErrorNegocio("Elegí la caja.");
  const c = tx.must("cajas", d.cajaId);
  const usd = d.moneda === "USD";
  if (!c.activa) throw new ErrorNegocio(`La caja ${c.nombre} está desactivada.`);
  if (!aceptaMoneda(c, usd ? "USD" : "ARS")) throw new ErrorNegocio(`${c.nombre} es una caja en ${c.moneda === "USD" ? "dólares" : "pesos"}.`);
  if (usd) {
    if (!(d.importeME && d.importeME > 0)) throw new ErrorNegocio("Cargá cuántos dólares.");
    if (!(d.tipoCambio && d.tipoCambio > 0)) throw new ErrorNegocio("Cargá el tipo de cambio del día.");
  }
  return { usd };
}

/** Medio de pago/cobro del destino por un importe en pesos (con dólares: los dólares del destino). */
function medioDe(d: DestinoListaInput, importe: number, referencia?: string): MedioCobro {
  if (d.tipo === "BANCO") return { medio: "TRANSFERENCIA", importe: r2(importe), bancoId: d.bancoId, ...(referencia ? { referencia } : {}) };
  if (d.moneda === "USD") return { medio: "EFECTIVO", importe: r2(d.importeME! * d.tipoCambio!), moneda: "USD", importeME: r2(d.importeME!), tipoCambio: d.tipoCambio, cajaId: d.cajaId };
  return { medio: "EFECTIVO", importe: r2(importe), cajaId: d.cajaId };
}

/**
 * Dólares → pesos imputados en orden a las deudas, hasta su saldo. Si los dólares cubren la deuda
 * con una diferencia menor a un centavo de dólar (redondeo), se cancela exacta y se usa el tipo de
 * cambio efectivo, para no dejar unos pesos de más o de menos.
 */
function imputarDolares(saldos: { id: string; saldo: number }[], usd: number, tc: number) {
  const pesos = r2(usd * tc);
  const deuda = r2(saldos.reduce((a, s) => a + s.saldo, 0));
  const exacto = Math.abs(pesos - deuda) <= r2(tc * 0.01) + 0.005;
  const aImputar = exacto ? deuda : Math.min(pesos, deuda);
  let resto = aImputar;
  const imputaciones = saldos.map((s) => {
    const imp = r2(Math.min(resto, s.saldo));
    resto = r2(resto - imp);
    return { comprobanteId: s.id, importe: imp };
  });
  return { imputaciones, tipoCambio: exacto ? deuda / usd : tc, pesos: exacto ? deuda : pesos, sobra: exacto ? 0 : r2(pesos - deuda) };
}

/** Agrupa por cuenta (proveedor / cliente), circuito y razón social: un documento por grupo. */
function agrupar<T extends { c: Comprobante }>(items: T[], cuenta: (c: Comprobante) => string) {
  const grupos = new Map<string, T[]>();
  for (const it of items) {
    const k = `${cuenta(it.c)}|${it.c.circuito}|${it.c.razonSocialId ?? ""}`;
    grupos.set(k, [...(grupos.get(k) ?? []), it]);
  }
  return [...grupos.values()];
}

export function crearSliceListas(set: SetFn, get: GetFn) {
  return {
    /** Marca pagados ítems de la lista de pagos (facturas de proveedores y pagos programados). */
    pagarDesdeLista: (data: PagoListaInput) =>
      ejecutar(get, set, (tx) => {
        if (!data.items.length) throw new ErrorNegocio("Elegí al menos un pago.");
        const { usd } = validarDestino(tx, data.destino, data.fecha);
        const facturas = data.items.filter((i) => i.tipo === "FACTURA_PROVEEDOR").map((i) => ({ ...i, c: tx.must("comprobantes", i.id) }));
        const programados = data.items.filter((i) => i.tipo === "PROGRAMADO");
        if (facturas.length) exigir(tx, "ctacte.pagar");
        if (programados.length) exigir(tx, "caja.operar");
        if (new Set(data.items.map((i) => i.id)).size !== data.items.length) throw new ErrorNegocio("Hay un pago repetido.");
        for (const f of facturas) {
          if (!f.c.proveedorId || f.c.estado === "ANULADO") throw new ErrorNegocio(`${f.c.numero} no es una factura de proveedor pendiente.`);
          if (f.c.saldoPendiente <= 0.009) throw new ErrorNegocio(`${f.c.numero} ya está pagada.`);
        }
        const grupos = agrupar(facturas, (c) => c.proveedorId!);
        if (usd && grupos.length + programados.length !== 1) throw new ErrorNegocio("Para pagar en dólares elegí un solo proveedor o un solo pago programado.");
        // Efectivo: que alcance para todo antes de registrar nada.
        if (data.destino.tipo === "EFECTIVO") {
          const sale = usd ? r2(data.destino.importeME!) : r2(data.items.reduce((a, i) => a + i.importe, 0));
          const caja = tx.must("cajas", data.destino.cajaId!);
          if (sale > saldoCaja(caja.id, usd ? "USD" : "ARS", tx.get("movimientosCaja")) + 0.009) throw new ErrorNegocio(`No hay ${usd ? "dólares" : "pesos"} suficientes en ${caja.nombre}.`);
        }
        const numeros: string[] = [];
        for (const g of grupos) {
          let imputaciones: { comprobanteId: string; importe: number }[];
          let medio: MedioCobro;
          if (usd) {
            // Los pesos equivalentes se imputan a las facturas en orden, hasta su saldo.
            const u = imputarDolares(g.map((i) => ({ id: i.c.id, saldo: r2(i.c.saldoPendiente) })), data.destino.importeME!, data.destino.tipoCambio!);
            if (u.sobra > 0.01) throw new ErrorNegocio(`Los dólares (${formatMoney(u.pesos)}) superan lo que se debe: ${formatMoney(r2(u.pesos - u.sobra))}.`);
            imputaciones = u.imputaciones;
            medio = { ...medioDe(data.destino, 0), tipoCambio: u.tipoCambio, importe: u.pesos };
          } else {
            imputaciones = g.map((i) => {
              const imp = r2(i.importe);
              if (!(imp > 0)) throw new ErrorNegocio(`Ingresá el importe a pagar de ${i.c.numero}.`);
              if (imp > i.c.saldoPendiente + 0.01) throw new ErrorNegocio(`El importe supera el saldo de ${i.c.numero} (${formatMoney(i.c.saldoPendiente)}).`);
              return { comprobanteId: i.c.id, importe: imp };
            });
            medio = medioDe(data.destino, r2(imputaciones.reduce((a, i) => a + i.importe, 0)), data.referencia?.trim() || undefined);
          }
          const op = registrarOrdenPago(tx, {
            proveedorId: g[0].c.proveedorId!,
            circuito: g[0].c.circuito as Circuito,
            fecha: data.fecha,
            razonSocialId: g[0].c.razonSocialId,
            medios: [medio],
            imputaciones: imputaciones.filter((i) => i.importe > 0),
            observaciones: data.observaciones?.trim() || "Pagado desde la lista de pagos",
          });
          numeros.push(op.numero);
        }
        for (const p of programados) {
          const d = data.destino;
          pagarVencimientoTx(tx, p.id, { fecha: data.fecha, importe: p.importe, ...(d.tipo === "BANCO" ? { bancoId: d.bancoId } : { cajaId: d.cajaId, moneda: d.moneda, importeME: d.importeME, tipoCambio: d.tipoCambio }) });
          numeros.push(tx.must("vencimientos", p.id).concepto);
        }
        tx.auditar("Marcó pagos desde la lista", "Tesoreria", "lista-pagos", `${data.items.length} ${data.items.length === 1 ? "pago" : "pagos"} · ${numeros.join(", ")}`);
        return { cantidad: data.items.length, documentos: numeros };
      }),

    /** Marca cobrados ítems de la lista de cobros (facturas y notas de débito de clientes, cheques a depositar). */
    cobrarDesdeLista: (data: CobroListaInput) =>
      ejecutar(get, set, (tx) => {
        exigir(tx, "ctacte.cobrar");
        if (!data.items.length) throw new ErrorNegocio("Elegí al menos un cobro.");
        const { usd } = validarDestino(tx, data.destino, data.fecha);
        if (new Set(data.items.map((i) => i.id)).size !== data.items.length) throw new ErrorNegocio("Hay un cobro repetido.");
        const comps = data.items.filter((i) => i.tipo === "COMPROBANTE").map((i) => ({ ...i, c: tx.must("comprobantes", i.id) }));
        const cheques = data.items.filter((i) => i.tipo === "CHEQUE").map((i) => tx.must("cheques", i.id));
        if (cheques.length && data.destino.tipo !== "BANCO") throw new ErrorNegocio("Los cheques se depositan en un banco: elegí el banco.");
        for (const i of comps) {
          if (!i.c.clienteId || i.c.estado === "ANULADO") throw new ErrorNegocio(`${i.c.numero} no es un comprobante de cliente pendiente.`);
          if (i.c.saldoPendiente <= 0.009) throw new ErrorNegocio(`${i.c.numero} ya está cobrado.`);
          if (data.destino.tipo !== "BANCO" && (i.comision ?? 0) > 0) throw new ErrorNegocio("La comisión del banco solo va con cobros al banco.");
        }
        const grupos = agrupar(comps, (c) => c.clienteId!);
        if (usd && grupos.length !== 1) throw new ErrorNegocio("Para cobrar en dólares elegí los comprobantes de un solo cliente.");
        const numeros: string[] = [];
        for (const g of grupos) {
          let medios: MedioCobro[];
          let imputaciones: { comprobanteId: string; importe: number }[];
          if (usd) {
            // Los pesos equivalentes se imputan en orden; lo que sobra queda a favor del cliente.
            const u = imputarDolares(g.map((i) => ({ id: i.c.id, saldo: r2(i.c.saldoPendiente) })), data.destino.importeME!, data.destino.tipoCambio!);
            imputaciones = u.imputaciones;
            medios = [{ ...medioDe(data.destino, 0), tipoCambio: u.tipoCambio, importe: u.pesos }];
          } else {
            imputaciones = g.map((i) => {
              const imp = r2(i.importe);
              if (!(imp > 0)) throw new ErrorNegocio(`Ingresá el importe cobrado de ${i.c.numero}.`);
              if (imp > i.c.saldoPendiente + 0.01) throw new ErrorNegocio(`El importe supera el saldo de ${i.c.numero} (${formatMoney(i.c.saldoPendiente)}).`);
              const com = r2(i.comision ?? 0);
              if (com < 0 || com >= imp) throw new ErrorNegocio(`La comisión de ${i.c.numero} tiene que ser menor que lo cobrado.`);
              return { comprobanteId: i.c.id, importe: imp };
            });
            const total = r2(imputaciones.reduce((a, i) => a + i.importe, 0));
            const comision = r2(g.reduce((a, i) => a + (i.comision ?? 0), 0));
            medios = [medioDe(data.destino, r2(total - comision), data.referencia?.trim() || undefined), ...(comision > 0 ? [{ medio: "COMISION" as const, importe: comision, referencia: "Comisión / retención del banco" }] : [])];
          }
          const rc = registrarCobro(tx, {
            clienteId: g[0].c.clienteId!,
            circuito: g[0].c.circuito as Circuito,
            fecha: data.fecha,
            sucursalId: g[0].c.sucursalId,
            razonSocialId: g[0].c.razonSocialId,
            medios,
            imputaciones: imputaciones.filter((i) => i.importe > 0),
            observaciones: data.observaciones?.trim() || "Cobrado desde la lista de cobros",
          });
          numeros.push(rc.numero);
        }
        for (const ch of cheques) {
          if (ch.estado !== "EN_CARTERA") throw new ErrorNegocio(`El cheque ${ch.banco} Nº ${ch.numero} ya no está en cartera.`);
          cambiarEstadoChequeTx(tx, ch.id, "DEPOSITADO", data.destino.bancoId, data.fecha);
          numeros.push(`${ch.tipo === "ECHEQ" ? "eCheq" : "Cheque"} Nº ${ch.numero}`);
        }
        tx.auditar("Marcó cobros desde la lista", "Tesoreria", "lista-cobros", `${data.items.length} ${data.items.length === 1 ? "cobro" : "cobros"} · ${numeros.join(", ")}`);
        return { cantidad: data.items.length, documentos: numeros };
      }),
  };
}
