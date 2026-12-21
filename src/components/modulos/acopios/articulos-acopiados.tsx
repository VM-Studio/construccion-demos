"use client";
/**
 * Lo que acopió cada cliente (ej. 200 bolsas de cemento): acopiado, retirado y lo que le queda,
 * en el detalle del acopio, en la ficha del cliente (acopios y cuenta corriente) y en los listados.
 */
import * as React from "react";
import Link from "next/link";
import { Boxes } from "lucide-react";
import { useAcopiosResumen, useDb } from "@/store/selectors";
import type { Acopio, EstadoInicial } from "@/domain/types";
import { articulosAcopiados, type ArticuloAcopiado } from "@/domain/acopios";
import { Card } from "@/components/ui/card";
import { StatusBadge } from "@/components/shared/status-badge";
import { formatMoney, formatQty } from "@/lib/format";
import { cn } from "@/lib/utils";

/** "Cemento x 50 kg: quedan 150 de 200 bolsas" para listados (vacío si es solo por importe). */
export function textoAcopiado(acopio: Acopio, db: Pick<EstadoInicial, "notasPedido" | "devoluciones" | "productos">): string {
  return articulosAcopiados(acopio, db.notasPedido, db.devoluciones)
    .map((a) => {
      const p = db.productos.find((x) => x.id === a.productoId);
      const u = p?.unidad ?? "UN";
      return `${p?.nombre ?? "Artículo"}: ${a.queda > 0 ? `quedan ${formatQty(a.queda, u)} de ${formatQty(a.acopiado, u)}` : `retirado todo (${formatQty(a.acopiado, u)})`}`;
    })
    .join(" · ");
}

/** Tabla de artículos acopiados de un acopio (detalle del acopio). */
export function ArticulosAcopiadosCard({ acopio, className, acciones }: { acopio: Acopio; className?: string; acciones?: React.ReactNode }) {
  const db = useDb();
  const filas = articulosAcopiados(acopio, db.notasPedido, db.devoluciones);
  if (!filas.length) return null;
  return (
    <Card className={cn("mb-4", className)}>
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <Boxes className="size-4 text-muted" />
        <h3 className="text-[14px] font-semibold">Artículos acopiados</h3>
        {acciones && <div className="ml-auto flex items-center gap-2">{acciones}</div>}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-table">
          <thead className="bg-[#FAFAF8] text-[12px] text-muted">
            <tr>
              <th className="h-9 px-3 text-left font-medium">Artículo</th>
              <th className="h-9 px-3 text-right font-medium">Acopiado</th>
              <th className="h-9 px-3 text-right font-medium">Retirado</th>
              <th className="h-9 px-3 text-right font-medium">Entregado</th>
              <th className="h-9 px-3 text-right font-medium">Queda por retirar</th>
              <th className="h-9 px-3 text-right font-medium">Precio congelado</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((a) => {
              const p = db.productos.find((x) => x.id === a.productoId);
              const u = p?.unidad ?? "UN";
              return (
                <tr key={a.productoId} className="h-10 border-t border-border align-middle">
                  <td className="px-3 py-2">
                    <span className="mr-2 font-mono text-[11px] text-muted">{p?.codigo}</span>
                    {p?.nombre}
                    {a.observacion && <div className="mt-0.5 text-[12px] italic text-muted">{a.observacion}</div>}
                  </td>
                  <td className="px-3 text-right tnum">{formatQty(a.acopiado, u)}</td>
                  <td className="px-3 text-right tnum">{formatQty(a.retirado, u)}</td>
                  <td className="px-3 text-right text-muted tnum">{formatQty(a.entregado, u)}</td>
                  <td className={cn("px-3 text-right font-semibold tnum", a.queda > 0 ? "text-accent" : "text-muted")}>{formatQty(a.queda, u)}</td>
                  <td className="px-3 text-right tnum">{formatMoney(a.precio)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/**
 * Qué tiene acopiado el cliente: un renglón por artículo de cada acopio vigente (o el saldo en pesos
 * si el acopio es por importe). Va en la ficha (solapa Acopios) y en su cuenta corriente.
 */
export function AcopiadoCliente({ clienteId, className, compacto }: { clienteId: string; className?: string; compacto?: boolean }) {
  const db = useDb();
  const resumen = useAcopiosResumen().filter((r) => r.acopio.clienteId === clienteId && (r.estado === "VIGENTE" || r.estado === "VENCIDO"));
  if (!resumen.length) return null;
  const filas = resumen
    .sort((a, b) => a.acopio.fechaCreacion.localeCompare(b.acopio.fechaCreacion))
    .flatMap((r): { key: string; r: typeof r; articulo?: ArticuloAcopiado }[] => {
      const arts = articulosAcopiados(r.acopio, db.notasPedido, db.devoluciones);
      if (!arts.length) return [{ key: r.acopio.id, r, articulo: undefined }];
      return arts.map((a) => ({ key: `${r.acopio.id}-${a.productoId}`, r, articulo: a }));
    });
  const saldo = resumen.reduce((a, r) => a + r.saldo, 0);
  return (
    <Card className={cn("mb-4", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h3 className="flex items-center gap-2 text-[14px] font-semibold"><Boxes className="size-4 text-muted" /> Lo que tiene acopiado</h3>
        <span className="text-[12px] text-muted">Saldo en acopios <b className="text-ink tnum">{formatMoney(saldo)}</b></span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[680px] text-table">
          <thead className="bg-[#FAFAF8] text-[12px] text-muted">
            <tr>
              <th className="h-9 px-3 text-left font-medium">Acopio</th>
              <th className="h-9 px-3 text-left font-medium">Artículo</th>
              <th className="h-9 px-3 text-right font-medium">Acopiado</th>
              <th className="h-9 px-3 text-right font-medium">Retirado</th>
              <th className="h-9 px-3 text-right font-medium">Le queda</th>
              {!compacto && <th className="h-9 px-3 text-right font-medium">Saldo del acopio</th>}
              {!compacto && <th className="h-9 px-3 text-left font-medium">Estado</th>}
            </tr>
          </thead>
          <tbody>
            {filas.map(({ key, r, articulo: a }, i) => {
              const primera = i === 0 || filas[i - 1].r.acopio.id !== r.acopio.id;
              const p = a ? db.productos.find((x) => x.id === a.productoId) : undefined;
              const u = p?.unidad ?? "UN";
              return (
                <tr key={key} className={cn("h-10", primera && "border-t border-border")}>
                  <td className="whitespace-nowrap px-3 font-mono text-[12px]">{primera && <Link href={`/acopios/${r.acopio.id}`} className="hover:underline">{r.acopio.numero}</Link>}</td>
                  <td className="px-3">{a ? p?.nombre : <span className="text-muted">Por importe (lo que necesite de la lista congelada)</span>}</td>
                  <td className="px-3 text-right tnum">{a ? formatQty(a.acopiado, u) : formatMoney(r.acopio.importe)}</td>
                  <td className="px-3 text-right tnum">{a ? formatQty(a.retirado, u) : formatMoney(r.retirado)}</td>
                  <td className={cn("px-3 text-right font-semibold tnum", (a ? a.queda : r.saldo) > 0 ? "text-accent" : "text-muted")}>{a ? formatQty(a.queda, u) : formatMoney(r.saldo)}</td>
                  {!compacto && <td className="px-3 text-right tnum">{primera ? formatMoney(r.saldo) : ""}</td>}
                  {!compacto && <td className="px-3">{primera && <StatusBadge tipo="ACOPIO" estado={r.estado} />}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
