"use client";

import * as React from "react";
import { differenceInCalendarDays, parseISO } from "date-fns";
import { Plus, X } from "lucide-react";
import type { Comprobante, Percepcion, Proveedor } from "@/domain/types";
import { CONCEPTO_PERCEPCION_LABEL, CONCEPTOS_PERCEPCION, diasPagoProveedor, percepcionesHabituales, totalesFacturaCompra, vencimientoPorPlazo, type TotalesFacturaCompra } from "@/domain/facturaCompra";
import type { DatosFacturaProveedor } from "@/store/slices/compras";
import { Button } from "@/components/ui/button";
import { DateInput, NumberInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FormField } from "@/components/ui/form-field";
import { formatMoney } from "@/lib/format";
import { diaLocal } from "@/lib/periodos";
import { cn } from "@/lib/utils";

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface PercepcionForm {
  concepto: Percepcion["concepto"];
  alicuota?: number;
  /** Importe cargado a mano (manda sobre la alícuota). */
  importeManual?: number;
}

export interface ImpuestosForm {
  plazoDias: number;
  /** "aaaa-mm-dd"; vacío = fecha + plazo. */
  vencimiento: string;
  otrosConceptos: number;
  ivaPct: number;
  /** IVA cargado a mano (el que dice la factura); undefined = alícuota sobre el neto. */
  ivaManual?: number;
  percepciones: PercepcionForm[];
  /** Total impreso en la factura, para controlar. */
  totalFactura?: number;
}

/** Valores iniciales: plazo del proveedor, IVA por circuito y las percepciones de su última factura. */
export function impuestosIniciales(prov: Proveedor | undefined, circuito: 1 | 2, ivaPct: number, comprobantes: Comprobante[]): ImpuestosForm {
  return {
    plazoDias: prov ? diasPagoProveedor(prov) : 30,
    vencimiento: "",
    otrosConceptos: 0,
    ivaPct: circuito === 1 ? ivaPct : 0,
    percepciones: prov && circuito === 1 ? percepcionesHabituales(prov.id, comprobantes).map((p) => ({ concepto: p.concepto, alicuota: p.alicuota })) : [],
  };
}

export function importePercepcionForm(p: PercepcionForm, base: number): number {
  if (p.importeManual !== undefined) return r2(p.importeManual);
  return p.alicuota ? r2((base * p.alicuota) / 100) : 0;
}

/** Vencimiento efectivo ("aaaa-mm-dd"). */
export function vencimientoForm(f: ImpuestosForm, fecha: string): string {
  if (f.vencimiento) return f.vencimiento;
  if (!fecha) return "";
  return diaLocal(vencimientoPorPlazo(`${fecha}T12:00:00`, f.plazoDias));
}

export function totalesForm(f: ImpuestosForm, netoArticulos: number): TotalesFacturaCompra {
  const subtotal = r2(netoArticulos + (f.otrosConceptos || 0));
  const iva = f.ivaManual ?? r2((subtotal * f.ivaPct) / 100);
  return totalesFacturaCompra({
    netoArticulos,
    otrosConceptos: f.otrosConceptos,
    iva,
    percepciones: f.percepciones.map((p) => ({ concepto: p.concepto, alicuota: p.alicuota, importe: importePercepcionForm(p, subtotal) })),
  });
}

/** Lo que se manda al servidor. `fecha` en "aaaa-mm-dd". */
export function datosFacturaDeForm(f: ImpuestosForm, fecha: string, netoArticulos: number): DatosFacturaProveedor {
  const t = totalesForm(f, netoArticulos);
  const venc = vencimientoForm(f, fecha);
  return {
    plazoPagoDias: f.plazoDias,
    vencimiento: venc ? `${venc}T12:00:00.000Z` : undefined,
    otrosConceptos: t.otrosConceptos || undefined,
    iva: t.iva,
    percepciones: t.percepciones,
  };
}

