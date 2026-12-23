"use client";

import { faltaCuenta } from "@/domain/caja";
import * as React from "react";
import { toast } from "sonner";
import { History, Info, Pencil, Printer, Wand2 } from "lucide-react";
import { useStore } from "@/store";
import { useDb, usePuede, useVeCircuito2 } from "@/store/selectors";
import { prerequisitos } from "@/domain/prerequisitos";
import type { Circuito, Cobranza } from "@/domain/types";
import { CIRCUITO_LABEL } from "@/domain/estados";
import { imputarAutomaticamente, diasAtraso } from "@/domain/cuentasCorrientes";
import { TIPO_COMPROBANTE_LABEL } from "@/domain/estados";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input, NumberInput, DateInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FormField } from "@/components/ui/form-field";
import { SelectorCliente } from "@/components/shared/alta-rapida";
import { AvisoFaltantes } from "@/components/shared/aviso-faltantes";
import { SaldoInicialDialog } from "./saldo-inicial-dialog";
import { PrintPreview } from "@/components/shared/print-layout";
import { formatDate, formatMoney } from "@/lib/format";
import { diaLocal } from "@/lib/periodos";
import { cn } from "@/lib/utils";
import { medir } from "@/capacitacion";
import { ReciboDocumento } from "./documentos";
import { SelectorRazonSocial } from "@/components/shared/multiempresa";
import { MediosEditor, entregadoYVueltoDe, filasDeMedios, mediosParaEnviar, nuevoMedio, pesosDe, type FilaMedio } from "@/components/shared/medios-editor";
import { Checkbox } from "@/components/ui/checkbox";
import { obtenerDb } from "@/lib/datos/almacen";


const hoy = () => diaLocal(new Date());
const deInput = (v: string) => {
  const [y, m, d] = v.split("-").map(Number);
  const n = new Date();
  return new Date(y, m - 1, d, n.getHours(), n.getMinutes()).toISOString();
};

/**
 * Registrar cobro: medios de pago (con datos de cheque/transferencia), imputación
 * a comprobantes pendientes (manual o automática, más antiguo primero) y saldo a favor.
 */
