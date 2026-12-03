"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil } from "lucide-react";
import { useStore } from "@/store";
import { posicionEn, useDb, usePosiciones, usePuede } from "@/store/selectors";
import type { NotaPedido, Producto } from "@/domain/types";
import { precioLista } from "@/domain/precios";
import { precioCongelado } from "@/domain/acopios";
import { calcularTotales, facturadoPorLinea } from "@/domain/ventas";
import { ItemsGrid, type LineaBase } from "@/components/shared/items-grid";
import { ObraSelect } from "@/components/shared/obra-select";
import { medir } from "@/capacitacion";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { FormField } from "@/components/ui/form-field";
import { Textarea } from "@/components/ui/input";
import { formatMoney } from "@/lib/format";
import { newId } from "@/lib/utils";

interface Linea extends LineaBase {
  obraId?: string;
}

/**
 * Modificar una venta confirmada: agregar líneas o cambiar cantidades. Lo entregado, devuelto o
 * facturado no se puede bajar (eso va por Devolución); si ya estaba facturada, lo agregado se
 * factura en un comprobante complementario.
 */
export function ModificarVentaDialog({ np, open, onOpenChange }: { np: NotaPedido; open: boolean; onOpenChange: (v: boolean) => void }) {
  const db = useDb();
  const router = useRouter();
  const posiciones = usePosiciones();
  const puedeFacturar = usePuede("ventas.facturar");
  const cliente = db.clientes.find((c) => c.id === np.clienteId);
  const acopio = np.acopioId ? db.acopios.find((a) => a.id === np.acopioId) : undefined;
  const lista = cliente?.listaPreciosId ?? "lst_gen";
  const desdeNP = React.useCallback(() => np.items.map<Linea>((i) => ({ id: i.id, productoId: i.productoId, obraId: i.obraId, cantidad: i.cantidad, precio: i.precioUnitario, descuentoPct: i.descuentoPct ?? 0, unidadVenta: i.unidadVenta })), [np.items]);
  const [items, setItems] = React.useState<Linea[]>(desdeNP);
  const [obs, setObs] = React.useState(np.observaciones ?? "");
  const [entregarAhora, setEntregarAhora] = React.useState(false);
  const [facturar, setFacturar] = React.useState(true);
  const [guardando, setGuardando] = React.useState(false);
  React.useEffect(() => {
    if (open) {
      setItems(desdeNP());
      setObs(np.observaciones ?? "");
      setEntregarAhora(false);
      setFacturar(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const facturada = db.comprobantes.some((c) => np.comprobanteIds.includes(c.id) && c.tipo === "FACTURA" && c.estado !== "ANULADO");
  const fact = React.useMemo(() => facturadoPorLinea(np, db.comprobantes), [np, db.comprobantes]);
  const previa = (id: string) => np.items.find((i) => i.id === id);
  const enRemitoAbierto = (itemId: string) =>
    db.remitos.filter((r) => r.notaPedidoId === np.id && (r.estado === "INICIAL" || r.estado === "PICKING")).reduce((a, r) => a + r.items.filter((x) => x.itemNPId === itemId).reduce((b, x) => b + x.cantidad, 0), 0);
  const ivaPct = acopio || np.circuito === 2 ? 0 : db.config.ivaPct;
  const t = calcularTotales(items.map((i) => ({ cantidad: i.cantidad, precioUnitario: i.precio ?? 0, descuentoPct: i.descuentoPct })), acopio ? 0 : np.descuentoPct, ivaPct);
  const total = acopio ? t.subtotal : t.total;
  const diferencia = Math.round((total - np.total) * 100) / 100;
  const hayNuevo = items.some((i) => !previa(i.id) || i.cantidad > (previa(i.id)?.cantidad ?? 0) + 1e-9);

  // Lo que se agrega frente a lo que ya estaba (por artículo), para avisar si falta stock.
  const agregado = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) m.set(i.productoId, (m.get(i.productoId) ?? 0) + i.cantidad);
    for (const i of np.items) m.set(i.productoId, (m.get(i.productoId) ?? 0) - i.cantidad);
    return m;
  }, [items, np.items]);

  const guardar = async () => {
    setGuardando(true);
    const r = await medir("modificarVenta", { clienteId: np.clienteId, productoIds: items.map((i) => i.productoId), depositoIds: [np.depositoId], acopioId: np.acopioId, notaPedidoId: np.id }, () =>
      useStore.getState().modificarVenta(
        np.id,
        { items: items.map((i) => ({ id: i.id, productoId: i.productoId, obraId: i.obraId, cantidad: i.cantidad, precioUnitario: i.precio ?? 0, descuentoPct: i.descuentoPct, unidadVenta: i.unidadVenta })), observaciones: obs },
        { facturar, entregarAhora },
      ),
    );
    setGuardando(false);
    if (!r.ok) return toast.error(r.error);
    const partes = [
      r.data.facturaNumero ? `Factura ${r.data.facturaNumero} por lo agregado` : "",
      r.data.remitoNumero ? `remito ${r.data.remitoNumero} entregado` : "",
      r.data.sinStock?.length ? `sin stock (queda pendiente de entrega): ${r.data.sinStock.join(", ")}` : "",
      r.data.porFacturar ? "lo agregado queda por facturar" : "",
    ].filter(Boolean);
    toast.success(`Venta ${r.data.numero} modificada`, {
      description: partes.join(" · ") || undefined,
      action: r.data.remitoId ? { label: "Ver remito", onClick: () => router.push(`/remitos/${r.data.remitoId}`) } : undefined,
    });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="xl"
        title={`Modificar venta ${np.numero}`}
        description={`${cliente?.razonSocial ?? ""} · Agregá artículos o cambiá cantidades. Lo entregado o facturado no se puede bajar: para eso usá Devolución.`}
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
          <ItemsGrid<Linea>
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
            filtroProductos={acopio ? (p) => acopio.preciosCongelados.some((c) => c.productoId === p.id) : undefined}
            precioDe={acopio ? (p) => precioCongelado(acopio, p.id)?.precio : undefined}
            precioFijo={(i) => (acopio ? `Precio congelado del acopio ${acopio.numero}` : (fact.get(i.id) ?? 0) > 0 ? "Ya facturado: el precio no se puede cambiar" : undefined)}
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
                const minimo = prev.entregados + (prev.devueltos ?? 0) + enRemitoAbierto(prev.id);
                const f = fact.get(prev.id) ?? 0;
                if (i.cantidad < minimo - 1e-9) return { texto: `Ya hay ${minimo} entregado, devuelto o en remito: no se puede bajar de eso`, tono: "danger" };
                if (i.cantidad < f - 1e-9) return { texto: `Hay ${f} facturado: para bajarlo registrá una devolución`, tono: "danger" };
              }
              const extra = agregado.get(p.id) ?? 0;
              if (extra > 1e-9 && extra > posicionEn(posiciones.get(p.id), np.depositoId).disponible + 1e-9) return { texto: "Sin disponible suficiente: lo agregado queda pendiente de entrega hasta que ingrese", tono: "warning" };
              if (!prev) return { texto: "Nueva línea", tono: "muted" };
              return undefined;
            }}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Observaciones" htmlFor="mv-obs">
              <Textarea id="mv-obs" rows={2} value={obs} onChange={(e) => setObs(e.target.value)} />
            </FormField>
            <div className="space-y-2 rounded-control border border-border p-3 text-[13px]">
              <div className="flex justify-between"><span className="text-muted">Total anterior</span><span className="tnum">{formatMoney(np.total)}</span></div>
              <div className="flex justify-between font-semibold"><span>Total nuevo</span><span className="tnum">{formatMoney(total)}</span></div>
              {Math.abs(diferencia) > 0.009 && <div className="flex justify-between text-muted"><span>Diferencia</span><span className="tnum">{diferencia > 0 ? "+ " : "− "}{formatMoney(Math.abs(diferencia))}</span></div>}
              {hayNuevo && (
                <label className="flex items-center gap-2 pt-1"><Switch checked={entregarAhora} onCheckedChange={setEntregarAhora} /> Se lleva ahora lo agregado (si hay stock)</label>
              )}
              {facturada && !acopio && hayNuevo && puedeFacturar && (
                <label className="flex items-center gap-2"><Switch checked={facturar} onCheckedChange={setFacturar} /> Facturar lo agregado ({np.circuito === 1 ? "F1" : "F2"} complementaria)</label>
              )}
              {facturada && !acopio && hayNuevo && !puedeFacturar && <p className="text-[12px] text-muted">La venta ya está facturada: lo agregado queda para que Administración lo facture.</p>}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
