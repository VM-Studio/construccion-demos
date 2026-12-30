"use client";
import { round2 } from "@/lib/redondeo";
import { depositoDeLinea, depositoSalida } from "@/domain/stock";
import { cantidadExacta, parteDeLinea } from "@/domain/unidades";
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil } from "lucide-react";
import { useStore } from "@/store";
import { posicionEn, useDb, usePosiciones, usePuede } from "@/store/selectors";
import type { NotaPedido, Producto } from "@/domain/types";
import { precioLista } from "@/domain/precios";
import { precioCongelado } from "@/domain/acopios";
import { calcularTotales, facturaCorregible, facturadoPorLinea } from "@/domain/ventas";
import { ItemsGrid, type LineaBase } from "@/components/shared/items-grid";
import { ObraSelect } from "@/components/shared/obra-select";
import { medir } from "@/capacitacion";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Segmented } from "@/components/ui/tabs";
import { FormField } from "@/components/ui/form-field";
import { Input, Textarea } from "@/components/ui/input";
import { formatMoney } from "@/lib/format";
import { newId } from "@/lib/utils";

interface Linea extends LineaBase {
  obraId?: string;
}

/**
 * Modificar una venta confirmada: agregar líneas o cambiar cantidades. Las cantidades son lo que
 * queda vendido (sin lo ya devuelto). Si ya se entregó o facturó, hay dos casos:
 * - Estaba mal cargada: el remito se anula y sale uno nuevo corregido, y la factura interna queda
 *   igual a la venta (una fiscal lleva nota de crédito y complementaria).
 * - El cliente devolvió mercadería: se registra la devolución (remito de devolución y nota de
 *   crédito) y lo agregado se factura en un comprobante complementario.
 */
/** Lo que queda vendido de la línea (sin lo devuelto). */
const neto = (i: NotaPedido["items"][number]) => Math.round((i.cantidad - (i.devueltos ?? 0)) * 1000) / 1000;

