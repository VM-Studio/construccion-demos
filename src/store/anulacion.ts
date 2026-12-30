/** Anulación de una factura con todo lo conectado (recibos, notas de crédito, saldos a favor): la usan ventas y acopios. */
import { PREFIJO_NC_ANULACION } from "@/domain/cuentasCorrientes";
import type { Comprobante } from "@/domain/types";
import { newId } from "@/lib/utils";
import { ErrorNegocio, r2 } from "./helpers";
import { aplicarAComprobante, desaplicarDeComprobante, puntoVentaDe } from "./ops";
import { anularRecibo } from "./slices/finanzas";
import type { Tx } from "./tx";

/**
 * Anula una factura con todo lo conectado. Los recibos que la pagaban se anulan (o, si pagaban
 * también otras facturas, lo imputado a esta queda como saldo a favor del recibo).
 * Con `conservarPagos` ningún recibo se anula: lo pagado queda a favor del cliente.
 * - Con CAE de ARCA: las NC que ya tenía (devoluciones) se aplican a la factura y por el resto se
 *   emite una NC de anulación.
 * - Sin CAE (interna o pendiente de ARCA): la factura y sus NC quedan anuladas.
 */
export function anularFacturaTx(tx: Tx, facturaId: string, motivo: string, opts: { conservarPagos?: boolean } = {}) {
  const f = tx.must("comprobantes", facturaId);
  if (f.estado === "ANULADO") return;
  if (f.tipo !== "FACTURA") throw new ErrorNegocio("Solo se anulan facturas.");
  for (const cob of tx.get("cobranzas").filter((c) => !c.anulado && c.imputaciones.some((i) => i.comprobanteId === f.id))) {
    if (!opts.conservarPagos && cob.imputaciones.every((i) => i.comprobanteId === f.id)) anularRecibo(tx, cob.id, `Anulación de ${f.numero}: ${motivo}`);
    else {
      const importe = r2(cob.imputaciones.filter((i) => i.comprobanteId === f.id).reduce((a, i) => a + i.importe, 0));
      desaplicarDeComprobante(tx, f.id, importe);
      tx.patch("cobranzas", cob.id, { imputaciones: cob.imputaciones.filter((i) => i.comprobanteId !== f.id), saldoAFavor: r2((cob.saldoAFavor ?? 0) + importe) });
      tx.insert("comprobantes", { id: newId("cmp"), tipo: "SALDO_A_FAVOR", circuito: cob.circuito, numero: `${cob.numero} (a favor por anulación de ${f.numero})`, clienteId: cob.clienteId, sucursalId: cob.sucursalId, fecha: tx.ahora, subtotal: importe, iva: 0, total: importe, saldoPendiente: -importe, estado: "PENDIENTE", observaciones: `Pago liberado al anular ${f.numero}`, ...tx.meta() });
    }
  }
  // Saldos a favor aplicados a esta factura (que no son NC de ella): vuelven a quedar disponibles.
  for (const cr of tx.get("comprobantes").filter((c) => c.id !== f.id && c.comprobanteOrigenId !== f.id && c.aplicadoA?.some((a) => a.comprobanteId === f.id) && c.estado !== "ANULADO")) {
    const imp = r2(cr.aplicadoA!.filter((a) => a.comprobanteId === f.id).reduce((a, x) => a + x.importe, 0));
    desaplicarDeComprobante(tx, f.id, imp);
    tx.patch("comprobantes", cr.id, { aplicadoA: cr.aplicadoA!.filter((a) => a.comprobanteId !== f.id), saldoPendiente: r2(cr.saldoPendiente - imp), estado: "PENDIENTE" });
  }
  const ncs = tx.get("comprobantes").filter((c) => c.tipo === "NOTA_CREDITO" && c.comprobanteOrigenId === f.id && c.estado !== "ANULADO");
  if (f.arcaEstado === "AUTORIZADO") {
    // Las NC de devoluciones siguen valiendo fiscalmente: su crédito libre se aplica a la factura.
    // Si ese crédito ya se había descontado de otras deudas, vuelve a esta venta (se anula entera):
    // las otras deudas recuperan su saldo y el cliente queda como antes de la venta.
    for (const nc of ncs) {
      const otras = (nc.aplicadoA ?? []).filter((ap) => ap.comprobanteId !== f.id);
      if (otras.length) {
        for (const ap of otras) desaplicarDeComprobante(tx, ap.comprobanteId, ap.importe);
        const devuelto = r2(otras.reduce((a, x) => a + x.importe, 0));
        const act = tx.must("comprobantes", nc.id);
        tx.patch("comprobantes", nc.id, { aplicadoA: (act.aplicadoA ?? []).filter((ap) => ap.comprobanteId === f.id), saldoPendiente: r2(act.saldoPendiente - devuelto), estado: "PENDIENTE" });
      }
    }
    for (const nc of ncs) {
      const libre = r2(-tx.must("comprobantes", nc.id).saldoPendiente);
      const imp = Math.min(libre, tx.must("comprobantes", f.id).saldoPendiente);
      if (imp > 0.009) {
        aplicarAComprobante(tx, f.id, imp);
        const act = tx.must("comprobantes", nc.id);
        tx.patch("comprobantes", nc.id, { saldoPendiente: r2(act.saldoPendiente + imp), aplicadoA: [...(act.aplicadoA ?? []), { comprobanteId: f.id, importe: r2(imp) }], estado: act.saldoPendiente + imp > -0.009 ? "PAGADO" : "PARCIAL" });
      }
    }
    // NC de anulación por lo que la factura todavía vale (total menos las NC que ya tenía).
    const yaAcreditado = r2(ncs.reduce((a, n) => a + n.total, 0));
    const resto = r2(f.total - yaAcreditado);
    let ncNumero = "";
    if (resto > 0.009) {
      const proporcion = resto / f.total;
      const pendiente = tx.must("comprobantes", f.id).saldoPendiente;
      const nc: Comprobante = {
        id: newId("cmp"),
        tipo: "NOTA_CREDITO",
        letra: f.letra,
        circuito: f.circuito,
        numero: tx.numero("NC", f.circuito, puntoVentaDe(tx, f.sucursalId ?? tx.get("sucursales")[0]?.id ?? "")),
        clienteId: f.clienteId,
        notaPedidoId: f.notaPedidoId,
        comprobanteOrigenId: f.id,
        aplicadoA: pendiente > 0.009 ? [{ comprobanteId: f.id, importe: r2(Math.min(pendiente, resto)) }] : undefined,
        sucursalId: f.sucursalId,
        fecha: tx.ahora,
        subtotal: r2(f.subtotal * proporcion),
        iva: r2(resto - r2(f.subtotal * proporcion)),
        total: resto,
        saldoPendiente: r2(-(resto - Math.min(pendiente, resto))),
        estado: resto - Math.min(pendiente, resto) > 0.009 ? "PENDIENTE" : "PAGADO",
        items: yaAcreditado ? undefined : f.items,
        observaciones: `${PREFIJO_NC_ANULACION}${f.numero}: ${motivo}`,
        arcaEstado: "PENDIENTE",
        compradorNombre: f.compradorNombre,
        compradorDoc: f.compradorDoc,
        ...tx.meta(),
      };
      tx.insert("comprobantes", nc);
      ncNumero = nc.numero;
      if (f.notaPedidoId) tx.patch("notasPedido", f.notaPedidoId, (x) => ({ ...x, comprobanteIds: [...x.comprobanteIds, nc.id] }));
    }
    tx.patch("comprobantes", f.id, { estado: "ANULADO", saldoPendiente: 0, motivoAnulacion: motivo });
    tx.auditar("Anuló factura con nota de crédito", "Comprobante", f.id, `${f.numero}${ncNumero ? ` · ${ncNumero}` : ""} · ${motivo}`);
  } else {
    for (const nc of ncs) {
      for (const ap of nc.aplicadoA ?? []) if (ap.comprobanteId !== f.id) desaplicarDeComprobante(tx, ap.comprobanteId, ap.importe);
      tx.patch("comprobantes", nc.id, { estado: "ANULADO", saldoPendiente: 0, motivoAnulacion: `Anulación de ${f.numero}`, arcaEstado: nc.arcaEstado === "PENDIENTE" ? "NO_APLICA" : nc.arcaEstado });
    }
    tx.patch("comprobantes", f.id, { estado: "ANULADO", saldoPendiente: 0, motivoAnulacion: motivo, arcaEstado: f.arcaEstado === "PENDIENTE" ? "NO_APLICA" : f.arcaEstado });
    tx.auditar("Anuló factura", "Comprobante", f.id, `${f.numero} · ${motivo}`);
  }
}
