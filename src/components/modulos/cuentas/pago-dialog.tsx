"use client";
import { round2 } from "@/lib/redondeo";

import * as React from "react";
import { toast } from "sonner";
import { Wand2 } from "lucide-react";
import { useStore } from "@/store";
import { useDb } from "@/store/selectors";
import type { MedioPago } from "@/domain/types";
import { MediosEditor, mediosParaEnviar, pesosDe, type FilaMedio } from "@/components/shared/medios-editor";
import { SelectorRazonSocial } from "@/components/shared/multiempresa";
import { imputarAutomaticamente, diasAtraso, saldoAFavorProveedor } from "@/domain/cuentasCorrientes";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { NumberInput, DateInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FormField } from "@/components/ui/form-field";
import { PrintPreview } from "@/components/shared/print-layout";
import { formatDate, formatMoney } from "@/lib/format";
import { diaLocal } from "@/lib/periodos";
import { cn, newId } from "@/lib/utils";
import { OrdenPagoDocumento } from "./documentos";
import { medir } from "@/capacitacion";

type Fila = FilaMedio;
const MEDIOS_PAGO: { value: MedioPago; label: string }[] = [
  { value: "TRANSFERENCIA", label: "Transferencia" },
  { value: "ECHEQ", label: "eCheq propio" },
  { value: "CHEQUE", label: "Cheque propio" },
  { value: "EFECTIVO", label: "Efectivo" },
  { value: "MERCADOPAGO", label: "Mercado Pago" },
  { value: "TARJETA", label: "Tarjeta corporativa" },
];
const deInput = (v: string) => {
  const [y, m, d] = v.split("-").map(Number);
  const n = new Date();
  return new Date(y, m - 1, d, n.getHours(), n.getMinutes()).toISOString();
};

/**
 * Registrar pago a proveedor (orden de pago): medios —incluido endoso de
 * cheques de terceros en cartera— e imputación a facturas de compra.
 */
