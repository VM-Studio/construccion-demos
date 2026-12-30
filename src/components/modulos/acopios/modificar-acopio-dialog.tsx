"use client";
import { round2 as r2 } from "@/lib/redondeo";
/**
 * Modificar un acopio ya creado: el comentario de cada artículo (sale debajo en la constancia),
 * obras, observaciones y, si hace falta, artículos, cantidades y precios (o el importe si es solo
 * por importe). Lo ya retirado no se puede bajar ni cambiar de precio (lo valida el servidor).
 */
import * as React from "react";
import { toast } from "sonner";
import { Info, Pencil, Plus } from "lucide-react";
import { useStore } from "@/store";
import { useAcopiosResumen, useDb } from "@/store/selectors";
import type { Acopio, Producto } from "@/domain/types";
import { articulosAcopiados, precioCongelado } from "@/domain/acopios";
import { precioLista } from "@/domain/precios";
import { medir } from "@/capacitacion";
import { ItemsGrid, type LineaBase } from "@/components/shared/items-grid";
import { NuevaObraDialog } from "@/components/shared/obra-select";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FormField } from "@/components/ui/form-field";
import { NumberInput, Textarea } from "@/components/ui/input";
import { formatMoney } from "@/lib/format";
import { presentarAcopiado } from "@/lib/lineas";
import { sumaLineas } from "@/domain/unidades";
import { cn, newId } from "@/lib/utils";


