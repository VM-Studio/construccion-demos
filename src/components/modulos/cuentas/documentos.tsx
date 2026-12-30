"use client";

import { useDb } from "@/store/selectors";
import type { Cobranza, Comprobante, PagoProveedor, Unidad } from "@/domain/types";
import { presentarLinea } from "@/lib/lineas";
import { round2 } from "@/lib/utils";
import { urlQrArca } from "@/lib/arca-qr";
import { QrArca } from "@/components/shared/qr-arca";
import { ArticuloImpreso, PrintLayout, PrintTable } from "@/components/shared/print-layout";
import { nombreBanco } from "@/components/shared/multiempresa";
import { CONDICION_IVA_LABEL, CONDICION_PAGO_LABEL, MEDIO_PAGO_LABEL, TIPO_COMPROBANTE_LABEL } from "@/domain/estados";
import { formatDate, formatMoney, formatPrecio, formatNumber } from "@/lib/format";

function DatosCliente({ clienteId, comprador }: { clienteId?: string; comprador?: { nombre?: string; doc?: string } }) {
  const db = useDb();
  const c = db.clientes.find((x) => x.id === clienteId);
  if (!c) return null;
  return (
    <div className="grid grid-cols-2 gap-6">
      <div>
        <div className="text-[10px] font-semibold uppercase text-muted">Cliente</div>
        <div className="font-semibold">{comprador?.nombre || c.razonSocial}</div>
        <div>{comprador?.doc ? `CUIT/DNI ${comprador.doc}` : c.cuit ? `CUIT ${c.cuit}` : "Sin CUIT"} · {comprador?.nombre ? "Consumidor final" : CONDICION_IVA_LABEL[c.condicionIVA]}</div>
        {[c.direccion, c.localidad].filter(Boolean).length > 0 && <div>{[c.direccion, c.localidad].filter(Boolean).join(", ")}</div>}
      </div>
      <div>
        <div className="text-[10px] font-semibold uppercase text-muted">Condiciones</div>
        <div>{CONDICION_PAGO_LABEL[c.condicionPago]}</div>
        {[c.telefono, c.email].filter(Boolean).length > 0 && <div>{[c.telefono, c.email].filter(Boolean).join(" · ")}</div>}
      </div>
    </div>
  );
}

function Medios({ medios }: { medios: Cobranza["medios"] }) {
  const db = useDb();
  return (
    <PrintTable
      head={["Medio", "Detalle", "Importe"]}
      rows={medios.map((m) => [
        [m.importe < 0 ? (m.moneda === "USD" ? "Vuelto en dólares" : "Vuelto en efectivo") : m.moneda === "USD" ? "Efectivo en dólares" : MEDIO_PAGO_LABEL[m.medio], nombreBanco(db, m.bancoId)].filter(Boolean).join(" · "),
        m.medio === "CHEQUE" || m.medio === "ECHEQ" ? `${m.banco ?? ""} Nº ${m.numeroCheque ?? ""} · cobro ${formatDate(m.fechaCobro)}` : m.moneda === "USD" ? `US$ ${formatNumber(m.importeME ?? 0, 2)} × $ ${formatNumber(m.tipoCambio ?? 0, 2)}${m.importe < 0 ? " · devuelto al cliente" : ""}` : m.importe < 0 ? "Devuelto al cliente" : m.referencia ?? "",
        formatMoney(m.importe),
      ])}
    />
  );
}

/** Recibo de cobranza. */
export function ReciboDocumento({ cobranza }: { cobranza: Cobranza }) {
  const db = useDb();
  // Lo imputado en el momento más lo que después se aplicó del saldo a favor de este recibo.
  const safs = db.comprobantes.filter((c) => c.tipo === "SALDO_A_FAVOR" && c.clienteId === cobranza.clienteId && c.numero.startsWith(`${cobranza.numero} (a favor`));
  const aplicaciones = [...cobranza.imputaciones, ...safs.flatMap((s) => s.aplicadoA ?? [])].map((i) => {
    const c = db.comprobantes.find((x) => x.id === i.comprobanteId);
    return { numero: c?.numero ?? "", etiqueta: `${TIPO_COMPROBANTE_LABEL[c?.tipo ?? ""] ?? ""} ${c?.numero ?? ""}`, fecha: c?.fecha, total: c?.total ?? 0, importe: i.importe, saldo: c?.saldoPendiente ?? 0 };
  });
  const sinAplicar = round2(cobranza.total - aplicaciones.reduce((a, x) => a + x.importe, 0));
  const pv = db.sucursales.find((s) => s.id === cobranza.sucursalId)?.puntoVenta ?? "0001";
  return (
    <PrintLayout titulo="Recibo" razonSocialId={cobranza.razonSocialId} numero={cobranza.numero || `${pv}`} fecha={formatDate(cobranza.fecha)} subtitulo={<DatosCliente clienteId={cobranza.clienteId} />} leyenda={cobranza.anulado ? "ANULADO" : "Recibo de pago"} pie="Firma y aclaración ______________________">
      <p className="mb-3">
        Recibimos la suma de <b>{formatMoney(cobranza.total)}</b> {aplicaciones.length ? <>en pago de {aplicaciones.length === 1 ? "la factura" : "las facturas"} {aplicaciones.map((a) => a.numero).join(", ")}</> : <>en concepto de pago a cuenta</>}, según el siguiente detalle:
      </p>
      {aplicaciones.length > 0 && (
        <>
          <h4 className="mb-1 text-[11px] font-semibold uppercase">Facturas que se pagan</h4>
          <PrintTable
            head={["Comprobante", "Fecha", "Total del comprobante", "Pagado con este recibo", "Saldo que queda"]}
            rows={aplicaciones.map((a) => [a.etiqueta, formatDate(a.fecha), formatMoney(a.total), formatMoney(a.importe), formatMoney(a.saldo)])}
            foot={["Total aplicado", "", "", formatMoney(aplicaciones.reduce((x, a) => x + a.importe, 0)), ""]}
          />
        </>
      )}
      <h4 className="mb-1 mt-4 text-[11px] font-semibold uppercase">Forma de pago</h4>
      <Medios medios={cobranza.medios} />
      {sinAplicar > 0.009 && <p className="mt-3">Queda a cuenta (saldo a favor del cliente): <b>{formatMoney(sinAplicar)}</b></p>}
      {cobranza.observaciones && <p className="mt-2">{cobranza.observaciones}</p>}
    </PrintLayout>
  );
}