export function PagoDialog({ open, onOpenChange, proveedorId }: { open: boolean; onOpenChange: (v: boolean) => void; proveedorId: string }) {
  const db = useDb();
  const [fecha, setFecha] = React.useState(diaLocal(new Date()));
  const [circuito, setCircuito] = React.useState<1 | 2>(1);
  const [medios, setMedios] = React.useState<Fila[]>([]);
  const [imput, setImput] = React.useState<Record<string, number>>({});
  const [op, setOp] = React.useState<string | null>(null);
  const [razonSocialId, setRazonSocialId] = React.useState<string | undefined>();
  const prov = db.proveedores.find((p) => p.id === proveedorId);
  const pendientesDe = React.useCallback((cir: 1 | 2) => db.comprobantes.filter((c) => c.proveedorId === proveedorId && c.circuito === cir && c.saldoPendiente > 0.009 && c.estado !== "ANULADO").sort((a, b) => a.fecha.localeCompare(b.fecha)), [db.comprobantes, proveedorId]);
  const pendientes = React.useMemo(() => pendientesDe(circuito), [pendientesDe, circuito]);
  const enCartera = db.cheques.filter((c) => c.estado === "EN_CARTERA");

  React.useEffect(() => {
    if (!open) return;
    setFecha(diaLocal(new Date()));
    const cir = prov?.circuitoHabitual ?? 1;
    setCircuito(cir);
    setRazonSocialId(undefined);
    const primera = pendientesDe(cir)[0];
    setMedios([{ _id: newId("m"), medio: "TRANSFERENCIA", importe: primera?.saldoPendiente ?? 0 }]);
    setImput(primera ? { [primera.id]: primera.saldoPendiente } : {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const total = round2(medios.reduce((a, m) => a + pesosDe(m), 0));
  const imputado = round2(Object.values(imput).reduce((a, v) => a + (v || 0), 0));
  const aCuenta = round2(total - imputado);
  const excede = imputado - total > 0.005;
  const aFavor = saldoAFavorProveedor(db.comprobantes, proveedorId, circuito);
  const [aplicando, setAplicando] = React.useState(false);
  const aplicarAFavor = async () => {
    setAplicando(true);
    const r = await useStore.getState().aplicarSaldoAFavorProveedor(proveedorId, circuito);
    setAplicando(false);
    if (!r.ok) return toast.error(r.error);
    setImput({});
    toast.success(`Se descontaron ${formatMoney(r.data)} a favor de las facturas pendientes`);
  };
  const usados = new Set(medios.map((m) => m.chequeId).filter(Boolean));

  const confirmar = async () => {
    const r = await medir("crearOrdenPago", { proveedorId }, () => useStore.getState().registrarPagoProveedor({
      proveedorId,
      circuito,
      fecha: deInput(fecha),
      medios: mediosParaEnviar(medios),
      razonSocialId,
      imputaciones: Object.entries(imput).map(([comprobanteId, importe]) => ({ comprobanteId, importe })),
    }));
    if (!r.ok) return toast.error(r.error);
    toast.success(`Orden de pago ${r.data.numero} registrada`, { description: `${formatMoney(total)} a ${prov?.razonSocial}${aCuenta > 0.01 ? ` · ${formatMoney(aCuenta)} a cuenta (a favor)` : ""}` });
    onOpenChange(false);
    setOp(r.data.pagoId);
  };
  const pago = op ? db.pagosProveedores.find((p) => p.id === op) : undefined;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          size="xl"
          title={`Registrar pago · ${prov?.razonSocial ?? ""}`}
          description="Podés combinar transferencia, eCheq propio y cheques de terceros en cartera."
          footer={
            <>
              <span className="mr-auto text-[13px] text-muted">
                Pagado <b className="text-ink tnum">{formatMoney(total)}</b> · a facturas <b className={cn("tnum", excede ? "text-danger" : "text-ink")}>{formatMoney(imputado)}</b>
                {aCuenta > 0.01 && <> · a cuenta <b className="text-ink tnum">{formatMoney(aCuenta)}</b></>}
              </span>
              <Button variant="secondary" onClick={() => onOpenChange(false)}>Cancelar</Button>
              <Button onClick={confirmar} disabled={total <= 0 || excede}>{imputado < 0.01 && total > 0 ? "Confirmar pago a cuenta" : "Confirmar pago"}</Button>
            </>
          }
        >
          <div className="space-y-5">
            <div className="flex flex-wrap gap-3">
              <FormField label="Fecha" htmlFor="op-f" className="max-w-[200px]"><DateInput id="op-f" value={fecha} onChange={(e) => setFecha(e.target.value)} /></FormField>
              <FormField label="Circuito" className="max-w-[200px]">
                <Select aria-label="Circuito" value={String(circuito)} onValueChange={(v) => { setCircuito(Number(v) as 1 | 2); setImput({}); }} options={[{ value: "1", label: "AC1 · Fiscal" }, { value: "2", label: "AC2 · Interno" }]} />
              </FormField>
              <SelectorRazonSocial className="min-w-[220px] max-w-[260px]" label="Paga la razón social" value={razonSocialId} onChange={setRazonSocialId} />
            </div>
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-[13px] font-semibold">Medios de pago</h4>
                <div className="flex gap-2">
                  {enCartera.length > 0 && (
                    <Select
                      size="sm"
                      className="w-[240px]"
                      aria-label="Agregar cheque de cartera"
                      value=""
                      placeholder="+ Cheque de cartera"
                      onValueChange={(id) => {
                        const ch = enCartera.find((c) => c.id === id);
                        if (ch) setMedios([...medios, { _id: newId("m"), medio: ch.tipo, importe: ch.importe, chequeId: ch.id, banco: ch.banco, numeroCheque: ch.numero, fechaCobro: ch.fechaCobro, referencia: "Cheque de terceros endosado" }]);
                      }}
                      options={enCartera.filter((c) => !usados.has(c.id)).map((c) => ({ value: c.id, label: `${c.banco} Nº ${c.numero} · ${formatMoney(c.importe, { compact: true })} · ${formatDate(c.fechaCobro)}` }))}
                    />
                  )}
                </div>
              </div>
              <MediosEditor medios={medios} onChange={setMedios} sentido="pago" opcionesMedio={MEDIOS_PAGO} razonSocialId={razonSocialId} />
            </div>
            <div>
              {aFavor > 0.01 && (
                <div className="mb-3 flex flex-wrap items-center gap-2 rounded-control border border-border bg-[#FAFAF8] p-2.5 text-[12px]">
                  <span className="mr-auto">Hay <b className="tnum">{formatMoney(aFavor)}</b> a favor con este proveedor (pagos a cuenta o notas de crédito) en este circuito.</span>
                  {pendientes.length > 0 && <Button size="sm" variant="secondary" loading={aplicando} onClick={aplicarAFavor}>Descontar de las facturas pendientes</Button>}
                </div>
              )}
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-[13px] font-semibold">Facturas a cancelar <span className="font-normal text-muted">(opcional: si no imputás, queda a cuenta)</span></h4>
                <Button size="sm" variant="secondary" disabled={!pendientes.length || total <= 0} onClick={() => setImput(Object.fromEntries(imputarAutomaticamente(total, pendientes).imputaciones.map((i) => [i.comprobanteId, i.importe])))}><Wand2 /> Imputar automáticamente</Button>
              </div>
              {pendientes.length === 0 ? (
                <p className="rounded-control border border-dashed border-border px-4 py-6 text-center text-[13px] text-muted">No hay facturas pendientes con este proveedor en este circuito: el pago queda <b className="text-ink">a cuenta</b>, a favor con el proveedor, y se descuenta solo de la próxima factura que cargues. Si ya se le debía de antes, cargalo con «Cargar saldo inicial» en su cuenta corriente.</p>
              ) : (
                <div className="overflow-x-auto rounded-card border border-border">
                  <table className="w-full min-w-[600px] text-table">
                    <thead className="bg-[#FAFAF8]">
                      <tr className="text-[12px] text-muted">
                        <th className="h-9 px-3 text-left font-medium">Factura</th>
                        <th className="h-9 px-3 text-left font-medium">Fecha</th>
                        <th className="h-9 px-3 text-left font-medium">Vencimiento</th>
                        <th className="h-9 px-3 text-right font-medium">Saldo</th>
                        <th className="h-9 w-[150px] px-3 text-right font-medium">A pagar</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pendientes.map((c) => (
                        <tr key={c.id} className="border-t border-border">
                          <td className="px-3 py-1.5 font-mono text-[12px]">{c.numero}</td>
                          <td className="px-3 py-1.5 text-muted">{formatDate(c.fecha)}</td>
                          <td className={cn("px-3 py-1.5", diasAtraso(c, new Date()) > 0 ? "font-medium text-danger" : "text-muted")}>{formatDate(c.vencimiento)}</td>
                          <td className="px-3 py-1.5 text-right tnum">{formatMoney(c.saldoPendiente)}</td>
                          <td className="px-3 py-1.5"><NumberInput aria-label={`Pagar ${c.numero}`} value={imput[c.id] ?? 0} min={0} className="h-8" onValueChange={(v) => setImput((x) => ({ ...x, [c.id]: Math.min(v, c.saldoPendiente) }))} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {excede && <p className="mt-2 text-[12px] text-danger">Lo imputado a facturas no puede superar lo que se paga.</p>}
              {!excede && aCuenta > 0.01 && pendientes.length > 0 && <p className="mt-2 text-[12px] text-muted">Lo que no imputes a facturas ({formatMoney(aCuenta)}) queda <b className="text-ink">a cuenta</b>, a favor con el proveedor: se descuenta solo de la próxima factura.</p>}
            </div>
          </div>
        </DialogContent>
      </Dialog>
      {pago && (
        <PrintPreview open={!!op} onOpenChange={(v) => !v && setOp(null)} titulo={`Orden de pago ${pago.numero}`}>
          <OrdenPagoDocumento pago={pago} />
        </PrintPreview>
      )}
    </>
  );
}
