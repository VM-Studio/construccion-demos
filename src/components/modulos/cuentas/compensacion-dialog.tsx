"use client";
/**
 * Compensar cuentas corrientes de alguien que es cliente y proveedor a la vez: se eligen las deudas
 * del cliente y las facturas del proveedor que se cancelan entre sí, por el mismo importe.
 * Se abre desde la cuenta corriente (cliente o proveedor), la venta o la compra.
 */
import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeftRight, Link2 } from "lucide-react";
import { useStore } from "@/store";
import { useDb } from "@/store/selectors";
import { clienteDeProveedor, deudasConProveedor, deudasDeCliente, proveedorDeCliente, repartir } from "@/domain/compensaciones";
import { TIPO_COMPROBANTE_LABEL } from "@/domain/estados";
import type { Comprobante, Imputacion } from "@/domain/types";
import { SelectorCliente, SelectorProveedor } from "@/components/shared/alta-rapida";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FormField } from "@/components/ui/form-field";
import { Input, NumberInput, DateInput } from "@/components/ui/input";
import { formatDate, formatMoney } from "@/lib/format";
import { diaLocal } from "@/lib/periodos";
import { cn } from "@/lib/utils";
import { Impacto, medir } from "@/capacitacion";

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Saldo cruzado: lo que nos debe como cliente y lo que le debemos como proveedor (para avisos y botones). */
export function useCruce(opts: { clienteId?: string; proveedorId?: string }) {
  const db = useDb();
  return React.useMemo(() => {
    const cliente = opts.clienteId ? db.clientes.find((c) => c.id === opts.clienteId) : clienteDeProveedor(db.proveedores.find((p) => p.id === opts.proveedorId), db.clientes);
    const proveedor = opts.proveedorId ? db.proveedores.find((p) => p.id === opts.proveedorId) : proveedorDeCliente(cliente, db.proveedores);
    const nosDebe = cliente ? r2(deudasDeCliente(cliente.id, db.comprobantes).reduce((a, c) => a + c.saldoPendiente, 0)) : 0;
    const leDebemos = proveedor ? r2(deudasConProveedor(proveedor.id, db.comprobantes).reduce((a, c) => a + c.saldoPendiente, 0)) : 0;
    return { cliente, proveedor, nosDebe, leDebemos, compensable: r2(Math.min(nosDebe, leDebemos)) };
  }, [db.clientes, db.proveedores, db.comprobantes, opts.clienteId, opts.proveedorId]);
}

/** Aviso con botón: el cliente también es proveedor y hay deudas de los dos lados. */
export function AvisoCompensacion({ clienteId, proveedorId, className }: { clienteId?: string; proveedorId?: string; className?: string }) {
  const cruce = useCruce({ clienteId, proveedorId });
  const [abierto, setAbierto] = React.useState(false);
  if (!cruce.cliente || !cruce.proveedor || cruce.compensable < 0.01) return null;
  return (
    <div className={cn("flex flex-wrap items-center gap-3 rounded-card border border-accent/30 bg-accent-soft px-3 py-2.5 text-[13px]", className)}>
      <ArrowLeftRight className="size-4 shrink-0 text-accent" />
      <span className="min-w-0 flex-1">
        <b>{cruce.cliente.nombreFantasia ?? cruce.cliente.razonSocial}</b> también es proveedor: nos debe <b className="tnum">{formatMoney(cruce.nosDebe)}</b> y le debemos <b className="tnum">{formatMoney(cruce.leDebemos)}</b>. Se pueden compensar hasta <b className="tnum">{formatMoney(cruce.compensable)}</b>.
      </span>
      <Button size="sm" onClick={() => setAbierto(true)}><ArrowLeftRight /> Compensar</Button>
      {abierto && <CompensacionDialog clienteId={cruce.cliente.id} proveedorId={cruce.proveedor.id} onClose={() => setAbierto(false)} />}
    </div>
  );
}