/** Orden de pago a proveedor. */
export function OrdenPagoDocumento({ pago }: { pago: PagoProveedor }) {
  const db = useDb();
  const p = db.proveedores.find((x) => x.id === pago.proveedorId);
  return (
    <PrintLayout
      titulo="Orden de pago"
      numero={pago.numero}
      razonSocialId={pago.razonSocialId}
      fecha={formatDate(pago.fecha)}
      {...(pago.anulado ? { leyenda: "ANULADO" } : {})}
      subtitulo={
        <div>
          <div className="text-[10px] font-semibold uppercase text-muted">Proveedor</div>
          <div className="font-semibold">{p?.razonSocial}</div>
          <div>CUIT {p?.cuit} · {p?.direccion}</div>
        </div>
      }
      pie="Autorizó ______________________   Recibí conforme ______________________"
    >
      <Medios medios={pago.medios} />
      <h4 className="mb-1 mt-4 text-[11px] font-semibold uppercase">Facturas canceladas</h4>
      <PrintTable
        head={["Factura", "Fecha", "Importe"]}
        rows={[
          ...pago.imputaciones.map((i) => {
            const c = db.comprobantes.find((x) => x.id === i.comprobanteId);
            return [`Factura ${c?.numero ?? ""}`, formatDate(c?.fecha), formatMoney(i.importe)];
          }),
          ...(pago.saldoAFavor ? [["Pago a cuenta (queda a favor)", "", formatMoney(pago.saldoAFavor)]] : []),
        ]}
        foot={["Total", "", formatMoney(pago.total)]}
      />
    </PrintLayout>
  );
}

