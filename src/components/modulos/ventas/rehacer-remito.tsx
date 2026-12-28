"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RefreshCw } from "lucide-react";
import { useStore } from "@/store";
import { useDb, usePuede } from "@/store/selectors";
import type { NotaPedido } from "@/domain/types";
import { ventaNeta } from "@/domain/ventas";
import { lineasPendientes } from "@/domain/stock";
import { medir } from "@/capacitacion";
import { presentarLinea } from "@/lib/lineas";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";

/**
 * Rehacer el remito de una venta que se modificó con devolución: se anulan el remito y el de
 * devolución y sale uno solo con lo que la venta tiene hoy. Solo aparece si hay algo para rehacer.
 */
export function RehacerRemito({ np, variant = "secondary" }: { np: NotaPedido; variant?: "secondary" | "ghost" }) {
  const db = useDb();
  const router = useRouter();
  const puedeVentas = usePuede("ventas.editar");
  const puedeAcopios = usePuede("acopios.editar");
  const [open, setOpen] = React.useState(false);
  const [incluir, setIncluir] = React.useState(true);
  const [guardando, setGuardando] = React.useState(false);
  const delaVenta = db.remitos.filter((r) => r.notaPedidoId === np.id && r.estado === "HECHO");
  const rds = delaVenta.filter((r) => r.tipo === "DEVOLUCION");
  const rms = delaVenta.filter((r) => r.tipo !== "DEVOLUCION");
  const hayPendiente = React.useMemo(() => lineasPendientes([np], db.remitos).length > 0, [np, db.remitos]);
  if (np.estado === "ANULADA" || np.estado === "BORRADOR" || !rds.length || !rms.length || !(np.origen === "ACOPIO" ? puedeAcopios : puedeVentas)) return null;

  const rehacer = async () => {
    setGuardando(true);
    const r = await medir("rehacerRemitos", { clienteId: np.clienteId, notaPedidoId: np.id, acopioId: np.acopioId, productoIds: np.items.map((i) => i.productoId), depositoIds: [np.depositoId] }, () => useStore.getState().rehacerRemitos(np.id, { incluirPendiente: hayPendiente && incluir }));
    setGuardando(false);
    if (!r.ok) return toast.error(r.error);
    const id = r.data.remitoId;
    toast.success(r.data.remitoNumero ? `Remito nuevo ${r.data.remitoNumero}` : "Remitos anulados", {
      description: r.data.sinStock ? "Lo que no tiene stock quedó pendiente de entrega." : "Los anteriores quedaron anulados.",
      duration: 10000,
      action: id ? { label: "Ver remito", onClick: () => router.push(`/remitos/${id}`) } : undefined,
    });
    setOpen(false);
  };

  return (
    <>
      <Button variant={variant} onClick={() => { setIncluir(true); setOpen(true); }}><RefreshCw /> Rehacer remito</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title={`Rehacer el remito de ${np.numero}`}
          description="Se anulan los remitos de abajo y sale uno nuevo con la venta como quedó. La factura y la cuenta del cliente no cambian."
          footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancelar</Button><Button loading={guardando} onClick={rehacer}><RefreshCw /> Rehacer remito</Button></>}
        >
          <div className="space-y-3 text-[13px]">
            <p><span className="text-muted">Quedan anulados: </span><span className="font-mono text-[12px]">{[...rms.filter((r) => r.items.some((i) => rds.some((d) => d.items.some((x) => x.itemNPId === i.itemNPId)))), ...rds].map((r) => r.numero).join(", ")}</span></p>
            <ul className="divide-y divide-border rounded-control border border-border">
              {ventaNeta(np).items.map((i) => {
                const p = db.productos.find((x) => x.id === i.productoId);
                return <li key={i.id} className="flex justify-between gap-3 px-3 py-1.5"><span>{p?.nombre}</span><span className="tnum">{presentarLinea(i, p).texto}</span></li>;
              })}
            </ul>
            {hayPendiente && <label className="flex items-center gap-2"><Switch checked={incluir} onCheckedChange={setIncluir} /> Incluir también lo que falta entregar (si hay stock)</label>}
            <p className="text-[12px] text-muted">Usalo solo si la venta estaba mal cargada. Si el cliente devolvió mercadería de verdad, dejá el remito de devolución.</p>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