export function CompensacionDialog({ clienteId: cIni, proveedorId: pIni, onClose }: { clienteId?: string; proveedorId?: string; onClose: () => void }) {
  const db = useDb();
  const inicial = useCruce({ clienteId: cIni, proveedorId: pIni });
  const [clienteId, setClienteId] = React.useState(inicial.cliente?.id ?? "");
  const [proveedorId, setProveedorId] = React.useState(inicial.proveedor?.id ?? "");
  const cliente = db.clientes.find((c) => c.id === clienteId);
  const proveedor = db.proveedores.find((p) => p.id === proveedorId);
  const deudasC = React.useMemo(() => (clienteId ? deudasDeCliente(clienteId, db.comprobantes) : []), [clienteId, db.comprobantes]);
  const deudasP = React.useMemo(() => (proveedorId ? deudasConProveedor(proveedorId, db.comprobantes) : []), [proveedorId, db.comprobantes]);
  const totalC = r2(deudasC.reduce((a, c) => a + c.saldoPendiente, 0));
  const totalP = r2(deudasP.reduce((a, c) => a + c.saldoPendiente, 0));
  const maximo = r2(Math.min(totalC, totalP));
  const [importe, setImporte] = React.useState(0);
  const [impC, setImpC] = React.useState<Record<string, number>>({});
  const [impP, setImpP] = React.useState<Record<string, number>>({});
  const [fecha, setFecha] = React.useState(diaLocal(new Date()));
  const [obs, setObs] = React.useState("");
  const [vincular, setVincular] = React.useState(true);
  const [guardando, setGuardando] = React.useState(false);

  /** Reparte el importe entre las deudas de cada lado, de la más vieja a la más nueva. */
  const aplicarImporte = React.useCallback(
    (v: number) => {
      const imp = r2(Math.max(0, Math.min(v, maximo)));
      setImporte(imp);
      setImpC(Object.fromEntries(repartir(imp, deudasC).map((i) => [i.comprobanteId, i.importe])));
      setImpP(Object.fromEntries(repartir(imp, deudasP).map((i) => [i.comprobanteId, i.importe])));
    },
    [maximo, deudasC, deudasP],
  );
  // Al elegir cliente y proveedor, se propone compensar todo lo posible.
  React.useEffect(() => aplicarImporte(maximo), [clienteId, proveedorId]); // eslint-disable-line react-hooks/exhaustive-deps

  const sumaC = r2(Object.values(impC).reduce((a, x) => a + x, 0));
  const sumaP = r2(Object.values(impP).reduce((a, x) => a + x, 0));
  const cuadra = sumaC > 0 && Math.abs(sumaC - sumaP) < 0.01;
  const yaVinculados = !!cliente && cliente.proveedorId === proveedorId;

  const guardar = async () => {
    if (!cliente || !proveedor) return;
    const lista = (m: Record<string, number>): Imputacion[] => Object.entries(m).filter(([, v]) => v > 0).map(([comprobanteId, v]) => ({ comprobanteId, importe: r2(v) }));
    setGuardando(true);
    const hoy = diaLocal(new Date());
    const r = await medir("compensarCuentas", { clienteId, proveedorId }, () =>
      useStore.getState().compensarCuentas({ clienteId, proveedorId, fecha: fecha === hoy ? undefined : new Date(`${fecha}T12:00:00`).toISOString(), deudasCliente: lista(impC), deudasProveedor: lista(impP), observaciones: obs.trim() || undefined, vincular: vincular && !yaVinculados }),
    );
    setGuardando(false);
    if (!r.ok) return toast.error(r.error);
    toast.success(`Compensados ${formatMoney(r.data.importe)}`, { description: `Recibo ${r.data.reciboNumero} y orden de pago ${r.data.ordenPagoNumero}.`, duration: 8000 });
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        size="xl"
        title="Compensar cuentas corrientes"
        description="Lo que nos debe como cliente se cancela contra lo que le debemos como proveedor, por el mismo importe. No se mueve plata: queda un recibo y una orden de pago con medio «Compensación»."
        footer={
          <>
            <Impacto accion="compensarCuentas" />
            <Button variant="secondary" onClick={onClose}>Cancelar</Button>
            <Button onClick={guardar} disabled={!cuadra || guardando}><ArrowLeftRight /> Compensar {sumaC > 0 ? formatMoney(sumaC) : ""}</Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Cliente">
              <SelectorCliente value={clienteId} onChange={setClienteId} placeholder="Elegí el cliente…" />
            </FormField>
            <FormField label="Proveedor (la misma persona o empresa)">
              <SelectorProveedor value={proveedorId} onChange={setProveedorId} placeholder="Elegí el proveedor…" />
            </FormField>
          </div>
          {cliente && proveedor && (
            <>
              <div className="flex flex-wrap items-end gap-4 rounded-card border border-border bg-[#FAFAF8] p-3">
                <FormField label="Importe a compensar" htmlFor="cmp-imp" hint={`Hasta ${formatMoney(maximo)} (lo menor entre las dos deudas)`}>
                  <NumberInput id="cmp-imp" value={importe} min={0} onValueChange={aplicarImporte} className="w-40" />
                </FormField>
                <FormField label="Fecha" htmlFor="cmp-f">
                  <DateInput id="cmp-f" value={fecha} max={diaLocal(new Date())} onChange={(e) => setFecha(e.target.value)} className="w-40" />
                </FormField>
                <FormField label="Observaciones" htmlFor="cmp-o" className="min-w-[200px] flex-1">
                  <Input id="cmp-o" value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Opcional" />
                </FormField>
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                <ListaDeudas titulo={`Nos debe ${cliente.nombreFantasia ?? cliente.razonSocial} (cliente)`} total={totalC} deudas={deudasC} valores={impC} onChange={setImpC} href={`/cuentas-corrientes/clientes/${cliente.id}`} />
                <ListaDeudas titulo={`Le debemos a ${proveedor.razonSocial} (proveedor)`} total={totalP} deudas={deudasP} valores={impP} onChange={setImpP} href={`/cuentas-corrientes/proveedores/${proveedor.id}`} />
              </div>
              <div className={cn("flex flex-wrap items-center justify-between gap-3 rounded-control px-3 py-2 text-[13px]", cuadra ? "bg-success-soft text-success" : "bg-warning-soft text-warning")}>
                <span>
                  Se cancela del cliente <b className="tnum">{formatMoney(sumaC)}</b> y del proveedor <b className="tnum">{formatMoney(sumaP)}</b>
                  {cuadra ? "." : sumaC > 0 || sumaP > 0 ? `: tienen que ser iguales (diferencia ${formatMoney(Math.abs(sumaC - sumaP))}).` : ": elegí qué compensar."}
                </span>
                {!yaVinculados && (
                  <label className="flex items-center gap-2 text-ink">
                    <Checkbox checked={vincular} onCheckedChange={(v) => setVincular(!!v)} aria-label="Dejar vinculados" /> <Link2 className="size-3.5" /> Dejar vinculados cliente y proveedor
                  </label>
                )}
              </div>
            </>
          )}
          {(!cliente || !proveedor) && <p className="text-[13px] text-muted">Elegí el cliente y el proveedor que son la misma persona o empresa. Si tienen el mismo CUIT o ya están vinculados, se completan solos.</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ListaDeudas({ titulo, total, deudas, valores, onChange, href }: { titulo: string; total: number; deudas: Comprobante[]; valores: Record<string, number>; onChange: (v: Record<string, number>) => void; href: string }) {
  return (
    <div className="min-w-0 rounded-card border border-border">
      <div className="flex items-baseline justify-between gap-2 border-b border-border px-3 py-2">
        <Link href={href} className="truncate text-[13px] font-semibold hover:underline">{titulo}</Link>
        <span className="shrink-0 text-[12px] text-muted tnum">{formatMoney(total)}</span>
      </div>
      {deudas.length === 0 ? (
        <p className="px-3 py-6 text-center text-[13px] text-muted">No tiene deudas pendientes.</p>
      ) : (
        <div className="max-h-[300px] overflow-y-auto">
          <table className="w-full text-table">
            <thead className="sticky top-0 bg-[#FAFAF8] text-[11px] text-muted">
              <tr>
                <th className="h-8 w-8 px-2" />
                <th className="h-8 px-2 text-left font-medium">Comprobante</th>
                <th className="h-8 px-2 text-right font-medium">Saldo</th>
                <th className="h-8 w-[130px] px-2 text-right font-medium">Compensar</th>
              </tr>
            </thead>
            <tbody>
              {deudas.map((d) => {
                const v = valores[d.id] ?? 0;
                return (
                  <tr key={d.id} className="border-t border-border">
                    <td className="px-2"><Checkbox checked={v > 0} onCheckedChange={(x) => onChange({ ...valores, [d.id]: x ? d.saldoPendiente : 0 })} aria-label={`Compensar ${d.numero}`} /></td>
                    <td className="px-2 py-1.5">
                      <div className="font-mono text-[12px]">{d.numero}</div>
                      <div className="text-[11px] text-muted">{TIPO_COMPROBANTE_LABEL[d.tipo]} · {formatDate(d.fecha)}{d.vencimiento ? ` · vence ${formatDate(d.vencimiento)}` : ""}</div>
                    </td>
                    <td className="px-2 text-right tnum">{formatMoney(d.saldoPendiente)}</td>
                    <td className="px-2 py-1.5"><NumberInput aria-label={`Importe a compensar de ${d.numero}`} value={v} min={0} onValueChange={(x) => onChange({ ...valores, [d.id]: r2(Math.min(Math.max(0, x), d.saldoPendiente)) })} className="h-8" /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
