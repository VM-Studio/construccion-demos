"use client";
import { redondear, round2, round3, sumar2 } from "@/lib/redondeo";
import { importeOC } from "@/domain/compras";

import * as React from "react";
import { toast } from "sonner";
import { AlertTriangle, PackageCheck, TrendingUp } from "lucide-react";
import { useStore } from "@/store";
import { guardarAdjunto } from "@/lib/adjuntos";
import { useDb, usePuede } from "@/store/selectors";
import type { AvisoSubaCosto } from "@/store/slices/compras";
import type { DiferenciaRecepcion } from "@/domain/types";
import { DIFERENCIA_LABEL, opciones } from "@/domain/estados";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input, NumberInput, DateInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { FormField } from "@/components/ui/form-field";
import { ActualizacionMasivaDialog } from "@/components/modulos/productos/actualizacion-masiva";
import { formatMoney, formatPercent, formatQty, unidadCorta } from "@/lib/format";
import { cn } from "@/lib/utils";
import { medir } from "@/capacitacion";
import { BotonCalculadora, CalculadoraUnidades } from "@/components/shared/calculadora-unidades";
import { equivalenteAlternativa, unidadEquivalente, unidadesDe } from "@/domain/unidades";
import { formatUSD, useTipoCambio } from "@/lib/tipo-cambio";
import { ImpuestosFactura, datosFacturaDeForm, impuestosIniciales, type ImpuestosForm } from "./impuestos-factura";

interface Linea {
  itemOCId: string;
  productoId: string;
  pedido: number;
  recibido: number;
  pendiente: number;
  cantidad: number;
  costo: number;
  /** OC en USD: costo en dólares (el servidor lo pasa a pesos con el dólar del día). */
  costoUSD?: number;
  diferencia: DiferenciaRecepcion;
}

function hoyInput() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Registro de ingreso de mercadería contra una OC. Actualiza stock, costo último y
 * promedio; si el costo sube más del umbral, ofrece actualizar precios en el momento.
 */
