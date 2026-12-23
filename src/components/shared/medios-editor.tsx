"use client";
/**
 * Medios de pago de un cobro o pago: efectivo en pesos o en dólares (con el tipo de cambio del día
 * cargado a mano → pesos), caja chica donde entra el efectivo, transferencia, Mercado Pago, cheques
 * y comisión retenida. El importe de cada medio siempre está en pesos.
 */
import * as React from "react";
import { HandCoins, Plus, Trash2 } from "lucide-react";
import type { MedioCobro, MedioPago } from "@/domain/types";
import { MEDIO_PAGO_LABEL, opciones } from "@/domain/estados";
import { aceptaMoneda, cajaPorDefecto, cuentaMercadoPago, entregadoYVuelto } from "@/domain/caja";
import { SelectorBanco, SelectorRazonSocial } from "./multiempresa";
import { useDb } from "@/store/selectors";
import { Button } from "@/components/ui/button";
import { Input, NumberInput, DateInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Segmented } from "@/components/ui/tabs";
import { formatMoney } from "@/lib/format";
import { diaLocal } from "@/lib/periodos";
import { newId } from "@/lib/utils";

/** _vuelto: fila de vuelto (efectivo que se le devuelve al cliente; se carga en positivo y se manda negativo). */
export type FilaMedio = MedioCobro & { _id: string; _vuelto?: boolean };

const r2 = (n: number) => Math.round(n * 100) / 100;
const deInput = (v: string) => {
  const [y, m, d] = v.split("-").map(Number);
  return new Date(y, m - 1, d, 12).toISOString();
};

export function nuevoMedio(medio: MedioPago = "EFECTIVO", importe = 0): FilaMedio {
  return { _id: newId("m"), medio, importe: r2(importe) };
}

/** Pesos de un medio (dólares × tipo de cambio), con signo: el vuelto resta. */
export function pesosDe(m: MedioCobro | FilaMedio): number {
  const base = m.medio === "EFECTIVO" && m.moneda === "USD" ? r2((m.importeME ?? 0) * (m.tipoCambio ?? 0)) : Math.abs(m.importe || 0);
  return ("_vuelto" in m && m._vuelto) || m.importe < 0 ? -base : base;
}

/** Medios listos para mandar al servidor (sin la clave interna, con el importe en pesos; el vuelto, negativo). */
export function mediosParaEnviar(ms: FilaMedio[]): MedioCobro[] {
  return ms
    .map(({ _id, _vuelto, ...m }) => {
      void _id;
      return { ...m, importe: pesosDe({ ...m, _id: "", _vuelto }) };
    })
    .filter((m) => m.importe !== 0);
}

/** Filas para editar medios ya guardados (el vuelto viene negativo y se muestra en positivo). */
export function filasDeMedios(ms: MedioCobro[]): FilaMedio[] {
  return ms.map((m) => ({ ...m, _id: newId("m"), ...(m.importe < 0 ? { _vuelto: true, importe: -m.importe } : {}) }));
}

/** Lo que entregó el cliente y el vuelto que se le da (en pesos). */
export function entregadoYVueltoDe(ms: FilaMedio[]) {
  return entregadoYVuelto(ms.map((m) => ({ ...m, importe: pesosDe(m) })));
}

// Mercado Pago: cómo pagó (QR o transferencia) va adelante de la referencia: "QR · 12345".
const MODO_MP = /^(QR|Transferencia)(?:\s·\s)?/i;
const esQR = (m: Pick<MedioCobro, "referencia">) => /^QR\b/i.test(m.referencia ?? "");
const detalleMP = (m: Pick<MedioCobro, "referencia">) => (m.referencia ?? "").replace(MODO_MP, "");
const conModoMP = (m: Pick<MedioCobro, "referencia">, modo: "QR" | "TRANSFERENCIA", detalle = detalleMP(m)) => [modo === "QR" ? "QR" : "Transferencia", detalle].filter(Boolean).join(" · ");

type FormaRapida = "EFECTIVO" | "MP_QR" | "MP_TRANSFERENCIA" | "TRANSFERENCIA";

