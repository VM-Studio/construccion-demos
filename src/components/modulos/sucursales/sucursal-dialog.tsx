"use client";
/** Alta, edición y baja de una sucursal (con su depósito principal). Se usa en Sucursales y en Configuración. */
import * as React from "react";
import { toast } from "sonner";
import { Save, Trash2 } from "lucide-react";
import { useStore } from "@/store";
import { useDb } from "@/store/selectors";
import type { Deposito, Sucursal } from "@/domain/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Impacto, medir } from "@/capacitacion";

export function SucursalDialog({ sucursal, onClose, onGuardada }: { sucursal?: Sucursal; onClose: () => void; onGuardada?: (id: string) => void }) {
  const db = useDb();
  const dep = db.depositos.find((d) => d.id === sucursal?.depositoId);
  const libre = (n: number, largo: number, usados: string[]) => {
    let k = n;
    while (usados.includes(String(k).padStart(largo, "0"))) k++;
    return String(k).padStart(largo, "0");
  };
  const [f, setF] = React.useState(() => ({
    nombre: sucursal?.nombre ?? "",
    direccion: sucursal?.direccion ?? "",
    telefono: sucursal?.telefono ?? "",
    puntoVenta: sucursal?.puntoVenta ?? libre(db.sucursales.length + 1, 4, db.sucursales.map((s) => s.puntoVenta)),
    puntoVentaRemito: sucursal?.puntoVentaRemito ?? libre(db.sucursales.length + 20, 5, db.sucursales.map((s) => s.puntoVentaRemito)),
    depositoNombre: dep?.nombre ?? "",
    depositoDireccion: dep?.direccion ?? "",
    posiciones: dep?.posiciones ?? ["Playa", "Mostrador"],
  }));
  const [cargando, setCargando] = React.useState(false);
  const [eliminar, setEliminar] = React.useState(false);
  const guardar = async () => {
    setCargando(true);
    const r = await medir("guardarSucursal", {}, () => useStore.getState().guardarSucursal({ ...f, posiciones: f.posiciones.map((p) => p.trim()).filter(Boolean) }, sucursal?.id));
    setCargando(false);
    if (!r.ok) return toast.error(r.error);
    toast.success(sucursal ? "Sucursal guardada" : "Sucursal creada con su depósito");
    onClose();
    if (typeof r.data === "string") onGuardada?.(r.data);
  };
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        size="lg"
        title={sucursal ? `Editar ${sucursal.nombre}` : "Nueva sucursal"}
        description={sucursal ? undefined : "Se crea con su depósito principal y su propio punto de venta para facturas, recibos y remitos."}
        footer={
          <>
            <Impacto accion="guardarSucursal" />
            {sucursal && db.sucursales.length > 1 && <Button variant="ghost" onClick={() => setEliminar(true)}><Trash2 /> Eliminar</Button>}
            <Button variant="secondary" onClick={onClose}>Cancelar</Button>
            <Button loading={cargando} disabled={!f.nombre.trim()} onClick={guardar}><Save /> Guardar</Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Nombre" required htmlFor="s-n"><Input id="s-n" value={f.nombre} placeholder="Ej. Sucursal Boca" onChange={(e) => setF({ ...f, nombre: e.target.value })} /></FormField>
          <FormField label="Punto de venta fiscal" htmlFor="s-pv" hint="Numera facturas, notas de crédito y recibos"><Input id="s-pv" value={f.puntoVenta} onChange={(e) => setF({ ...f, puntoVenta: e.target.value.replace(/\D/g, "").slice(0, 4) })} /></FormField>
          <FormField label="Punto de venta de remitos" htmlFor="s-pvr" hint="Numera los remitos (RM1 / RM2)"><Input id="s-pvr" value={f.puntoVentaRemito} onChange={(e) => setF({ ...f, puntoVentaRemito: e.target.value.replace(/\D/g, "").slice(0, 5) })} /></FormField>
          <FormField label="Posiciones de carga del depósito" htmlFor="s-pos" hint="Separadas por coma, ej. Playa 1, Galpón 2, Mostrador"><Input id="s-pos" value={f.posiciones.join(", ")} onChange={(e) => setF({ ...f, posiciones: e.target.value.split(",").map((x) => x.trimStart()) })} /></FormField>
          <FormField label="Dirección" htmlFor="s-d"><Input id="s-d" value={f.direccion} onChange={(e) => setF({ ...f, direccion: e.target.value })} /></FormField>
          <FormField label="Teléfono" htmlFor="s-t"><Input id="s-t" value={f.telefono} onChange={(e) => setF({ ...f, telefono: e.target.value })} /></FormField>
          <FormField label="Depósito principal" htmlFor="s-dn"><Input id="s-dn" value={f.depositoNombre} onChange={(e) => setF({ ...f, depositoNombre: e.target.value })} placeholder={`Depósito ${f.nombre || "…"}`} /></FormField>
          <FormField label="Dirección del depósito" htmlFor="s-dd"><Input id="s-dd" value={f.depositoDireccion} onChange={(e) => setF({ ...f, depositoDireccion: e.target.value })} /></FormField>
        </div>
        {eliminar && sucursal && <EliminarSucursalDialog sucursal={sucursal} onClose={() => setEliminar(false)} onEliminada={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

export function EliminarSucursalDialog({ sucursal, onClose, onEliminada }: { sucursal: Sucursal; onClose: () => void; onEliminada?: () => void }) {
  const [cargando, setCargando] = React.useState(false);
  const eliminar = async () => {
    setCargando(true);
    const r = await medir("eliminarSucursal", {}, () => useStore.getState().eliminarSucursal(sucursal.id));
    setCargando(false);
    if (!r.ok) return toast.error(r.error, { duration: 8000 });
    toast.success(`${sucursal.nombre} eliminada`);
    onClose();
    onEliminada?.();
  };
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        size="sm"
        title={`Eliminar ${sucursal.nombre}`}
        footer={<><Impacto accion="eliminarSucursal" /><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="danger" loading={cargando} onClick={eliminar}><Trash2 /> Eliminar</Button></>}
      >
        <p className="text-[13px]">Se elimina la sucursal con su depósito. Solo se puede si nunca se usó: sin ventas, remitos, compras, cajas, usuarios asignados ni mercadería.</p>
        <p className="mt-2 text-[12px] text-muted">Si ya tiene movimientos, el sistema no la borra para no perder la historia.</p>
      </DialogContent>
    </Dialog>
  );
}

export function EliminarDepositoDialog({ deposito, onClose }: { deposito: Deposito; onClose: () => void }) {
  const [cargando, setCargando] = React.useState(false);
  const eliminar = async () => {
    setCargando(true);
    const r = await medir("eliminarDeposito", {}, () => useStore.getState().eliminarDeposito(deposito.id));
    setCargando(false);
    if (!r.ok) return toast.error(r.error, { duration: 8000 });
    toast.success(`${deposito.nombre} eliminado`);
    onClose();
  };
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent size="sm" title={`Eliminar ${deposito.nombre}`} footer={<><Impacto accion="eliminarDeposito" /><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="danger" loading={cargando} onClick={eliminar}><Trash2 /> Eliminar</Button></>}>
        <p className="text-[13px]">Solo se puede si el depósito nunca se usó y no tiene mercadería.</p>
      </DialogContent>
    </Dialog>
  );
}
