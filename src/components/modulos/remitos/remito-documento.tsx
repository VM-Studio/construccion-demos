"use client";
import { useDb } from "@/store/selectors";
import type { Remito } from "@/domain/types";
import { TIPO_REMITO_LABEL } from "@/domain/estados";
import { contactoEntrega } from "@/domain/ventas";
import { ArticuloImpreso, PrintLayout, PrintTable } from "@/components/shared/print-layout";
import { formatDate, formatNumber } from "@/lib/format";
import { presentarItemRemito } from "@/lib/lineas";
import { pesoKgDe } from "@/domain/unidades";

/** Remito imprimible: numeración, datos según circuito, obra, ítems y "Recibí conforme". */
export function RemitoDocumento({ remito: r, picking }: { remito: Remito; picking?: boolean }) {
  const db = useDb();
  const c = db.clientes.find((x) => x.id === r.clienteId);
  const np = db.notasPedido.find((n) => n.id === r.notaPedidoId);
  const aco = db.acopios.find((a) => a.id === r.acopioId);
  const obra = db.obras.find((o) => o.id === r.obraId);
  // Peso: el cargado en el artículo o, si se lleva en toneladas o kilos, la propia cantidad.
  const kg = Math.round(
    r.items.reduce((a, i) => {
      return a + pesoKgDe(i.cantidad, db.productos.find((x) => x.id === i.productoId));
    }, 0),
  );
  const contacto = contactoEntrega({ contacto: r.contactoEntrega ?? np?.contactoEntrega, obraContacto: obra?.contacto, clienteContacto: c?.contacto, telefonoCliente: c?.telefono });
  return (
    <PrintLayout
      titulo={picking ? "Orden de picking" : `Remito${r.tipo !== "VENTA" ? ` de ${TIPO_REMITO_LABEL[r.tipo].toLowerCase()}` : ""}`}
      numero={r.numero}
      razonSocialId={np?.razonSocialId ?? aco?.razonSocialId}
      fecha={formatDate(r.fechaEntrega ?? r.fecha)}
      leyenda={picking ? "Uso interno de depósito" : r.circuito === 1 ? "Documento no válido como factura" : "Documento interno"}
      subtitulo={
        <div className="grid grid-cols-2 gap-3 text-[11px]">
          <div>
            <b>Cliente:</b> {c?.razonSocial} ({c?.codigo})<br />
            {r.circuito === 1 && <>CUIT {c?.cuit || "—"} · {c?.condicionIVA === "RI" ? "Responsable inscripto" : c?.condicionIVA === "MONOTRIBUTO" ? "Monotributo" : "Consumidor final"}<br /></>}
            <b>Obra:</b> {obra?.nombre ?? "—"}
          </div>
          <div>
            <b>Entrega:</b> {r.direccionEntrega ?? "Retira en mostrador"}<br />
            <b>Contacto:</b> {contacto || "—"}<br />
            <b>Nota de pedido:</b> {np?.numero ?? "—"}{aco && <> · <b>Acopio:</b> {aco.numero}</>}<br />
            <b>Depósito:</b> {db.depositos.find((d) => d.id === r.depositoId)?.nombre} · {formatNumber(kg || r.pesoTotalKg, 0)} kg
          </div>
        </div>
      }
      pie={r.comentario}
    >
      <PrintTable
        head={picking ? ["Código", "Artículo", "Cantidad", "Posición", "✓"] : ["Código", "Artículo", "Obra", "Cantidad"]}
        rows={r.items
          .filter((i) => i.cantidad > 0)
          .map((i) => {
            const p = db.productos.find((x) => x.id === i.productoId);
            // En la unidad en que se vendió (50 barras, no 0,37 tn).
            const cant = presentarItemRemito(i, np, p).texto;
            const nombre = <ArticuloImpreso key="a" nombre={p?.nombre} comentario={np?.items.find((x) => x.id === i.itemNPId)?.observacion} />;
            return picking ? [p?.codigo, nombre, cant, db.despachos.find((d) => d.id === r.despachoId)?.posicion ?? "", "☐"] : [p?.codigo, nombre, db.obras.find((o) => o.id === i.obraId)?.nombre ?? "", cant];
          })}
      />
      {!picking && (
        <div className="mt-12 grid grid-cols-2 gap-12 text-center text-[11px]">
          <div className="border-t border-ink pt-1">Recibí conforme · firma y aclaración</div>
          <div className="border-t border-ink pt-1">DNI · fecha y hora</div>
        </div>
      )}
    </PrintLayout>
  );
}