/** Mostrador: con qué paga, en un toque. Pone el total en ese medio; para combinar varios se usa el detalle de abajo. */
export function CobroRapido({ medios, onChange, total, sucursalId }: { medios: FilaMedio[]; onChange: (m: FilaMedio[]) => void; total: number; sucursalId?: string }) {
  const db = useDb();
  const uno = medios.length === 1 ? medios[0] : undefined;
  const actual: FormaRapida | undefined = !uno || uno.moneda === "USD" ? undefined : uno.medio === "EFECTIVO" ? "EFECTIVO" : uno.medio === "MERCADOPAGO" ? (esQR(uno) ? "MP_QR" : "MP_TRANSFERENCIA") : uno.medio === "TRANSFERENCIA" ? "TRANSFERENCIA" : undefined;
  const caja = cajaPorDefecto(db.cajas, sucursalId);
  const elegir = (f: FormaRapida) => {
    const mp = f === "MP_QR" || f === "MP_TRANSFERENCIA";
    const m = nuevoMedio(mp ? "MERCADOPAGO" : (f as MedioPago), total);
    onChange([{ ...m, ...(f === "EFECTIVO" ? { cajaId: caja?.id } : {}), ...(mp ? { bancoId: cuentaMercadoPago(db.bancos ?? [])?.id, referencia: f === "MP_QR" ? "QR" : "Transferencia" } : {}) }]);
  };
  const boton = (f: FormaRapida, texto: string, destino: string) => (
    <button type="button" key={f} aria-pressed={actual === f} onClick={() => elegir(f)} className={`rounded-control border px-2.5 py-2 text-left transition-colors ${actual === f ? "border-ink bg-subtle" : "border-border hover:border-border-strong"}`}>
      <span className="block text-[13px] font-medium text-ink">{texto}</span>
      <span className="block text-[11px] text-muted">{destino}</span>
    </button>
  );
  return (
    <div className="grid grid-cols-2 gap-2" role="group" aria-label="Con qué paga">
      {boton("EFECTIVO", "Efectivo", `entra a ${caja?.nombre ?? "caja chica"}`)}
      {boton("MP_QR", "Mercado Pago", "con QR")}
      {boton("MP_TRANSFERENCIA", "Mercado Pago", "por transferencia")}
      {boton("TRANSFERENCIA", "Banco", "transferencia: elegís cuál")}
    </div>
  );
}

/** Medios que pasan por un banco o billetera propia (se elige a cuál entra / de cuál sale). */
const PASA_POR_BANCO = new Set<MedioPago>(["TRANSFERENCIA", "MERCADOPAGO", "TARJETA"]);

export interface MediosEditorProps {
  medios: FilaMedio[];
  onChange: (m: FilaMedio[]) => void;
  sucursalId?: string;
  sinComision?: boolean;
  permitirCheques?: boolean;
  /** cobro: entra plata (cheques de terceros); pago: sale plata (cheques y eCheqs propios). */
  sentido?: "cobro" | "pago";
  /** Medios a ofrecer (por defecto todos). */
  opcionesMedio?: { value: MedioPago; label: string }[];
  /** Razón social del documento: la que toma cada medio si no se elige otra. */
  razonSocialId?: string;
  /**
   * Cobros: lo que hay que cobrar. Si el cliente entrega más en efectivo (ej. dólares) se ofrece
   * «Dar vuelto» con la diferencia: sale de la caja en el mismo recibo.
   */
  aCobrar?: number;
}

