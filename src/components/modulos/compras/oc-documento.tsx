"use client";

import { textoCondicionPago } from "@/domain/facturaCompra";
import { useDb } from "@/store/selectors";
import type { OrdenCompra } from "@/domain/types";
import { PrintLayout, PrintTable } from "@/components/shared/print-layout";
import { formatDate, formatMoney, formatPrecio } from "@/lib/format";
import { totalesOCUSD } from "@/domain/compras";
import { presentarLinea } from "@/lib/lineas";
import { formatUSD, textoTipoCambioAplicado } from "@/lib/tipo-cambio";

/** Documento imprimible de la orden de compra. */
export function OCDocumento({ oc }: { oc: OrdenCompra }) {
  const db = useDb();
  const prov = db.proveedores.find((p) => p.id === oc.proveedorId);
  const dep = db.depositos.find((d) => d.id === oc.depositoDestinoId);
  const prod = (id: string) => db.productos.find((p) => p.id === id);
  // OC en USD: el documento va en dólares (costoUSD) con el tipo de cambio aplicado al confirmar.
  const enUSD = oc.moneda === "USD";
  const m = (n: number) => (enUSD ? formatUSD(n) : formatMoney(n));
  const costo = (i: OrdenCompra["items"][number]) => (enUSD ? (i.costoUSD ?? 0) : i.costoUnitario);
  const tot = enUSD ? totalesOCUSD(oc.items, oc.circuito === 1 ? db.config.ivaPct : 0, (id) => db.productos.find((x) => x.id === id)) : { subtotal: oc.subtotal, iva: oc.iva, total: oc.total };
  return (
    <PrintLayout
      titulo="Orden de compra"
      numero={oc.numero}
      razonSocialId={oc.razonSocialId}
      fecha={formatDate(oc.fechaEmision)}
      subtitulo={
        <div className="grid grid-cols-2 gap-6">
          <div>
            <div className="text-[10px] font-semibold uppercase text-muted">Proveedor</div>
            <div className="font-semibold">{prov?.razonSocial}</div>
            {prov?.cuit && <div>CUIT {prov.cuit}</div>}
            <div>{prov?.direccion}</div>
            <div>{prov?.contacto} · {prov?.telefono}</div>
          </div>
          <div>
            <div className="text-[10px] font-semibold uppercase text-muted">Entregar en</div>
            <div className="font-semibold">{dep?.nombre}</div>
            <div>{dep?.direccion}</div>
            <div>Entrega estimada: {formatDate(oc.fechaEntregaEstimada)}</div>
            <div>Condición de pago: {prov ? textoCondicionPago(prov) : ""}</div>
          </div>
        </div>
      }
      pie="Por favor confirmar recepción de esta orden y fecha de entrega."
    >
      <PrintTable
        head={["Código", "Producto", "Cantidad", enUSD ? "Costo unit. USD" : "Costo unit.", "Desc.", "Subtotal"]}
        rows={oc.items.map((i) => {
          const p = prod(i.productoId);
          const l = presentarLinea({ cantidad: i.cantidadPedida, precioUnitario: costo(i), unidadVenta: i.unidadVenta, cantidadVenta: i.cantidadVenta, descuentoPct: i.descuentoPct }, p);
          return [p?.codigo, p?.nombre, l.texto, enUSD ? m(l.precio) : formatPrecio(l.precio), `${i.descuentoPct} %`, m(l.importe)];
        })}
      />
      <div className="mt-4 ml-auto w-64 space-y-1 text-[12px]">
        <div className="flex justify-between"><span>Subtotal</span><span className="tnum">{m(tot.subtotal)}</span></div>
        <div className="flex justify-between"><span>IVA {oc.circuito === 1 ? db.config.ivaPct : 0} %</span><span className="tnum">{m(tot.iva)}</span></div>
        <div className="flex justify-between border-t border-ink pt-1 text-[13px] font-semibold"><span>Total</span><span className="tnum">{m(tot.total)}</span></div>
        {enUSD && oc.tipoCambioAplicado ? <div className="flex justify-between text-muted"><span>Equivale a</span><span className="tnum">{formatMoney(oc.total)}</span></div> : null}
      </div>
      {enUSD && (
        <p className="mt-3 text-[12px]">
          {oc.tipoCambioAplicado ? textoTipoCambioAplicado(oc.tipoCambioAplicado, oc.tipoCambioFecha) : "Tipo de cambio: se fija al confirmar la orden."}
        </p>
      )}
      {oc.observaciones && <p className="mt-4"><b>Observaciones:</b> {oc.observaciones}</p>}
    </PrintLayout>
  );
}