/**
 * Impuestos y vencimiento de una factura de proveedor: plazo de pago → vencimiento, flete y otros
 * conceptos, IVA (alícuota o el importe impreso), percepciones (IIBB Bs. As., CABA…) y control
 * contra el total de la factura.
 */
export function ImpuestosFactura({ value, onChange, netoArticulos, fecha, conIva = true, compacto, etiquetaNeto = "Neto artículos" }: { value: ImpuestosForm; onChange: (v: ImpuestosForm) => void; netoArticulos: number; fecha: string; conIva?: boolean; compacto?: boolean; etiquetaNeto?: string }) {
  const f = value;
  const set = (patch: Partial<ImpuestosForm>) => onChange({ ...f, ...patch });
  const t = totalesForm(f, netoArticulos);
  const venc = vencimientoForm(f, fecha);
  const diferencia = f.totalFactura ? r2(f.totalFactura - t.total) : 0;
  const upPerc = (i: number, patch: Partial<PercepcionForm>) => set({ percepciones: f.percepciones.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const usados = new Set(f.percepciones.map((p) => p.concepto));
  const agregar = (concepto: Percepcion["concepto"]) => set({ percepciones: [...f.percepciones, { concepto }] });

  return (
    <div className={cn("grid gap-4", compacto ? "" : "lg:grid-cols-[1fr_320px]")}>
      <div className="min-w-0 space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <FormField label="Plazo de pago (días)" htmlFor="fc-plazo" hint="El pactado con el proveedor">
            <NumberInput id="fc-plazo" value={f.plazoDias} min={0} onValueChange={(v) => set({ plazoDias: Math.round(v), vencimiento: "" })} />
          </FormField>
          <FormField label="Vence" htmlFor="fc-venc" hint={f.vencimiento ? "Cargado a mano" : "Fecha + plazo"}>
            <DateInput
              id="fc-venc"
              value={venc}
              onChange={(e) => {
                const v = e.target.value;
                if (!v) return set({ vencimiento: "" });
                const dias = fecha ? differenceInCalendarDays(parseISO(v), parseISO(fecha)) : f.plazoDias;
                set({ vencimiento: v, plazoDias: Math.max(0, dias) });
              }}
            />
          </FormField>
          <FormField label="Flete y otros conceptos" htmlFor="fc-otros" hint="Gravados, sin IVA (ej. flete, seguro)">
            <NumberInput id="fc-otros" value={f.otrosConceptos} min={0} onValueChange={(v) => set({ otrosConceptos: v })} />
          </FormField>
        </div>
        {conIva && (
          <div className="grid gap-3 sm:grid-cols-3">
            <FormField label="Alícuota de IVA">
              <Select
                value={String(f.ivaPct)}
                onValueChange={(v) => set({ ivaPct: Number(v), ivaManual: undefined })}
                options={[
                  { value: "21", label: "21 %" },
                  { value: "10.5", label: "10,5 %" },
                  { value: "27", label: "27 %" },
                  { value: "0", label: "Sin IVA" },
                ]}
              />
            </FormField>
            <FormField label="IVA" htmlFor="fc-iva" hint={f.ivaManual !== undefined ? <button type="button" className="underline" onClick={() => set({ ivaManual: undefined })}>Volver a calcular</button> : "Corregilo si la factura dice otro importe"}>
              <NumberInput id="fc-iva" value={t.iva} min={0} onValueChange={(v) => set({ ivaManual: v })} />
            </FormField>
          </div>
        )}
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h4 className="text-[13px] font-semibold">Percepciones</h4>
            <span className="text-[12px] text-muted">IIBB, IVA u otras que suman al total</span>
            <div className="ml-auto flex flex-wrap gap-1.5">
              {!usados.has("IIBB_BA") && <Button size="sm" variant="secondary" onClick={() => agregar("IIBB_BA")}><Plus /> IIBB Bs. As.</Button>}
              {!usados.has("IIBB_CABA") && <Button size="sm" variant="secondary" onClick={() => agregar("IIBB_CABA")}><Plus /> IIBB CABA</Button>}
              <Button size="sm" variant="ghost" onClick={() => agregar(CONCEPTOS_PERCEPCION.find((c) => !usados.has(c)) ?? "OTRO")}><Plus /> Otra</Button>
            </div>
          </div>
          {f.percepciones.length === 0 ? (
            <p className="rounded-control border border-dashed border-border py-3 text-center text-[12px] text-muted">Sin percepciones.</p>
          ) : (
            <div className="space-y-2">
              {f.percepciones.map((p, i) => (
                <div key={i} className="grid grid-cols-[minmax(0,1fr)_96px_140px_32px] items-center gap-2">
                  <Select size="sm" aria-label="Concepto" value={p.concepto} onValueChange={(v) => upPerc(i, { concepto: v as Percepcion["concepto"] })} options={CONCEPTOS_PERCEPCION.map((c) => ({ value: c, label: CONCEPTO_PERCEPCION_LABEL[c] }))} />
                  <div className="flex items-center gap-1">
                    <NumberInput aria-label="Alícuota %" className="h-8" value={p.alicuota ?? 0} min={0} onValueChange={(v) => upPerc(i, { alicuota: v || undefined, importeManual: undefined })} />
                    <span className="text-[12px] text-muted">%</span>
                  </div>
                  <NumberInput aria-label="Importe" className="h-8" value={importePercepcionForm(p, t.subtotal)} min={0} onValueChange={(v) => upPerc(i, { importeManual: v })} />
                  <Button size="icon-sm" variant="ghost" aria-label="Quitar percepción" onClick={() => set({ percepciones: f.percepciones.filter((_, j) => j !== i) })}><X /></Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="h-fit rounded-card border border-border bg-[#FAFAF8] p-3 text-[13px]">
        <Fila label={etiquetaNeto} valor={t.netoArticulos} />
        {t.otrosConceptos > 0 && <Fila label="Flete y otros" valor={t.otrosConceptos} />}
        <Fila label="Subtotal neto" valor={t.subtotal} fuerte />
        {conIva && <Fila label={`IVA ${String(f.ivaPct).replace(".", ",")} %`} valor={t.iva} />}
        {t.percepciones.map((p, i) => (
          <Fila key={i} label={`${CONCEPTO_PERCEPCION_LABEL[p.concepto].replace("Percepción ", "Perc. ")}${p.alicuota ? ` ${String(p.alicuota).replace(".", ",")} %` : ""}`} valor={p.importe} />
        ))}
        <div className="mt-2 border-t border-border pt-2">
          <Fila label="Total" valor={t.total} fuerte />
        </div>
        <div className="mt-3">
          <FormField label="Total según la factura" htmlFor="fc-total" hint="Opcional: para controlar que dé igual">
            <NumberInput id="fc-total" value={f.totalFactura ?? 0} min={0} onValueChange={(v) => set({ totalFactura: v || undefined })} />
          </FormField>
          {f.totalFactura ? (
            Math.abs(diferencia) < 0.02 ? (
              <p className="mt-1 text-[12px] text-success">Coincide con la factura.</p>
            ) : (
              <div className="mt-1 text-[12px] text-danger">
                Diferencia {formatMoney(diferencia)}: revisá precios, IVA y percepciones.
                {Math.abs(diferencia) <= 1 && (
                  <button type="button" className="ml-1 font-medium text-ink underline" onClick={() => set({ otrosConceptos: r2((f.otrosConceptos || 0) + (f.ivaManual !== undefined ? diferencia : diferencia / (1 + f.ivaPct / 100))) })}>
                    Es redondeo: ajustar
                  </button>
                )}
              </div>
            )
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Fila({ label, valor, fuerte }: { label: string; valor: number; fuerte?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-3 py-0.5", fuerte ? "font-semibold text-ink" : "text-muted")}>
      <span>{label}</span>
      <span className="tnum">{formatMoney(valor)}</span>
    </div>
  );
}