export function MediosEditor({ medios, onChange, sucursalId, sinComision = true, permitirCheques = true, sentido = "cobro", opcionesMedio, razonSocialId, aCobrar }: MediosEditorProps) {
  const db = useDb();
  const cajas = db.cajas.filter((c) => c.activa).sort((a, b) => a.orden - b.orden);
  const hayRazones = (db.razonesSociales ?? []).some((r) => r.activa);
  const up = (id: string, patch: Partial<FilaMedio>) => onChange(medios.map((m) => (m._id === id ? { ...m, ...patch } : m)));
  const opts = opcionesMedio ?? opciones(MEDIO_PAGO_LABEL).filter((o) => o.value !== "COMPENSACION" && (!sinComision || o.value !== "COMISION") && (permitirCheques || (o.value !== "CHEQUE" && o.value !== "ECHEQ")));
  const cajasDe = (usd: boolean) => cajas.filter((c) => aceptaMoneda(c, usd ? "USD" : "ARS"));
  return (
    // Se adapta al ancho de su caja (no al de la pantalla): vive tanto en diálogos anchos como en la
    // columna angosta del resumen de la venta.
    <div className="@container space-y-2">
      {medios.map((m) => {
        const esCheque = m.medio === "CHEQUE" || m.medio === "ECHEQ";
        const usd = m.medio === "EFECTIVO" && m.moneda === "USD";
        const cajasMoneda = cajasDe(usd);
        const cajaDef = cajaPorDefecto(db.cajas, sucursalId, usd ? "USD" : "ARS");
        const cajaSel = m.cajaId && cajasMoneda.some((c) => c.id === m.cajaId) ? m.cajaId : cajaDef?.id;
        const conBanco = PASA_POR_BANCO.has(m.medio as MedioPago) || (sentido === "pago" && esCheque && !m.chequeId);
        return (
          <div key={m._id} className="space-y-2 rounded-control border border-border p-2">
            <div className="grid gap-2 @md:grid-cols-[150px_minmax(0,1fr)_auto]">
              {m._vuelto ? (
                <div className="flex h-8 items-center gap-1.5 rounded-control bg-subtle px-2 text-[12px] font-medium text-ink"><HandCoins className="size-3.5 text-muted" /> Vuelto en efectivo</div>
              ) : m.chequeId ? (
                <div className="flex h-8 items-center rounded-control bg-accent-soft px-2 text-[12px] font-medium text-accent">Cheque de cartera</div>
              ) : (
                <Select size="sm" aria-label="Medio" value={m.medio} onValueChange={(v) => up(m._id, { medio: v as MedioPago, moneda: undefined, importeME: undefined, tipoCambio: undefined, cajaId: v === "EFECTIVO" ? (m.cajaId ?? cajaPorDefecto(db.cajas, sucursalId)?.id) : undefined, bancoId: v === "EFECTIVO" ? undefined : v === "MERCADOPAGO" ? (cuentaMercadoPago(db.bancos ?? [])?.id ?? m.bancoId) : m.bancoId })} options={opts} />
              )}
              <div className="flex flex-wrap items-center gap-2">
                {m.medio === "EFECTIVO" && (
                  <Segmented value={usd ? "USD" : "ARS"} onChange={(v) => up(m._id, v === "USD" ? { moneda: "USD", importeME: m.importeME ?? 0, tipoCambio: m.tipoCambio ?? 0, cajaId: cajaPorDefecto(db.cajas, sucursalId, "USD")?.id } : { moneda: undefined, importeME: undefined, tipoCambio: undefined, cajaId: cajaPorDefecto(db.cajas, sucursalId)?.id })} options={[{ value: "ARS", label: "Pesos" }, { value: "USD", label: "Dólares" }]} />
                )}
                {usd ? (
                  <>
                    <label className="flex items-center gap-1 text-[12px] text-muted">US$<NumberInput aria-label="Dólares" value={m.importeME ?? 0} min={0} className="h-8 w-24" onValueChange={(v) => up(m._id, { importeME: v })} /></label>
                    <label className="flex items-center gap-1 text-[12px] text-muted">× cambio $<NumberInput aria-label="Tipo de cambio del día" value={m.tipoCambio ?? 0} min={0} className="h-8 w-24" onValueChange={(v) => up(m._id, { tipoCambio: v })} /></label>
                    <span className="text-[13px] font-medium tnum">= {formatMoney(Math.abs(pesosDe(m)))}</span>
                  </>
                ) : (
                  <NumberInput aria-label="Importe" disabled={!!m.chequeId} value={m.importe} min={0} className="h-8 w-36" onValueChange={(v) => up(m._id, { importe: v })} />
                )}
                {m.medio === "EFECTIVO" && (cajasMoneda.length > 1 || (usd && cajasMoneda.length > 0)) && (
                  <div className="w-[170px]"><Select size="sm" aria-label="Caja" value={cajaSel ?? ""} onValueChange={(v) => up(m._id, { cajaId: v })} options={cajasMoneda.map((c) => ({ value: c.id, label: c.nombre }))} /></div>
                )}
                {usd && !cajasMoneda.length && <span className="text-[12px] text-warning">No hay una caja para dólares: creala en Caja chica.</span>}
              </div>
              <Button size="icon-sm" variant="ghost" className="justify-self-end" aria-label="Quitar medio" disabled={medios.length === 1} onClick={() => onChange(medios.filter((x) => x._id !== m._id))}>
                <Trash2 className="text-muted" />
              </Button>
            </div>
            {m.chequeId ? (
              <p className="px-1 text-[12px] text-muted">{m.banco} Nº {m.numeroCheque} · cobro {m.fechaCobro ? diaLocal(m.fechaCobro).split("-").reverse().join("/") : "—"} · endosado</p>
            ) : esCheque ? (
              <div className={sentido === "pago" ? "grid gap-2 @sm:grid-cols-2" : "grid gap-2 @md:grid-cols-3"}>
                {sentido === "cobro" && <Input className="h-8 text-[13px]" aria-label="Banco del cheque" placeholder="Banco del cheque" value={m.banco ?? ""} onChange={(e) => up(m._id, { banco: e.target.value })} />}
                <Input className="h-8 text-[13px]" aria-label="Número de cheque" placeholder="Número" value={m.numeroCheque ?? ""} onChange={(e) => up(m._id, { numeroCheque: e.target.value })} />
                <DateInput className="h-8 text-[13px]" aria-label="Fecha de cobro" value={m.fechaCobro ? diaLocal(m.fechaCobro) : ""} onChange={(e) => up(m._id, { fechaCobro: e.target.value ? deInput(e.target.value) : undefined })} />
              </div>
            ) : m.medio === "MERCADOPAGO" ? (
              <div className="flex flex-wrap items-center gap-2">
                <Segmented value={esQR(m) ? "QR" : "TRANSFERENCIA"} onChange={(v) => up(m._id, { referencia: conModoMP(m, v) })} options={[{ value: "TRANSFERENCIA", label: "Transferencia" }, { value: "QR", label: "QR" }]} />
                <Input className="h-8 min-w-[120px] flex-1 text-[13px]" aria-label="Referencia" placeholder="Número de operación (opcional)" value={detalleMP(m)} onChange={(e) => up(m._id, { referencia: conModoMP(m, esQR(m) ? "QR" : "TRANSFERENCIA", e.target.value) })} />
              </div>
            ) : m.medio !== "EFECTIVO" ? (
              <Input className="h-8 text-[13px]" aria-label="Referencia" placeholder={m.medio === "TRANSFERENCIA" ? "Número de operación (opcional)" : m.medio === "TARJETA" ? "Tarjeta y cupón (opcional)" : "Referencia (opcional)"} value={m.referencia ?? ""} onChange={(e) => up(m._id, { referencia: e.target.value })} />
            ) : null}
            {m._vuelto && (
              <p className="px-1 text-[12px] text-muted">
                Se le devuelve al cliente: sale de {db.cajas.find((c) => c.id === cajaSel)?.nombre ?? "la caja"} como egreso y descuenta del total del recibo.
              </p>
            )}
            {!m.chequeId && !m._vuelto && (conBanco || hayRazones) && (
              <div className="flex flex-wrap items-center gap-2">
                {conBanco && <SelectorBanco className="w-[240px] max-w-full" razonSocialId={m.razonSocialId ?? razonSocialId} value={m.bancoId} placeholder={sentido === "pago" ? "Sale de… (banco)" : m.medio === "TRANSFERENCIA" ? "¿A qué banco entró?" : "Entra a… (cuenta)"} onChange={(v) => up(m._id, { bancoId: v })} />}
                {hayRazones && <SelectorRazonSocial conCampo={false} size="sm" className="w-[200px]" label="Razón social del medio" value={m.razonSocialId ?? razonSocialId} onChange={(v) => up(m._id, { razonSocialId: v })} />}
              </div>
            )}
          </div>
        );
      })}
      <div className="flex flex-wrap items-center gap-1">
        <Button size="sm" variant="ghost" onClick={() => onChange([...medios, { ...nuevoMedio("TRANSFERENCIA"), cajaId: undefined }])}>
          <Plus /> Agregar otro medio
        </Button>
        {sentido === "cobro" && !medios.some((m) => m._vuelto) && medios.some((m) => m.medio === "EFECTIVO") && (
          <Button
            size="sm"
            variant="ghost"
            title="Pagó de más en efectivo (ej. en dólares) y se le devuelve la diferencia"
            onClick={() => {
              const { entregado } = entregadoYVueltoDe(medios);
              const sugerido = aCobrar !== undefined && aCobrar > 0 ? r2(Math.max(0, entregado - aCobrar)) : 0;
              onChange([...medios, { ...nuevoMedio("EFECTIVO", sugerido), _vuelto: true, cajaId: cajaPorDefecto(db.cajas, sucursalId)?.id }]);
            }}
          >
            <HandCoins /> Dar vuelto
          </Button>
        )}
        {(() => {
          const { entregado, vuelto } = entregadoYVueltoDe(medios);
          return vuelto > 0 ? (
            <span className="ml-auto text-[12px] text-muted">
              Entregó <b className="text-ink tnum">{formatMoney(entregado)}</b> · vuelto <b className="text-ink tnum">{formatMoney(vuelto)}</b> · queda <b className="text-ink tnum">{formatMoney(r2(entregado - vuelto))}</b>
            </span>
          ) : null;
        })()}
      </div>
    </div>
  );
}