/** Factura / nota de crédito de venta (no fiscal en el demo). */
export function ComprobanteDocumento({ comprobante: c }: { comprobante: Comprobante }) {
  const db = useDb();
  const prod = (id: string) => db.productos.find((p) => p.id === id);
  const pedido = c.notaPedidoId ? db.notasPedido.find((p) => p.id === c.notaPedidoId) : undefined;
  const acopio = c.acopioId ? db.acopios.find((a) => a.id === c.acopioId) : undefined;
  const autorizado = c.circuito === 1 && c.arcaEstado === "AUTORIZADO";
  // F1 cargada con su número de otro sistema (Colppy): el CAE está en el original.
  const externa = c.circuito === 1 && c.arcaEstado === "NO_APLICA" && c.estado !== "ANULADO";
  const leyenda = c.estado === "ANULADO" ? "ANULADO" : c.circuito === 2 ? "Documento interno" : autorizado ? "Factura electrónica" : externa ? "Emitida en otro sistema" : "Pendiente de autorización ARCA";
  const items: { id?: string; productoId: string; cantidad: number; precioUnitario: number; descuentoPct?: number; unidadVenta?: Unidad; cantidadVenta?: number; observacion?: string }[] = c.items ?? [];
  const cli = db.clientes.find((x) => x.id === c.clienteId);
  // Descuento general de la venta: las líneas suman más que el neto facturado.
  const sumaLineas = round2(items.reduce((a, i) => a + presentarLinea(i, prod(i.productoId)).importe, 0));
  const descuentoGeneral = items.length ? round2(sumaLineas - c.subtotal) : 0;
  const pctGeneral = pedido?.descuentoPct || (sumaLineas ? (descuentoGeneral / sumaLineas) * 100 : 0);
  const conDescuento = descuentoGeneral > 0.009 && (!!pedido?.descuentoPct || descuentoGeneral >= Math.max(1, sumaLineas * 0.001));
  const qr = autorizado && c.cae && c.arcaNumero && c.arcaPuntoVenta && c.arcaTipo
    ? urlQrArca({ fecha: c.fecha, cuitEmisor: db.config.empresa.cuit, puntoVenta: c.arcaPuntoVenta, tipo: c.arcaTipo, numero: c.arcaNumero, importe: c.total, ...docReceptor(c.compradorDoc || cli?.cuit), cae: c.cae })
    : null;
  return (
    <PrintLayout
      titulo={`${TIPO_COMPROBANTE_LABEL[c.tipo]}${c.letra ? ` ${c.letra}` : ""}`}
      numero={c.numero}
      razonSocialId={c.razonSocialId}
      fecha={formatDate(c.fecha)}
      leyenda={leyenda}
      subtitulo={
        <div className="space-y-3">
          <DatosCliente clienteId={c.clienteId} comprador={c.compradorNombre ? { nombre: c.compradorNombre, doc: c.compradorDoc } : undefined} />
          <div className="text-[11px] text-muted">
            {pedido && <>Nota de pedido {pedido.numero} · </>}
            {acopio && <>Acopio {acopio.numero} · </>}
            {c.vencimiento && <>Vencimiento {formatDate(c.vencimiento)}</>}
          </div>
        </div>
      }
      pie={c.circuito === 1 ? (autorizado ? `CAE ${c.cae} · Vto. CAE ${formatDate(c.caeVencimiento)}` : externa ? "Copia de un comprobante emitido en otro sistema: el CAE figura en el original." : "Factura pendiente de autorización en ARCA.") : "Documento interno. No válido como comprobante fiscal."}
    >
      {items.length > 0 ? (
        <PrintTable
          head={["Código", "Descripción", "Cantidad", "Precio unit.", "Desc.", "Importe"]}
          rows={items.map((i) => {
            const p = prod(i.productoId);
            const l = presentarLinea(i, p);
            // El comentario de la línea (ej. "Precinto 5514"); facturas viejas lo toman de la nota de pedido.
            const comentario = i.observacion ?? pedido?.items.find((x) => x.id === i.id)?.observacion;
            return [p?.codigo, <ArticuloImpreso key="a" nombre={p?.nombre} comentario={comentario} />, l.texto, formatPrecio(l.precio), `${i.descuentoPct ?? 0} %`, formatMoney(l.importe)];
          })}
        />
      ) : (
        <p>{c.observaciones}</p>
      )}
      <div className="mt-4 ml-auto w-64 space-y-1 text-[12px]">
        {conDescuento && (
          <>
            <div className="flex justify-between"><span>Subtotal</span><span className="tnum">{formatMoney(sumaLineas)}</span></div>
            <div className="flex justify-between"><span>Descuento {formatNumber(pctGeneral, pctGeneral % 1 ? 2 : 0)} %</span><span className="tnum">− {formatMoney(descuentoGeneral)}</span></div>
          </>
        )}
        <div className="flex justify-between"><span>Neto gravado</span><span className="tnum">{formatMoney(c.subtotal)}</span></div>
        {c.iva > 0 && <div className="flex justify-between"><span>IVA 21 %</span><span className="tnum">{formatMoney(c.iva)}</span></div>}
        <div className="flex justify-between border-t border-ink pt-1 text-[13px] font-semibold"><span>Total</span><span className="tnum">{formatMoney(c.total)}</span></div>
      </div>
      {c.observaciones && items.length > 0 && <p className="mt-3 text-[11px]">{c.observaciones}</p>}
      {c.ventaML && <p className="mt-2 text-[11px]">Venta Mercado Libre Nº {c.ventaML}</p>}
      {c.circuito === 1 ? (
        autorizado ? (
          <div className="mt-6 flex items-center gap-4 border-t border-border pt-3 text-[11px]">
            {qr && <QrArca url={qr} size={88} />}
            <div>
              <div className="font-semibold">Comprobante autorizado por ARCA</div>
              <div>CAE {c.cae} · Vencimiento del CAE {formatDate(c.caeVencimiento)}</div>
              {c.arcaPuntoVenta && c.arcaNumero && <div>Punto de venta {String(c.arcaPuntoVenta).padStart(5, "0")} · Comprobante Nº {String(c.arcaNumero).padStart(8, "0")}</div>}
            </div>
          </div>
        ) : (
          <p className="mt-6 text-center text-[11px] font-semibold uppercase">Pendiente de autorización en ARCA{c.arcaError ? ` · ${c.arcaError}` : ""}</p>
        )
      ) : (
        <p className="mt-6 text-center text-[11px] font-semibold uppercase">Documento interno</p>
      )}
    </PrintLayout>
  );
}

/** Documento del receptor para el QR de ARCA (80 CUIT, 96 DNI, 99 consumidor final). */
function docReceptor(doc?: string): { docTipo: number; docNro: string } {
  const d = (doc ?? "").replace(/\D/g, "");
  if (d.length === 11) return { docTipo: 80, docNro: d };
  if (d.length >= 7 && d.length <= 8) return { docTipo: 96, docNro: d };
  return { docTipo: 99, docNro: "0" };
}