export function ModificarVentaDialog({ np, open, onOpenChange }: { np: NotaPedido; open: boolean; onOpenChange: (v: boolean) => void }) {
  const db = useDb();
  const router = useRouter();
  const posiciones = usePosiciones();
  const puedeFacturar = usePuede("ventas.facturar");
  const cliente = db.clientes.find((c) => c.id === np.clienteId);
  const acopio = np.acopioId ? db.acopios.find((a) => a.id === np.acopioId) : undefined;
  const lista = cliente?.listaPreciosId ?? "lst_gen";
  const desdeNP = React.useCallback(() => np.items.map<Linea>((i) => ({ id: i.id, productoId: i.productoId, obraId: i.obraId, cantidad: neto(i), precio: i.precioUnitario, descuentoPct: i.descuentoPct ?? 0, unidadVenta: i.unidadVenta, cantidadVenta: parteDeLinea(neto(i), i, db.productos.find((p) => p.id === i.productoId)).enVenta, observacion: i.observacion })), [np.items, db.productos]);
  const [items, setItems] = React.useState<Linea[]>(desdeNP);
  const [obs, setObs] = React.useState(np.observaciones ?? "");
  const [motivoDev, setMotivoDev] = React.useState("");
  const [entregarAhora, setEntregarAhora] = React.useState(false);
  const [facturar, setFacturar] = React.useState(true);
  const [motivo, setMotivo] = React.useState<"CORREGIR" | "DEVOLUCION">("CORREGIR");
  const [guardando, setGuardando] = React.useState(false);
  const remitosVigentes = db.remitos.filter((r) => r.notaPedidoId === np.id && (r.tipo === "VENTA" || r.tipo === "DESACOPIO") && r.estado !== "ANULADO");
  React.useEffect(() => {
    if (open) {
      setItems(desdeNP());
      setObs(np.observaciones ?? "");
      setMotivoDev("");
      // Si ya se había llevado todo, lo que se corrige también sale en el mismo remito.
      setEntregarAhora(np.estado === "ENTREGADA");
      setFacturar(true);
      // Con el remito firmado por el cliente, lo más probable es que esté devolviendo.
      setMotivo(remitosVigentes.some((r) => r.firmadoAdjuntoId) ? "DEVOLUCION" : "CORREGIR");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const facturada = db.comprobantes.some((c) => np.comprobanteIds.includes(c.id) && c.tipo === "FACTURA" && c.estado !== "ANULADO");
  const fact = React.useMemo(() => facturadoPorLinea(np, db.comprobantes), [np, db.comprobantes]);
  // Todavía no se entregó ni facturó nada: se cambia y listo, no hay documentos para rehacer.
  const conDocumentos = remitosVigentes.length > 0 || facturada;
  const corregir = !conDocumentos || motivo === "CORREGIR";
  const facturaACorregir = corregir ? facturaCorregible(np, db.comprobantes) : undefined;
  const previa = (id: string) => np.items.find((i) => i.id === id);
  const enRemitoAbierto = (itemId: string) =>
    db.remitos.filter((r) => r.notaPedidoId === np.id && (r.estado === "INICIAL" || r.estado === "PICKING")).reduce((a, r) => a + r.items.filter((x) => x.itemNPId === itemId).reduce((b, x) => b + x.cantidad, 0), 0);
  const ivaPct = acopio || np.circuito === 2 ? 0 : db.config.ivaPct;
  const t = calcularTotales(items.map((i) => ({ cantidad: cantidadExacta(i, db.productos.find((p) => p.id === i.productoId)), precioUnitario: i.precio ?? 0, descuentoPct: i.descuentoPct })), acopio ? 0 : np.descuentoPct, ivaPct);
  const total = acopio ? t.subtotal : t.total;
  const tAntes = calcularTotales(np.items.map((i) => ({ cantidad: parteDeLinea(neto(i), i, db.productos.find((p) => p.id === i.productoId)).exacta, precioUnitario: i.precioUnitario, descuentoPct: i.descuentoPct })), acopio ? 0 : np.descuentoPct, ivaPct);
  const totalAnterior = acopio ? tAntes.subtotal : tAntes.total;
  const diferencia = round2(total - totalAnterior);
  const hayNuevo = items.some((i) => !previa(i.id) || i.cantidad > neto(previa(i.id)!) + 1e-9);
  /** Lo que ya no se puede bajar sin devolución: entregado, en remito o facturado (sin lo devuelto). */
  const bloqueado = (prev: NotaPedido["items"][number]) => Math.max(prev.entregados + enRemitoAbierto(prev.id), (fact.get(prev.id) ?? 0) - (prev.devueltos ?? 0));
  const aDevolver = np.items
    .map((prev) => {
      const deseado = items.find((i) => i.id === prev.id && i.productoId === prev.productoId)?.cantidad ?? 0;
      return { prev, cantidad: deseado < bloqueado(prev) - 1e-9 && deseado < neto(prev) - 1e-9 ? Math.round((neto(prev) - deseado) * 1000) / 1000 : 0 };
    })
    .filter((x) => x.cantidad > 0);
  // Remitos que se rehacen al corregir: los que llevan algo que baja, o el último si se suma algo que se lleva ahora.
  const bajan = new Set(
    np.items.filter((p) => (items.find((i) => i.id === p.id && i.productoId === p.productoId)?.cantidad ?? 0) < p.entregados + enRemitoAbierto(p.id) - 1e-9).map((p) => p.id),
  );
  const rehaceRemito = corregir && remitosVigentes.length > 0 && (bajan.size > 0 || (hayNuevo && entregarAhora && remitosVigentes.some((r) => r.estado === "HECHO" && !r.firmadoAdjuntoId)));

  // Lo que se agrega frente a lo que ya estaba (por artículo), para avisar si falta stock.
  const agregado = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) m.set(i.productoId, (m.get(i.productoId) ?? 0) + i.cantidad);
    for (const i of np.items) m.set(i.productoId, (m.get(i.productoId) ?? 0) - neto(i));
    return m;
  }, [items, np.items]);

  const guardar = async () => {
    setGuardando(true);
    const r = await medir("modificarVenta", { clienteId: np.clienteId, productoIds: items.map((i) => i.productoId), depositoIds: [np.depositoId], acopioId: np.acopioId, notaPedidoId: np.id }, () =>
      useStore.getState().modificarVenta(
        np.id,
        { items: items.map((i) => ({ id: i.id, productoId: i.productoId, obraId: i.obraId, cantidad: i.cantidad, precioUnitario: i.precio ?? 0, descuentoPct: i.descuentoPct, unidadVenta: i.unidadVenta, cantidadVenta: i.cantidadVenta, observacion: i.observacion?.trim() || undefined })), observaciones: obs, motivoDevolucion: motivoDev.trim() || undefined },
        { facturar, entregarAhora, corregir },
      ),
    );
    setGuardando(false);
    if (!r.ok) return toast.error(r.error);
    const dev = r.data.devolucion;
    const fc = r.data.facturaCorregida;
    const partes = [
      dev ? `devolución ${dev.numero}${dev.remitoId ? " (vuelve al stock)" : ""}` : "",
      dev?.aplicadoDeuda ? `${formatMoney(dev.aplicadoDeuda)} descontados de lo que debía` : "",
      dev?.aFavor ? `le quedan ${formatMoney(dev.aFavor)} a favor` : "",
      r.data.facturaNumero ? `Factura ${r.data.facturaNumero} por lo agregado` : "",
      r.data.remitoNumero ? (r.data.remitoRehecho ? `remito nuevo ${r.data.remitoNumero} (el anterior quedó anulado)` : `remito ${r.data.remitoNumero} entregado`) : r.data.remitoRehecho ? "se anuló el remito" : "",
      fc && Math.abs(fc.total - fc.antes) > 0.009 ? `${fc.numero} corregida a ${formatMoney(fc.total)}` : "",
      fc?.falta && fc.falta > 0.009 ? `falta cobrar ${formatMoney(fc.falta)}` : "",
      fc?.aFavor ? `le quedan ${formatMoney(fc.aFavor)} a favor` : "",
      r.data.sinStock?.length ? `sin stock (queda pendiente de entrega): ${r.data.sinStock.join(", ")}` : "",
      r.data.porFacturar ? "lo agregado queda por facturar" : "",
    ].filter(Boolean);
    toast.success(`Venta ${r.data.numero} modificada`, {
      description: partes.join(" · ") || undefined,
      duration: 10000,
      action: r.data.remitoId ? { label: "Ver remito", onClick: () => router.push(`/remitos/${r.data.remitoId}`) } : undefined,
    });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="xl"
        title={`Modificar venta ${np.numero}`}
        description={`${cliente?.razonSocial ?? ""} · Agregá, cambiá o quitá artículos: el remito, la factura, el stock y la cuenta del cliente se acomodan solos.`}
        footer={
          <>
            <Button variant="secondary" onClick={() => onOpenChange(false)}>Cancelar</Button>
            <Button loading={guardando} disabled={guardando || !items.length} onClick={guardar}>
              <Pencil /> Guardar cambios
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {conDocumentos && (
            <div className="space-y-1.5">
              <span className="block text-[13px] font-medium">¿Por qué se modifica?</span>
              <Segmented value={motivo} onChange={setMotivo} options={[{ value: "CORREGIR", label: "Estaba mal cargada" }, { value: "DEVOLUCION", label: "Devolvió mercadería" }]} />
              <p className="text-[12px] text-muted">
                {corregir
                  ? "El remito sale de nuevo corregido, sin lo que quites. No queda como devolución del cliente."
                  : "El remito original no cambia: lo que bajes sale en un remito de devolución."}
              </p>
            </div>
          )}
          <ItemsGrid<Linea>
            observacionLinea={{ max: 200, plegable: true, etiqueta: "Comentario", placeholder: "Comentario que sale debajo del artículo (ej. Precinto 5514)" }}
            items={items}
            onChange={setItems}
            crearItem={(p: Producto) => ({
              id: newId("l"),
              productoId: p.id,
              obraId: items.at(-1)?.obraId ?? acopio?.obraIds[0] ?? db.obras.find((o) => o.clienteId === np.clienteId && o.activa)?.id,
              cantidad: 1,
              precio: acopio ? (precioCongelado(acopio, p.id)?.precio ?? 0) : precioLista(p.id, lista, db),
              descuentoPct: 0,
            })}
            listaId={lista}
            depositoId={np.depositoId}
            venta
            filtroProductos={acopio ? (p) => acopio.preciosCongelados.some((c) => c.productoId === p.id) : undefined}
            precioDe={acopio ? (p) => precioCongelado(acopio, p.id)?.precio : undefined}
            precioFijo={(i) => (acopio ? `Precio congelado del acopio ${acopio.numero}` : (fact.get(i.id) ?? 0) > 0 && !facturaACorregir ? "Ya facturado: el precio no se puede cambiar" : undefined)}
            conDescuento={!acopio}
            totales={{ descuentoPct: acopio ? 0 : np.descuentoPct, ivaPct }}
            extras={[
              {
                header: "Obra",
                width: 190,
                cell: (i, up) => <ObraSelect clienteId={np.clienteId} value={i.obraId} onChange={(v) => up({ obraId: v })} permitidas={acopio?.obraIds} className="h-8 text-[12px]" />,
              },
            ]}
            avisoLinea={(i, p) => {
              const prev = previa(i.id);
              if (prev) {
                const remito = enRemitoAbierto(prev.id);
                if (corregir && bajan.has(prev.id)) return { texto: "Se corrige el remito: la diferencia vuelve al stock", tono: "warning" };
                if (!corregir && i.cantidad < remito - 1e-9) return { texto: `Hay ${remito} en un remito abierto: anulá o completá ese remito primero`, tono: "danger" };
                const dev = aDevolver.find((x) => x.prev.id === prev.id);
                if (dev && !corregir) return { texto: `Se registra la devolución de ${dev.cantidad}${prev.entregados > 0 ? ": vuelve al stock" : ""}${(fact.get(prev.id) ?? 0) > 0 ? " y sale la nota de crédito" : ""}`, tono: "warning" };
                if ((prev.devueltos ?? 0) > 0) return { texto: `Ya se devolvieron ${prev.devueltos}`, tono: "muted" };
              }
              const extra = agregado.get(p.id) ?? 0;
              if (extra > 1e-9 && extra > posicionEn(posiciones.get(p.id), prev ? depositoDeLinea(np, prev) : depositoSalida(p, np.depositoId)).disponible + 1e-9) return { texto: "Sin disponible suficiente: lo agregado queda pendiente de entrega hasta que ingrese", tono: "warning" };
              if (!prev) return { texto: "Nueva línea", tono: "muted" };
              return undefined;
            }}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-3">
              <FormField label="Observaciones" htmlFor="mv-obs">
                <Textarea id="mv-obs" rows={2} value={obs} onChange={(e) => setObs(e.target.value)} />
              </FormField>
              {corregir && conDocumentos && (rehaceRemito || (facturada && !acopio && (aDevolver.length > 0 || Math.abs(diferencia) > 0.009))) && (
                <ul className="list-disc space-y-1 rounded-control border border-warning/40 bg-warning-soft py-3 pl-7 pr-3 text-[12px]">
                  {rehaceRemito && <li>Se anula el remito anterior y sale uno nuevo con la venta corregida.</li>}
                  {facturaACorregir && Math.abs(diferencia) > 0.009 && <li>La factura {facturaACorregir.numero} queda corregida, con el mismo número.</li>}
                  {facturaACorregir && diferencia < -0.009 && <li>Si ya la había pagado, la diferencia le queda a favor.</li>}
                  {facturada && !acopio && !facturaACorregir && aDevolver.length > 0 && <li>La factura ya emitida no se puede cambiar: sale una nota de crédito por lo que quitás.</li>}
                  {acopio && Math.abs(diferencia) > 0.009 && <li>El saldo del acopio se acomoda con la diferencia.</li>}
                </ul>
              )}
              {!corregir && aDevolver.length > 0 && (
                <div className="space-y-2 rounded-control border border-warning/40 bg-warning-soft p-3 text-[12px]">
                  <p>
                    Al guardar se registra la devolución de {aDevolver.map((x) => `${x.cantidad} ${db.productos.find((p) => p.id === x.prev.productoId)?.nombre ?? ""}`).join(", ")}.
                    {facturada && !acopio ? " Sale la nota de crédito: se descuenta de lo que el cliente debe y, si no debe nada, le queda a favor." : ""}
                    {acopio ? " El importe vuelve al saldo del acopio." : ""} La mercadería rota o que no vuelve se ajusta a mano en Stock.
                  </p>
                  <FormField label="Motivo de la devolución (opcional)" htmlFor="mv-motivo">
                    <Input id="mv-motivo" value={motivoDev} onChange={(e) => setMotivoDev(e.target.value)} placeholder="Modificación de la venta" />
                  </FormField>
                </div>
              )}
            </div>
            <div className="space-y-2 rounded-control border border-border p-3 text-[13px]">
              <div className="flex justify-between"><span className="text-muted">Total anterior</span><span className="tnum">{formatMoney(totalAnterior)}</span></div>
              <div className="flex justify-between font-semibold"><span>Total nuevo</span><span className="tnum">{formatMoney(total)}</span></div>
              {Math.abs(diferencia) > 0.009 && <div className="flex justify-between text-muted"><span>Diferencia</span><span className="tnum">{diferencia > 0 ? "+ " : "− "}{formatMoney(Math.abs(diferencia))}</span></div>}
              {hayNuevo && (
                <label className="flex items-center gap-2 pt-1"><Switch checked={entregarAhora} onCheckedChange={setEntregarAhora} /> Se lleva ahora lo agregado (si hay stock)</label>
              )}
              {facturada && !acopio && hayNuevo && puedeFacturar && (
                <label className="flex items-center gap-2"><Switch checked={facturar} onCheckedChange={setFacturar} /> {facturaACorregir ? `Sumar lo agregado a la factura ${facturaACorregir.numero}` : `Facturar lo agregado (${np.circuito === 1 ? "F1" : "F2"} complementaria)`}</label>
              )}
              {facturada && !acopio && hayNuevo && !puedeFacturar && <p className="text-[12px] text-muted">La venta ya está facturada: lo agregado queda para que Administración lo facture.</p>}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
