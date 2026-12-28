"use client";
/**
 * Configuración → Razones sociales y bancos (multiempresa). Las razones sociales (Aceros RNF,
 * San Cayetano…) y los bancos / billeteras se cargan acá y se eligen A MANO en cada venta, compra,
 * cobro y pago: un banco no queda atado a una razón social.
 */
import * as React from "react";
import { toast } from "sonner";
import { Building2, Landmark, Plus, Save, Trash2 } from "lucide-react";
import { useStore } from "@/store";
import { useDb } from "@/store/selectors";
import type { Banco, CondicionIVA, RazonSocial } from "@/domain/types";
import { formatearCUIT } from "@/domain/cuit";
import { CONDICION_IVA_LABEL, opciones } from "@/domain/estados";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, NumberInput, DateInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { FormField } from "@/components/ui/form-field";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { Impacto } from "@/capacitacion";
import { formatDate, formatMoney } from "@/lib/format";
import { diaLocal } from "@/lib/periodos";

const deInput = (v: string) => {
  const [y, m, d] = v.split("-").map(Number);
  return new Date(y, m - 1, d, 12).toISOString();
};

export function EmpresasYBancos() {
  const db = useDb();
  const [rs, setRs] = React.useState<RazonSocial | "nueva" | null>(null);
  const [banco, setBanco] = React.useState<Banco | "nuevo" | null>(null);
  const razones = [...(db.razonesSociales ?? [])].sort((a, b) => a.orden - b.orden);
  const bancos = [...(db.bancos ?? [])].sort((a, b) => a.orden - b.orden);

  const eliminar = async (tipo: "rs" | "banco", id: string, nombre: string) => {
    const r = tipo === "rs" ? await useStore.getState().eliminarRazonSocial(id) : await useStore.getState().eliminarBanco(id);
    if (r.ok) toast.success(`${nombre} eliminado`);
    else toast.error(r.error);
  };

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Razones sociales</CardTitle>
          <Button size="sm" onClick={() => setRs("nueva")}><Plus /> Nueva razón social</Button>
        </CardHeader>
        <CardContent className="pt-0">
          {razones.length === 0 ? (
            <EmptyState icono={Building2} titulo="Sin razones sociales" descripcion="Cargá Aceros RNF, San Cayetano y las que hagan falta: después se eligen en cada venta, compra, cobro y pago." accion={<Button size="sm" onClick={() => setRs("nueva")}><Plus /> Nueva razón social</Button>} />
          ) : (
            <ul className="divide-y divide-border rounded-control border border-border">
              {razones.map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-3 py-2 text-[13px]">
                  <button type="button" className="flex-1 text-left" onClick={() => setRs(r)}>
                    <span className="font-medium">{r.nombre}</span>
                    <span className="block text-[12px] text-muted">{[r.cuit && formatearCUIT(r.cuit), r.condicionIVA && CONDICION_IVA_LABEL[r.condicionIVA], r.direccion].filter(Boolean).join(" · ") || "Sin datos fiscales"}</span>
                  </button>
                  {!r.activa && <Badge variant="neutral">De baja</Badge>}
                  <Button size="icon-sm" variant="ghost" aria-label={`Eliminar ${r.nombre}`} onClick={() => eliminar("rs", r.id, r.nombre)}><Trash2 className="text-muted" /></Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Bancos y billeteras</CardTitle>
          <Button size="sm" onClick={() => setBanco("nuevo")}><Plus /> Nuevo banco</Button>
        </CardHeader>
        <CardContent className="pt-0">
          {bancos.length === 0 ? (
            <EmptyState icono={Landmark} titulo="Sin bancos" descripcion="Cargá Galicia, Provincia, Santander, Francés, Mercado Pago… Al cobrar o pagar se elige a qué banco entra o de cuál sale." accion={<Button size="sm" onClick={() => setBanco("nuevo")}><Plus /> Nuevo banco</Button>} />
          ) : (
            <ul className="divide-y divide-border rounded-control border border-border">
              {bancos.map((b) => (
                <li key={b.id} className="flex items-center gap-3 px-3 py-2 text-[13px]">
                  <button type="button" className="flex-1 text-left" onClick={() => setBanco(b)}>
                    <span className="font-medium">{b.nombre}</span>
                    <span className="block text-[12px] text-muted">{[b.descripcion, b.saldoInicial ? `Saldo inicial ${formatMoney(b.saldoInicial)}${b.saldoInicialFecha ? ` al ${formatDate(b.saldoInicialFecha)}` : ""}` : undefined].filter(Boolean).join(" · ") || "—"}</span>
                  </button>
                  {!b.activo && <Badge variant="neutral">De baja</Badge>}
                  <Button size="icon-sm" variant="ghost" aria-label={`Eliminar ${b.nombre}`} onClick={() => eliminar("banco", b.id, b.nombre)}><Trash2 className="text-muted" /></Button>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-[12px] text-muted">Los bancos no quedan atados a una razón social: en cada cobro o pago se eligen los dos.</p>
        </CardContent>
      </Card>

      {rs && <RazonSocialDialog rs={rs === "nueva" ? undefined : rs} onClose={() => setRs(null)} />}
      {banco && <BancoDialog banco={banco === "nuevo" ? undefined : banco} onClose={() => setBanco(null)} />}
    </div>
  );
}

function RazonSocialDialog({ rs, onClose }: { rs?: RazonSocial; onClose: () => void }) {
  const [f, setF] = React.useState({ nombre: rs?.nombre ?? "", cuit: rs?.cuit ? formatearCUIT(rs.cuit) : "", condicionIVA: (rs?.condicionIVA ?? "RI") as CondicionIVA, direccion: rs?.direccion ?? "", activa: rs?.activa ?? true });
  const [guardando, setGuardando] = React.useState(false);
  const guardar = async () => {
    setGuardando(true);
    const r = await useStore.getState().guardarRazonSocial({ nombre: f.nombre, cuit: f.cuit || undefined, condicionIVA: f.condicionIVA, direccion: f.direccion || undefined, activa: f.activa }, rs?.id);
    setGuardando(false);
    if (!r.ok) return toast.error(r.error);
    toast.success("Razón social guardada");
    onClose();
  };
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={rs ? `Editar ${rs.nombre}` : "Nueva razón social"}
        footer={
          <>
            <Impacto accion="guardarRazonSocial" />
            <Button variant="secondary" onClick={onClose}>Cancelar</Button>
            <Button loading={guardando} onClick={guardar}><Save /> Guardar</Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Nombre" required htmlFor="rs-n" className="sm:col-span-2"><Input id="rs-n" value={f.nombre} placeholder="Ej. San Cayetano S.R.L." onChange={(e) => setF({ ...f, nombre: e.target.value })} /></FormField>
          <FormField label="CUIT" htmlFor="rs-c"><Input id="rs-c" value={f.cuit} placeholder="30-12345678-9" onChange={(e) => setF({ ...f, cuit: e.target.value })} /></FormField>
          <FormField label="Condición frente al IVA"><Select aria-label="Condición frente al IVA" value={f.condicionIVA} onValueChange={(v) => setF({ ...f, condicionIVA: v as CondicionIVA })} options={opciones(CONDICION_IVA_LABEL)} /></FormField>
          <FormField label="Dirección" htmlFor="rs-d" className="sm:col-span-2"><Input id="rs-d" value={f.direccion} onChange={(e) => setF({ ...f, direccion: e.target.value })} /></FormField>
          <label className="flex items-center gap-2 text-[13px]"><Switch checked={f.activa} onCheckedChange={(v) => setF({ ...f, activa: v })} /> Activa (se puede elegir en los documentos)</label>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function BancoDialog({ banco, onClose }: { banco?: Banco; onClose: () => void }) {
  // Un banco sin fecha de saldo inicial cuenta todos sus movimientos: al editarlo no se le pone una sola.
  const fechaInicial = banco ? (banco.saldoInicialFecha ? diaLocal(banco.saldoInicialFecha) : "") : diaLocal(new Date());
  const [f, setF] = React.useState({ nombre: banco?.nombre ?? "", descripcion: banco?.descripcion ?? "", saldoInicial: banco?.saldoInicial ?? 0, fecha: fechaInicial, razonSocialId: banco?.razonSocialId ?? "", activo: banco?.activo ?? true });
  const razones = (useDb().razonesSociales ?? []).filter((r) => r.activa || r.id === banco?.razonSocialId);
  const [guardando, setGuardando] = React.useState(false);
  const guardar = async () => {
    setGuardando(true);
    const r = await useStore.getState().guardarBanco({ nombre: f.nombre, descripcion: f.descripcion || undefined, saldoInicial: f.saldoInicial, saldoInicialFecha: banco && f.fecha === fechaInicial ? banco.saldoInicialFecha : f.fecha ? deInput(f.fecha) : undefined, razonSocialId: f.razonSocialId || undefined, activo: f.activo }, banco?.id);
    setGuardando(false);
    if (!r.ok) return toast.error(r.error);
    toast.success("Banco guardado");
    onClose();
  };
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={banco ? `Editar ${banco.nombre}` : "Nuevo banco o billetera"}
        footer={
          <>
            <Impacto accion="guardarBanco" />
            <Button variant="secondary" onClick={onClose}>Cancelar</Button>
            <Button loading={guardando} onClick={guardar}><Save /> Guardar</Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Nombre" required htmlFor="b-n" className="sm:col-span-2"><Input id="b-n" value={f.nombre} placeholder="Ej. Banco Galicia, Mercado Pago" onChange={(e) => setF({ ...f, nombre: e.target.value })} /></FormField>
          <FormField label="CBU, alias o número de cuenta" htmlFor="b-d" className="sm:col-span-2"><Input id="b-d" value={f.descripcion} onChange={(e) => setF({ ...f, descripcion: e.target.value })} /></FormField>
          <FormField label="Saldo inicial" htmlFor="b-s" hint="Lo que había en la cuenta al empezar a usar el sistema"><NumberInput id="b-s" value={f.saldoInicial} onValueChange={(v) => setF({ ...f, saldoInicial: v })} /></FormField>
          <FormField label="Al día" htmlFor="b-f" hint="Los movimientos anteriores a esta fecha no suman al saldo. Vacío: suman todos."><DateInput id="b-f" value={f.fecha} onChange={(e) => setF({ ...f, fecha: e.target.value })} /></FormField>
          <FormField label="Titular de la cuenta" className="sm:col-span-2" hint="Solo para ver los saldos agrupados por empresa en la posición financiera"><Select aria-label="Titular de la cuenta" value={f.razonSocialId || "_"} onValueChange={(v) => setF({ ...f, razonSocialId: v === "_" ? "" : v })} options={[{ value: "_", label: "Sin indicar" }, ...razones.map((r) => ({ value: r.id, label: r.nombre }))]} /></FormField>
          <label className="flex items-center gap-2 text-[13px]"><Switch checked={f.activo} onCheckedChange={(v) => setF({ ...f, activo: v })} /> Activo (se puede elegir al cobrar y pagar)</label>
        </div>
      </DialogContent>
    </Dialog>
  );
}