export function RecepcionDialog({ ordenCompraId, open, onOpenChange, onDone }: { ordenCompraId: string | null; open: boolean; onOpenChange: (v: boolean) => void; onDone?: (recepcionId: string) => void }) {
  const db = useDb();
  const recibir = useStore((s) => s.recibirMercaderia);
  const verCostos = usePuede("margenes.ver");
  const oc = ordenCompraId ? db.ordenesCompra.find((o) => o.id === ordenCompraId) : undefined;
  const [remito, setRemito] = React.useState("");
  const [factura, setFactura] = React.useState("");
  const [archivos, setArchivos] = React.useState<File[]>([]);
  const [fecha, setFecha] = React.useState(hoyInput());
  const [deposito, setDeposito] = React.useState("");
  const [obs, setObs] = React.useState("");
  const [lineas, setLineas] = React.useState<Linea[]>([]);
  // Calculadora de unidades abierta para una línea (ej. la batea llega en toneladas y la arena va en m³).
  const [calcDe, setCalcDe] = React.useState<string | null>(null);
  const [avisos, setAvisos] = React.useState<AvisoSubaCosto[] | null>(null);
  const [masiva, setMasiva] = React.useState(false);
  const { valor: tcHoy } = useTipoCambio();
  const [imp, setImp] = React.useState<ImpuestosForm | null>(null);

  React.useEffect(() => {
    if (!open || !oc) return;
    setRemito("");
    setFactura("");
    setArchivos([]);
    setFecha(hoyInput());
    setDeposito(oc.depositoDestinoId);
    setObs("");
    setImp(oc.origen === "ACOPIO" ? null : impuestosIniciales(db.proveedores.find((p) => p.id === oc.proveedorId), oc.circuito, db.config.ivaPct, db.comprobantes));
    setLineas(
      oc.items
        .map((i) => {
          const pendiente = round3(Math.max(0, i.cantidadPedida - i.cantidadRecibida));
          return {
            itemOCId: i.id,
            productoId: i.productoId,
            pedido: i.cantidadPedida,
            recibido: i.cantidadRecibida,
            pendiente,
            cantidad: pendiente,
            costo: redondear(i.costoUnitario * (1 - i.descuentoPct / 100), 6),
            costoUSD: oc.moneda === "USD" ? Math.round((i.costoUSD ?? 0) * (1 - i.descuentoPct / 100) * 10000) / 10000 : undefined,
            diferencia: "OK" as DiferenciaRecepcion,
          };
        })
        .filter((l) => l.pendiente > 0),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al abrir: la sincronización no debe pisar lo cargado
  }, [open, oc]);

  const inicialMasiva = React.useMemo(
    () => (avisos ? { alcance: "SELECCIONADOS" as const, productoIds: avisos.map((a) => a.productoId), modo: "MARKUP" as const } : undefined),
    [avisos],
  );

  if (!oc) return null;
  const prov = db.proveedores.find((p) => p.id === oc.proveedorId);
  const prod = (id: string) => db.productos.find((p) => p.id === id);
  const diferenciaPara = (l: Linea, v: number): Linea["diferencia"] => (v > l.pendiente ? "EXTRA" : v < l.pendiente && l.diferencia === "OK" ? "FALTANTE" : v === l.pendiente ? "OK" : l.diferencia);
  const lineaCalc = calcDe ? lineas.find((l) => l.itemOCId === calcDe) : undefined;
  const up = (id: string, patch: Partial<Linea>) => setLineas((ls) => ls.map((l) => (l.itemOCId === id ? { ...l, ...patch } : l)));
  const todo = lineas.every((l) => l.cantidad === l.pendiente);
  const enUSD = oc.moneda === "USD";
  // Vista previa: el costo en pesos lo calcula el servidor con su tipo de cambio del día.
  const costoPesos = (l: Linea) => (enUSD ? redondear((l.costoUSD ?? 0) * (tcHoy ?? 0), 6) : l.costo);
  const importe = (l: Linea, costo: number) => importeOC({ ...oc.items.find((i) => i.id === l.itemOCId)!, costoUnitario: costo, descuentoPct: 0 }, l.cantidad, prod);
  const neto = sumar2(lineas.map((l) => importe(l, costoPesos(l))));
  const netoUSD = enUSD ? sumar2(lineas.map((l) => importe(l, l.costoUSD ?? 0))) : 0;
  const diferenciaTC = enUSD && tcHoy && oc.tipoCambioAplicado ? netoUSD * (tcHoy - oc.tipoCambioAplicado) : null;
  const umbral = (db.config.umbralSubaCostoPct ?? 3) / 100;

  const accionId = oc.origen === "ACOPIO" ? "registrarRecepcionDeAcopio" : "registrarRecepcion";

  const confirmar = async () => {
    const [y, m, d] = fecha.split("-").map(Number);
    const ahora = new Date();
    const f = new Date(y, m - 1, d, ahora.getHours(), ahora.getMinutes()).toISOString();
    const r = await medir(accionId, { proveedorId: oc.proveedorId, productoIds: lineas.map((l) => l.productoId), depositoIds: [deposito], acopioProveedorId: oc.acopioProveedorId }, () => recibir({
      ordenCompraId: oc.id,
      remitoProveedor: remito,
      facturaProveedor: factura || undefined,
      factura: imp && verCostos ? datosFacturaDeForm(imp, fecha, round2(neto)) : undefined,
      fecha: f,
      depositoId: deposito,
      observaciones: obs || undefined,
      items: lineas.map((l) => ({ itemOCId: l.itemOCId, cantidad: l.cantidad, costoUnitario: costoPesos(l), costoUSD: enUSD ? l.costoUSD ?? 0 : undefined, diferencia: l.diferencia })),
    }));
    if (!r.ok) return toast.error(r.error);
    const dif = r.data.diferenciaTipoCambio;
    toast.success(`Recepción ${r.data.numero} registrada`, {
      description: `${r.data.completa ? "La orden quedó recibida completa." : "La orden quedó recibida parcial."}${r.data.tipoCambio ? ` Dólar de la recepción: ${formatMoney(r.data.tipoCambio)}.` : ""}${dif !== undefined ? ` Diferencia por tipo de cambio contra la OC: ${formatMoney(dif)}.` : ""}`,
    });
    for (const a of archivos) {
      void guardarAdjunto(a, { entidadTipo: "RECEPCION", entidadId: r.data.recepcionId, categoria: "FACTURA_PROVEEDOR" }).then((x) => !x.ok && toast.error(x.error));
    }
    onDone?.(r.data.recepcionId);
    onOpenChange(false);
    if (r.data.avisos.length && verCostos) setAvisos(r.data.avisos);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          size="xl"
          title={`Registrar recepción · ${oc.numero}`}
          description={`${prov?.razonSocial} · ingresa al ${db.depositos.find((x) => x.id === deposito)?.nombre ?? ""}`}
          footer={
            <>
              <span className="mr-auto text-[13px] text-muted">
                Ingresa <b className="text-ink tnum">{lineas.filter((l) => l.cantidad > 0).length}</b> productos{verCostos && <> · neto {enUSD && <><b className="text-ink tnum">{formatUSD(netoUSD)}</b> ≈ </>}<b className="text-ink tnum">{formatMoney(neto)}</b></>}
              </span>
              <Button variant="secondary" onClick={() => onOpenChange(false)}>Cancelar</Button>
              <Button onClick={confirmar} disabled={!remito.trim() || !lineas.some((l) => l.cantidad > 0)}>
                <PackageCheck /> Confirmar ingreso
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <FormField label="Remito del proveedor" required htmlFor="rec-remito" hint="Número del remito que trae el camión">
                <Input id="rec-remito" autoFocus value={remito} onChange={(e) => setRemito(e.target.value)} placeholder="R-0001-00012345" />
              </FormField>
              {oc.origen === "ACOPIO" ? (
                <FormField label="Factura del proveedor" hint="Retiro de acopio: no genera deuda nueva">
                  <Input disabled value={db.acopiosProveedor.find((a) => a.id === oc.acopioProveedorId)?.numero ?? "Acopio"} />
                </FormField>
              ) : (
                <FormField label="Factura del proveedor" htmlFor="rec-fac" hint="Opcional: número de la factura recibida">
                  <Input id="rec-fac" value={factura} onChange={(e) => setFactura(e.target.value)} placeholder="FC A 0003-00045123" />
                </FormField>
              )}
              <FormField label="Fecha" htmlFor="rec-fecha">
                <DateInput id="rec-fecha" value={fecha} onChange={(e) => setFecha(e.target.value)} />
              </FormField>
              <FormField label="Depósito">
                <Select value={deposito} onValueChange={setDeposito} options={db.depositos.map((x) => ({ value: x.id, label: x.nombre }))} />
              </FormField>
              <FormField label="Adjuntar remito y factura" hint={archivos.length ? archivos.map((a) => a.name).join(", ") : "Foto o PDF del remito/factura del proveedor"} className="sm:col-span-2">
                <Input type="file" multiple accept="image/*,application/pdf" onChange={(e) => setArchivos(Array.from(e.target.files ?? []))} />
              </FormField>
            </div>
            {enUSD && verCostos && (
              <div className="rounded-control border border-border bg-[#FAFAF8] p-3 text-[12px] text-muted">
                OC en dólares: el costo se carga en USD y entra al stock en pesos al dólar del día de la recepción
                {tcHoy ? <> (hoy <b className="text-ink tnum">{formatMoney(tcHoy)}</b>)</> : " (sin tipo de cambio disponible)"}.
                {oc.tipoCambioAplicado ? <> Tipo de cambio de la OC: <b className="text-ink tnum">{formatMoney(oc.tipoCambioAplicado)}</b>.</> : null}
                {diferenciaTC !== null && (
                  <div className="mt-1">
                    Diferencia por tipo de cambio contra la OC: <b className={cn("tnum", diferenciaTC > 0.005 ? "text-danger" : diferenciaTC < -0.005 ? "text-success" : "text-ink")}>{formatMoney(diferenciaTC)}</b>
                  </div>
                )}
              </div>
            )}
            <label className="flex w-fit items-center gap-2 text-[13px]">
              <Checkbox checked={todo} onCheckedChange={(v) => setLineas((ls) => ls.map((l) => ({ ...l, cantidad: v ? l.pendiente : 0 })))} />
              Recibir todo lo pendiente
            </label>
            <div className="overflow-x-auto rounded-card border border-border">
              <table className="w-full min-w-[860px] text-table">
                <thead className="bg-[#FAFAF8]">
                  <tr className="text-[12px] text-muted">
                    <th className="h-9 px-3 text-left font-medium">Producto</th>
                    <th className="h-9 px-3 text-right font-medium">Pedido</th>
                    <th className="h-9 px-3 text-right font-medium">Ya recibido</th>
                    <th className="h-9 px-3 text-right font-medium">Pendiente</th>
                    <th className="h-9 w-[130px] px-3 text-right font-medium">A recibir</th>
                    {verCostos && <th className="h-9 w-[140px] px-3 text-right font-medium">{enUSD ? "Costo USD" : "Costo unit."}</th>}
                    <th className="h-9 w-[150px] px-3 text-left font-medium">Diferencia</th>
                  </tr>
                </thead>
                <tbody>
                  {lineas.map((l) => {
                    const p = prod(l.productoId)!;
                    const suba = p.costoUltimo ? (costoPesos(l) - p.costoUltimo) / p.costoUltimo : 0;
                    return (
                      <tr key={l.itemOCId} className="border-t border-border align-top">
                        <td className="px-3 py-2">
                          <div><span className="mr-2 whitespace-nowrap font-mono text-[11px] text-muted">{p.codigo}</span>{p.nombre}</div>
                          {verCostos && suba > umbral && <div className="mt-0.5 text-[11px] text-warning">El costo sube {formatPercent(suba)} respecto del último ({formatMoney(p.costoUltimo)})</div>}
                        </td>
                        <td className="px-3 py-2 pt-3 text-right tnum">{formatQty(l.pedido, p.unidad).split(" ")[0]}</td>
                        <td className="px-3 py-2 pt-3 text-right text-muted tnum">{formatQty(l.recibido, p.unidad).split(" ")[0]}</td>
                        <td className="px-3 py-2 pt-3 text-right font-medium tnum">{formatQty(l.pendiente, p.unidad).split(" ")[0]} <span className="text-[11px] font-normal text-muted">{unidadCorta(p.unidad)}</span></td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-1">
                            <NumberInput aria-label={`Cantidad a recibir de ${p.nombre}`} value={l.cantidad} min={0} className={cn("h-8", l.cantidad > l.pendiente && "border-warning")} onValueChange={(v) => up(l.itemOCId, { cantidad: v, diferencia: diferenciaPara(l, v) })} />
                            {unidadesDe(p).length > 1 && <BotonCalculadora className="shrink-0" label={`Calculadora de unidades para ${p.nombre}`} onClick={() => setCalcDe(l.itemOCId)} />}
                          </div>
                          {unidadEquivalente(p) && l.cantidad > 0 && (
                            <div className="mt-0.5 text-right text-[11px] text-muted tnum">= {formatQty(Math.round(equivalenteAlternativa(l.cantidad, p)! * 1000) / 1000, unidadEquivalente(p)!)}</div>
                          )}
                        </td>
                        {verCostos && (
                          <td className="px-3 py-2">
                            {enUSD ? (
                              <>
                                <NumberInput aria-label={`Costo en USD de ${p.nombre}`} value={l.costoUSD ?? 0} min={0} className="h-8" onValueChange={(v) => up(l.itemOCId, { costoUSD: v })} />
                                <div className="mt-0.5 text-right text-[11px] text-muted tnum">{tcHoy ? formatMoney(costoPesos(l)) : "—"}</div>
                              </>
                            ) : (
                              <NumberInput aria-label={`Costo de ${p.nombre}`} value={l.costo} min={0} className="h-8" onValueChange={(v) => up(l.itemOCId, { costo: v })} />
                            )}
                          </td>
                        )}
                        <td className="px-3 py-2">
                          <Select size="sm" aria-label="Diferencia" value={l.diferencia} onValueChange={(v) => up(l.itemOCId, { diferencia: v as DiferenciaRecepcion })} options={opciones(DIFERENCIA_LABEL)} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {imp && verCostos && (
              <details className="rounded-card border border-border p-3" open>
                <summary className="cursor-pointer text-[13px] font-semibold">Factura: vencimiento, IVA y percepciones</summary>
                <div className="mt-3">
                  <ImpuestosFactura value={imp} onChange={setImp} netoArticulos={round2(neto)} fecha={fecha} conIva={oc.circuito === 1} />
                </div>
              </details>
            )}
            <FormField label="Observaciones" htmlFor="rec-obs">
              <Input id="rec-obs" value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Ej. 2 bolsas rotas, el chofer firmó la diferencia" />
            </FormField>
          </div>
        </DialogContent>
      </Dialog>
      <CalculadoraUnidades
        open={!!lineaCalc}
        onClose={() => setCalcDe(null)}
        productoId={lineaCalc?.productoId}
        cantidadInicial={lineaCalc?.cantidad}
        onUsar={(u) => lineaCalc && up(lineaCalc.itemOCId, { cantidad: u.cantidad, diferencia: diferenciaPara(lineaCalc, u.cantidad) })}
      />

      <Dialog open={!!avisos} onOpenChange={(v) => !v && setAvisos(null)}>
        <DialogContent
          size="lg"
          title="Subieron costos en esta recepción"
          description="La recepción ya actualizó el costo último y el promedio. Revisá si conviene actualizar los precios de venta ahora."
          footer={
            <>
              <Button variant="secondary" onClick={() => setAvisos(null)}>Más tarde</Button>
              <Button
                onClick={() => {
                  setMasiva(true);
                }}
              >
                <TrendingUp /> Actualizar precios ahora
              </Button>
            </>
          }
        >
          <div className="space-y-2">
            {avisos?.map((a) => {
              const p = prod(a.productoId);
              const lista = db.listasPrecios.find((l) => l.id === "lst_may");
              return (
                <div key={a.productoId} className="flex gap-3 rounded-card border border-warning/30 bg-warning-soft p-3 text-[13px]">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
                  <p>
                    <b>{p?.nombre}</b>: el costo subió <b className="text-warning">{formatPercent(a.subaPct)}</b> ({formatMoney(a.costoAnterior)} → {formatMoney(a.costoNuevo)}). Los precios de venta de este producto quedaron con markup efectivo de{" "}
                    <b className={cn(a.markupMayorista < (lista?.markupPorDefecto ?? 22) ? "text-danger" : "text-ink")}>{formatPercent(a.markupMayorista, { base100: true })}</b> en lista Mayorista (objetivo {lista?.markupPorDefecto} %). ¿Querés actualizar precios ahora?
                  </p>
                </div>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>
      <ActualizacionMasivaDialog
        open={masiva}
        onOpenChange={(v) => {
          setMasiva(v);
          if (!v) setAvisos(null);
        }}
        inicial={inicialMasiva}
      />
    </>
  );
}