export function CobranzaDialog({
  open,
  onOpenChange,
  clienteId: clienteInicial,
  comprobanteId,
  importeSugerido,
  onDone,
  editar,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  clienteId?: string;
  comprobanteId?: string;
  importeSugerido?: number;
  onDone?: (cobranzaId: string) => void;
  /** Recibo a corregir: se abre con sus datos y al confirmar se modifica (mismo número). */
  editar?: Cobranza;
}) {
  const db = useDb();
  const registrar = useStore((s) => s.registrarCobranza);
  const modificar = useStore((s) => s.modificarCobranza);
  const [clienteId, setClienteId] = React.useState(clienteInicial ?? "");
  const [fecha, setFecha] = React.useState(hoy());
  const [circuito, setCircuito] = React.useState<Circuito>(1);
  const [medios, setMedios] = React.useState<FilaMedio[]>([]);
  const [imput, setImput] = React.useState<Record<string, number>>({});
  const [obs, setObs] = React.useState("");
  const [recibo, setRecibo] = React.useState<string | null>(null);
  const [saldoInicial, setSaldoInicial] = React.useState(false);
  const [razonSocialId, setRazonSocialId] = React.useState<string | undefined>();
  const veC2 = useVeCircuito2();
  const puedeCobrar = usePuede("ctacte.cobrar");
  const faltan = prerequisitos("recibos", db);

  // Lo que el recibo que se corrige tiene aplicado (en el momento o después, desde su saldo a favor): al
  // modificarlo eso se libera, así que su saldo cuenta como disponible para volver a imputar.
  const aplicadoPrevio = React.useMemo(() => {
    const m = new Map<string, number>();
    if (!editar) return m;
    const saf = db.comprobantes.find((c) => c.tipo === "SALDO_A_FAVOR" && c.clienteId === editar.clienteId && c.numero === `${editar.numero} (a favor)` && c.estado !== "ANULADO");
    for (const i of [...editar.imputaciones, ...(saf?.aplicadoA ?? [])]) m.set(i.comprobanteId, Math.round(((m.get(i.comprobanteId) ?? 0) + i.importe) * 100) / 100);
    return m;
  }, [editar, db.comprobantes]);
  const pendientes = React.useMemo(
    () =>
      db.comprobantes
        .filter((c) => c.clienteId === clienteId && c.circuito === circuito && c.estado !== "ANULADO" && (c.tipo === "FACTURA" || c.tipo === "NOTA_DEBITO" || c.tipo === "SALDO_INICIAL"))
        .map((c) => (aplicadoPrevio.has(c.id) ? { ...c, saldoPendiente: Math.round((c.saldoPendiente + aplicadoPrevio.get(c.id)!) * 100) / 100 } : c))
        .filter((c) => c.saldoPendiente > 0.009)
        .sort((a, b) => a.fecha.localeCompare(b.fecha)),
    [db.comprobantes, clienteId, circuito, aplicadoPrevio],
  );

  React.useEffect(() => {
    if (!open) return;
    if (editar) {
      setClienteId(editar.clienteId);
      setFecha(diaLocal(editar.fecha));
      setObs(editar.observaciones ?? "");
      setCircuito(editar.circuito);
      setRazonSocialId(editar.razonSocialId);
      // Los cheques se vuelven a cargar con sus datos (el recibo corregido genera los suyos).
      setMedios(filasDeMedios(editar.medios).map((m) => ({ ...m, chequeId: undefined })));
      // Lo aplicado a facturas que después se anularon ya no se puede volver a imputar.
      setImput(Object.fromEntries([...aplicadoPrevio].filter(([cid]) => db.comprobantes.find((c) => c.id === cid)?.estado !== "ANULADO")));
      return;
    }
    const cli = clienteInicial ?? "";
    setClienteId(cli);
    setFecha(hoy());
    setObs("");
    const c = comprobanteId ? db.comprobantes.find((x) => x.id === comprobanteId) : undefined;
    setCircuito(c?.circuito ?? db.clientes.find((x) => x.id === cli)?.circuitoHabitual ?? 1);
    // Cobrando una factura puntual se sugiere la razón social que la emitió (se puede cambiar).
    setRazonSocialId(c?.razonSocialId);
    const imp = importeSugerido ?? c?.saldoPendiente ?? 0;
    setMedios([nuevoMedio("EFECTIVO", imp)]);
    setImput(c ? { [c.id]: Math.round(Math.min(imp, c.saldoPendiente) * 100) / 100 } : {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const total = Math.round(medios.reduce((a, m) => a + pesosDe(m), 0) * 100) / 100;
  const imputado = Math.round(Object.values(imput).reduce((a, v) => a + (v || 0), 0) * 100) / 100;
  const aFavor = Math.round((total - imputado) * 100) / 100;
  const excedeSaldo = pendientes.some((c) => (imput[c.id] ?? 0) > c.saldoPendiente + 0.01);
  const cliente = db.clientes.find((c) => c.id === clienteId);
  const { entregado, vuelto } = entregadoYVueltoDe(medios);
  const puedeDarVuelto = !medios.some((m) => m._vuelto) && medios.some((m) => m.medio === "EFECTIVO");

  /** Picar una factura: se imputa su saldo y, si no se cargó importe, el cobro sugiere ese total. */
  const picar = (id: string, saldo: number, si: boolean) => {
    const nuevo = { ...imput };
    if (si) nuevo[id] = saldo;
    else delete nuevo[id];
    setImput(nuevo);
    const totalImp = Math.round(Object.values(nuevo).reduce((a, v) => a + (v || 0), 0) * 100) / 100;
    // El importe acompaña a las facturas elegidas solo si no se escribió otro a mano (sin cargar o igual a lo
    // imputado), y nunca queda en cero: destildar todo deja el importe para registrarlo a cuenta.
    setMedios((ms) => (ms.length === 1 && ms[0].moneda !== "USD" && (!ms[0].importe || Math.abs(ms[0].importe - imputado) < 0.01) && totalImp > 0 ? [{ ...ms[0], importe: totalImp }] : ms));
  };

  const auto = () => {
    const r = imputarAutomaticamente(total, pendientes);
    setImput(Object.fromEntries(r.imputaciones.map((i) => [i.comprobanteId, i.importe])));
  };

  const [guardando, setGuardando] = React.useState(false);
  const confirmar = async () => {
    const datos = {
      clienteId,
      circuito,
      // Al corregir, si no se cambió el día se conserva la hora original del recibo.
      fecha: editar && diaLocal(editar.fecha) === fecha ? editar.fecha : deInput(fecha),
      medios: mediosParaEnviar(medios),
      imputaciones: Object.entries(imput).filter(([, v]) => v > 0).map(([comprobanteId, importe]) => ({ comprobanteId, importe })),
      observaciones: obs || undefined,
      razonSocialId,
    };
    const sinCuenta = faltaCuenta(datos.medios, db.bancos ?? []);
    if (sinCuenta) return toast.error(sinCuenta);
    setGuardando(true);
    const r = editar
      ? await medir("modificarRecibo", { clienteId }, () => modificar(editar.id, datos))
      : await medir("registrarCobro", { clienteId }, () => registrar(datos));
    setGuardando(false);
    if (!r.ok) return toast.error(r.error);
    if (editar) {
      toast.success(`Recibo ${r.data.numero} corregido`, { description: `${formatMoney(total)} de ${cliente?.razonSocial}` });
      onOpenChange(false);
      onDone?.(r.data.cobranzaId);
      return;
    }
    toast.success(`Recibo ${r.data.numero} registrado`, { description: `${formatMoney(total)} de ${cliente?.razonSocial}` });
    onOpenChange(false);
    onDone?.(r.data.cobranzaId);
    setRecibo(r.data.cobranzaId);
  };

  const cobranzaRecibo = recibo ? db.cobranzas.find((c) => c.id === recibo) : undefined;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          size="xl"
          title={editar ? `Modificar recibo ${editar.numero}` : "Registrar cobro"}
          description={editar ? "Corregí el importe, los medios, la fecha o a qué facturas se aplica. El recibo conserva su número." : "Cargá los medios de pago y, si querés, elegí qué facturas paga. Si no elegís ninguna, queda a cuenta."}
          footer={
            <>
              <span className="mr-auto text-[13px] text-muted">
                {vuelto > 0 && <>Entregó <b className="text-ink tnum">{formatMoney(entregado)}</b> · vuelto <b className="text-ink tnum">{formatMoney(vuelto)}</b> · </>}
                Recibido <b className="text-ink tnum">{formatMoney(total)}</b> · imputado <b className="text-ink tnum">{formatMoney(imputado)}</b>
                {aFavor > 0.01 && <> · a cuenta <b className="text-ink tnum">{formatMoney(aFavor)}</b></>}
              </span>
              <Button variant="secondary" onClick={() => onOpenChange(false)}>Cancelar</Button>
              <Button onClick={confirmar} loading={guardando} disabled={guardando || !clienteId || total <= 0 || imputado > total + 0.01 || excedeSaldo}>{editar ? "Guardar cambios" : aFavor > 0.01 && imputado < 0.01 ? "Registrar a cuenta" : "Confirmar cobro"}</Button>
            </>
          }
        >
          <div className="space-y-5">
            {faltan.length > 0 && <AvisoFaltantes faltan={[]} titulo="Todavía no hay clientes" texto="Para registrar un cobro necesitás un cliente. Crealo desde el buscador de abajo sin salir de acá." />}
            <div className="grid gap-4 sm:grid-cols-[1fr_180px]">
              <FormField label="Cliente" required>
                <SelectorCliente
                  value={clienteId}
                  disabled={!!clienteInicial || !!editar}
                  onChange={(v) => {
                    setClienteId(v);
                    setImput({});
                    // Del store en el momento: un cliente recién creado con el alta rápida todavía no está en `db`.
                    const c = obtenerDb().clientes.find((x) => x.id === v);
                    if (c) setCircuito(c.circuitoHabitual === 2 && !veC2 ? 1 : c.circuitoHabitual);
                  }}
                  placeholder="Buscar cliente…"
                />
              </FormField>
              <FormField label="Fecha" htmlFor="cob-fecha">
                <DateInput id="cob-fecha" value={fecha} onChange={(e) => setFecha(e.target.value)} />
              </FormField>
              <FormField label="Circuito">
                <Select
                  aria-label="Circuito"
                  disabled={!!editar}
                  value={String(circuito)}
                  onValueChange={(v) => {
                    setCircuito(Number(v) as Circuito);
                    setImput({});
                  }}
                  options={[1, 2].map((c) => ({ value: String(c), label: CIRCUITO_LABEL[c as Circuito] }))}
                />
              </FormField>
              <SelectorRazonSocial label="Cobra la razón social" value={razonSocialId} onChange={setRazonSocialId} />
            </div>

            <div>
              <h4 className="mb-2 text-[13px] font-semibold">¿Cómo paga?</h4>
              <MediosEditor medios={medios} onChange={setMedios} sucursalId={cliente?.sucursalPreferidaId} razonSocialId={razonSocialId} aCobrar={imputado > 0 ? imputado : undefined} />
            </div>

            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-[13px] font-semibold">¿Qué factura paga? <span className="font-normal text-muted">(opcional)</span></h4>
                <div className="flex gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setImput({})} disabled={imputado < 0.01}>
                    Sin aplicar (a cuenta)
                  </Button>
                  <Button size="sm" variant="secondary" onClick={auto} disabled={!pendientes.length || total <= 0}>
                    <Wand2 /> Imputar automáticamente
                  </Button>
                </div>
              </div>
              {!clienteId ? (
                <p className="rounded-control border border-dashed border-border py-6 text-center text-[13px] text-muted">Elegí un cliente para ver sus comprobantes pendientes.</p>
              ) : !pendientes.length ? (
                <div className="flex flex-col items-center gap-2 rounded-control border border-dashed border-border px-4 py-6 text-center text-[13px] text-muted">
                  <span>El cliente no tiene comprobantes pendientes en {CIRCUITO_LABEL[circuito]}. Lo cobrado queda como saldo a favor.</span>
                  {puedeCobrar && (
                    <Button size="sm" variant="ghost" onClick={() => setSaldoInicial(true)}>
                      <History /> ¿Ya debía de antes? Cargar saldo inicial
                    </Button>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto rounded-card border border-border">
                  <table className="w-full min-w-[640px] text-table">
                    <thead className="bg-[#FAFAF8]">
                      <tr className="text-[12px] text-muted">
                        <th className="h-9 w-8 px-2" />
                        <th className="h-9 px-3 text-left font-medium">Comprobante</th>
                        <th className="h-9 px-3 text-left font-medium">Fecha</th>
                        <th className="h-9 px-3 text-left font-medium">Vencimiento</th>
                        <th className="h-9 px-3 text-right font-medium">Total</th>
                        <th className="h-9 px-3 text-right font-medium">Saldo</th>
                        <th className="h-9 w-[150px] px-3 text-right font-medium">A imputar</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pendientes.map((c) => {
                        const atraso = diasAtraso(c, new Date());
                        return (
                          <tr key={c.id} className={cn("border-t border-border", (imput[c.id] ?? 0) > 0 && "bg-subtle")}>
                            <td className="px-2 py-1.5">
                              <Checkbox aria-label={`Pagar ${c.numero}`} checked={(imput[c.id] ?? 0) > 0} onCheckedChange={(v) => picar(c.id, c.saldoPendiente, !!v)} />
                            </td>
                            <td className="px-3 py-1.5">
                              <span className="text-muted">{c.acopioId ? `Acopio ${db.acopios.find((a) => a.id === c.acopioId)?.numero ?? ""} ·` : TIPO_COMPROBANTE_LABEL[c.tipo]}</span> <span className="font-mono text-[12px]">{c.numero}</span>
                            </td>
                            <td className="px-3 py-1.5 text-muted">{formatDate(c.fecha)}</td>
                            <td className={cn("px-3 py-1.5", atraso > 0 ? "font-medium text-danger" : "text-muted")}>
                              {formatDate(c.vencimiento)}
                              {atraso > 0 && <span className="ml-1 text-[11px]">({atraso} d)</span>}
                            </td>
                            <td className="px-3 py-1.5 text-right tnum">{formatMoney(c.total)}</td>
                            <td className="px-3 py-1.5 text-right font-medium tnum">{formatMoney(c.saldoPendiente)}</td>
                            <td className="px-3 py-1.5">
                              <NumberInput aria-label={`Imputar a ${c.numero}`} value={imput[c.id] ?? 0} min={0} className={cn("h-8", (imput[c.id] ?? 0) > c.saldoPendiente + 0.01 && "border-danger")} onValueChange={(v) => setImput((x) => ({ ...x, [c.id]: v }))} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {imputado > total + 0.01 && <p className="mt-2 text-[12px] text-danger">Lo imputado supera el total recibido.</p>}
              {excedeSaldo && <p className="mt-2 text-[12px] text-danger">Hay imputaciones mayores al saldo del comprobante.</p>}
              {aFavor > 0.01 && clienteId && (
                <p className="mt-2 flex items-center gap-2 rounded-control border border-border bg-subtle px-3 py-2 text-[12px] text-ink">
                  <Info className="size-4 shrink-0 text-muted" /> {imputado < 0.01 ? `Se registra a cuenta: ${formatMoney(aFavor)}` : `Quedan ${formatMoney(aFavor)} a cuenta`} (saldo a favor del cliente). Lo aplicás a una factura cuando quieras desde su cuenta corriente, con «Aplicar».
                  {imputado > 0.01 && puedeDarVuelto && <> Si le devolviste la diferencia, usá «Dar vuelto» en ¿Cómo paga?.</>}
                </p>
              )}
            </div>
            <FormField label="Observaciones" htmlFor="cob-obs">
              <Input id="cob-obs" value={obs} onChange={(e) => setObs(e.target.value)} />
            </FormField>
          </div>
        </DialogContent>
      </Dialog>
      {clienteId && <SaldoInicialDialog tipo="cliente" open={saldoInicial} onOpenChange={setSaldoInicial} entidadId={clienteId} />}
      {cobranzaRecibo && (
        <PrintPreview open={!!recibo} onOpenChange={(v) => !v && setRecibo(null)} titulo={`Recibo ${cobranzaRecibo.numero}`}>
          <ReciboDocumento cobranza={cobranzaRecibo} />
        </PrintPreview>
      )}
    </>
  );
}

export function BotonImprimirRecibo({ cobranzaId }: { cobranzaId: string }) {
  const db = useDb();
  const [open, setOpen] = React.useState(false);
  const c = db.cobranzas.find((x) => x.id === cobranzaId);
  if (!c) return null;
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <Printer /> Recibo
      </Button>
      <PrintPreview open={open} onOpenChange={setOpen} titulo={`Recibo ${c.numero}`}>
        <ReciboDocumento cobranza={c} />
      </PrintPreview>
    </>
  );
}

/** "Modificar" de un recibo cargado con error (desde su vista o la cuenta corriente). */
export function BotonModificarRecibo({ cobranza, onModificado, size, variant = "secondary" }: { cobranza: Cobranza; onModificado?: () => void; size?: "sm"; variant?: "secondary" | "ghost" }) {
  const puede = usePuede("ctacte.cobrar");
  const [open, setOpen] = React.useState(false);
  if (!puede || cobranza.anulado || cobranza.medios.some((m) => m.medio === "COMPENSACION")) return null;
  return (
    <>
      <Button size={size} variant={variant} onClick={(e) => { e.stopPropagation(); setOpen(true); }} title={`Modificar recibo ${cobranza.numero}`}>
        <Pencil /> Modificar
      </Button>
      <CobranzaDialog open={open} onOpenChange={setOpen} editar={cobranza} onDone={onModificado} />
    </>
  );
}