export function ModificarAcopioDialog({ acopio, open, onOpenChange }: { acopio: Acopio; open: boolean; onOpenChange: (v: boolean) => void }) {
  const db = useDb();
  const res = useAcopiosResumen().find((r) => r.acopio.id === acopio.id);
  const porArticulos = !!acopio.items?.length;
  const desdeAcopio = React.useCallback(
    () => (acopio.items ?? []).map<LineaBase>((i) => ({ id: newId("l"), productoId: i.productoId, cantidad: i.cantidad, unidadVenta: i.unidadVenta, cantidadVenta: i.cantidadVenta, precio: i.precio, observacion: i.observacion })),
    [acopio.items],
  );
  const [items, setItems] = React.useState<LineaBase[]>(desdeAcopio);
  const [importeManual, setImporte] = React.useState(acopio.importe);
  const [obraIds, setObraIds] = React.useState<string[]>(acopio.obraIds);
  const [obs, setObs] = React.useState(acopio.observaciones ?? "");
  const [nuevaObra, setNuevaObra] = React.useState(false);
  const [guardando, setGuardando] = React.useState(false);
  React.useEffect(() => {
    if (!open) return;
    setItems(desdeAcopio());
    setImporte(acopio.importe);
    setObraIds(acopio.obraIds);
    setObs(acopio.observaciones ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Lo ya retirado de cada artículo: no se puede quitar, bajar de esa cantidad ni cambiar de precio.
  const retirado = React.useMemo(() => new Map(articulosAcopiados(acopio, db.notasPedido, db.devoluciones, db.productos).map((a) => [a.productoId, a])), [acopio, db.notasPedido, db.devoluciones, db.productos]);
  const ret = (pid: string) => retirado.get(pid)?.retirado ?? 0;
  const textoRetirado = (pid: string) => (retirado.has(pid) ? presentarAcopiado(retirado.get(pid)!, prod(pid)).retirado : "0");
  const prod = (pid: string) => db.productos.find((p) => p.id === pid);
  const importe = porArticulos ? sumaLineas(items, prod) : importeManual;
  const diferencia = r2(importe - acopio.importe);
  const conIIBB = r2(importe * (1 + (acopio.alicuotaIIBBPct || 0) / 100));
  const difFactura = r2(conIIBB - acopio.importeConIIBB);
  const saldoLuego = r2((res?.saldo ?? 0) + diferencia);
  const factura = db.comprobantes.find((c) => acopio.comprobanteIds.includes(c.id) && c.tipo === "FACTURA" && c.estado !== "ANULADO");
  const interna = !!factura && factura.circuito === 2 && (factura.arcaEstado ?? "NO_APLICA") === "NO_APLICA";
  const queFactura =
    Math.abs(difFactura) < 0.01
      ? null
      : interna && factura && factura.saldoPendiente + difFactura >= -0.009
        ? `La factura ${factura.numero} se corrige a ${formatMoney(factura.total + difFactura)}.`
        : difFactura > 0
          ? `Sale una factura complementaria por ${formatMoney(difFactura)}.`
          : `Sale una nota de crédito por ${formatMoney(-difFactura)}: se descuenta de lo que debe y, si ya pagó, le queda a favor.`;
  const errores = [
    ...items.filter((i) => i.cantidad < ret(i.productoId) - 0.0005).map((i) => `${prod(i.productoId)?.nombre}: ya retiró ${textoRetirado(i.productoId)}`),
    ...(saldoLuego < -0.009 ? [`Ya retiró más de eso: el saldo quedaría en ${formatMoney(saldoLuego)}`] : []),
  ];
  const obrasCliente = db.obras.filter((o) => o.clienteId === acopio.clienteId && (o.activa || acopio.obraIds.includes(o.id)));

  const guardar = async () => {
    setGuardando(true);
    const r = await medir("modificarAcopio", { clienteId: acopio.clienteId, acopioId: acopio.id }, () =>
      useStore.getState().modificarAcopio(acopio.id, {
        obraIds,
        observaciones: obs,
        ...(porArticulos ? { items: items.map((i) => ({ productoId: i.productoId, cantidad: i.cantidad, unidadVenta: i.unidadVenta, cantidadVenta: i.cantidadVenta, precio: i.precio ?? 0, observacion: i.observacion?.trim() || undefined })) } : { importe: importeManual }),
      }),
    );
    setGuardando(false);
    if (!r.ok) return toast.error(r.error);
    const partes = [
      r.data.facturaCorregida ? `factura ${r.data.facturaCorregida} corregida` : "",
      r.data.facturaNumero ? `factura ${r.data.facturaNumero} por la diferencia` : "",
      r.data.notaCreditoNumero ? `nota de crédito ${r.data.notaCreditoNumero}` : "",
    ].filter(Boolean);
    toast.success(`Acopio ${r.data.numero} modificado`, { description: partes.join(" · ") || undefined });
    onOpenChange(false);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          size="xl"
          title={`Modificar acopio ${acopio.numero}`}
          description="Agregá un comentario debajo de cada artículo o corregí lo que todavía está en el acopio. Lo ya retirado no se toca."
          footer={
            <>
              <Button variant="secondary" onClick={() => onOpenChange(false)}>Cancelar</Button>
              <Button loading={guardando} disabled={guardando || errores.length > 0 || !obraIds.length || !(importe > 0) || (porArticulos && !items.length)} onClick={guardar}>
                <Pencil /> Guardar cambios
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            {porArticulos ? (
              <ItemsGrid
                items={items}
                onChange={setItems}
                observacionLinea={{ max: 200, etiqueta: "Comentario", placeholder: "Comentario que sale debajo del artículo (ej. para la losa del 1er piso)" }}
                crearItem={(p: Producto) => ({ id: newId("l"), productoId: p.id, cantidad: 1, precio: precioCongelado(acopio, p.id)?.precio || precioLista(p.id, acopio.listaPreciosBaseId, db) })}
                listaId={acopio.listaPreciosBaseId}
                conDescuento={false}
                precioLabel="Precio congelado"
                filtroProductos={(p) => p.activo && p.unidadNegocioId === acopio.unidadNegocioId}
                precioDe={(p) => precioCongelado(acopio, p.id)?.precio}
                precioFijo={(i) => (ret(i.productoId) > 0.0005 ? "Ya tiene retiros a este precio: no se puede cambiar" : undefined)}
                fijo={(i) => (ret(i.productoId) > 0.0005 ? "Ya tiene retiros: no se puede quitar del acopio" : undefined)}
                avisoLinea={(i) => {
                  const r = ret(i.productoId);
                  if (r <= 0.0005) return acopio.items?.some((x) => x.productoId === i.productoId) ? undefined : { texto: "Artículo nuevo en el acopio", tono: "muted" };
                  return { texto: `Ya retiró ${textoRetirado(i.productoId)}: no puede quedar con menos`, tono: i.cantidad < r - 0.0005 ? "danger" : "muted" };
                }}
                ocultarTotales
                vacio="Dejá al menos un artículo acopiado."
              />
            ) : (
              <FormField label="Importe del acopio" htmlFor="ma-imp" hint={`Ya retiró ${formatMoney(res?.retirado ?? 0)}: no puede quedar por debajo`}>
                <NumberInput id="ma-imp" value={importeManual} min={0} onValueChange={setImporte} className="max-w-[220px]" />
              </FormField>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-3">
                <FormField label="Obras">
                  <div className="flex flex-wrap gap-2">
                    {obrasCliente.map((o) => (
                      <label key={o.id} className={cn("flex h-8 items-center gap-2 rounded-control border px-2.5 text-[12.5px]", obraIds.includes(o.id) ? "border-ink bg-subtle" : "border-border")}>
                        <Checkbox checked={obraIds.includes(o.id)} onCheckedChange={(v) => setObraIds(v ? [...obraIds, o.id] : obraIds.filter((x) => x !== o.id))} aria-label={o.nombre} /> {o.nombre}
                      </label>
                    ))}
                    <Button size="sm" variant="ghost" onClick={() => setNuevaObra(true)}><Plus /> Nueva obra</Button>
                  </div>
                </FormField>
                <FormField label="Observaciones" htmlFor="ma-obs">
                  <Textarea id="ma-obs" rows={2} value={obs} onChange={(e) => setObs(e.target.value)} />
                </FormField>
              </div>
              <div className="space-y-2 self-start rounded-control border border-border p-3 text-[13px]">
                <div className="flex justify-between"><span className="text-muted">Importe anterior</span><span className="tnum">{formatMoney(acopio.importe)}</span></div>
                <div className="flex justify-between font-semibold"><span>Importe nuevo</span><span className="tnum">{formatMoney(importe)}</span></div>
                {Math.abs(diferencia) > 0.009 && (
                  <>
                    <div className="flex justify-between text-muted"><span>Diferencia</span><span className="tnum">{diferencia > 0 ? "+ " : "− "}{formatMoney(Math.abs(diferencia))}</span></div>
                    <div className="flex justify-between text-muted"><span>Saldo disponible luego</span><span className={cn("tnum", saldoLuego < 0 ? "text-danger" : "text-ink")}>{formatMoney(saldoLuego)}</span></div>
                  </>
                )}
                {queFactura && (
                  <p className="flex items-start gap-2 border-t border-border pt-2 text-[12px] text-muted">
                    <Info className="mt-0.5 size-3.5 shrink-0" /> {queFactura}
                  </p>
                )}
                {errores.map((e) => <p key={e} className="text-[12px] text-danger">{e}</p>)}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <NuevaObraDialog clienteId={acopio.clienteId} open={nuevaObra} onOpenChange={setNuevaObra} onCreada={(id) => setObraIds((x) => [...x, id])} />
    </>
  );
}
