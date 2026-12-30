"use client";
/**
 * Material que se le debe al cliente y todavía está en su acopio (no lo retiró): un renglón por
 * artículo acopiado, o el saldo en pesos si el acopio es por importe. Es pendiente de entrega aunque
 * no tenga nota de pedido.
 */
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Truck } from "lucide-react";
import { useAcopiosResumen, useDb, usePuede } from "@/store/selectors";
import type { LineaEnAcopio } from "@/domain/acopios";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/shared/status-badge";
import { formatDate, formatMoney } from "@/lib/format";
import { presentarLinea } from "@/lib/lineas";
import { cn } from "@/lib/utils";

export function EnAcopioTabla({ lineas, mostrarCliente, className }: { lineas: LineaEnAcopio[]; mostrarCliente?: boolean; className?: string }) {
  const db = useDb();
  const router = useRouter();
  const puede = usePuede("acopios.editar");
  const resumen = useAcopiosResumen();
  if (!lineas.length) return null;
  const total = lineas.reduce((a, l) => a + l.importe, 0);
  return (
    <Card className={cn("mb-4", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div>
          <h3 className="text-[14px] font-semibold">En acopio, todavía no retirado</h3>
          <p className="text-[12px] text-muted">Material que se le debe al cliente. «Entregar» arma la nota de pedido de retiro.</p>
        </div>
        <span className="text-[12px] text-muted">Total <b className="text-ink tnum">{formatMoney(total)}</b></span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-table">
          <thead className="bg-[#FAFAF8] text-[12px] text-muted">
            <tr>
              {mostrarCliente && <th className="h-9 px-3 text-left font-medium">Cliente</th>}
              <th className="h-9 px-3 text-left font-medium">Acopio</th>
              <th className="h-9 px-3 text-left font-medium">Artículo</th>
              <th className="h-9 px-3 text-right font-medium">Falta entregar</th>
              <th className="h-9 px-3 text-right font-medium">Precio congelado</th>
              <th className="h-9 px-3 text-right font-medium">$ pendiente</th>
              <th className="h-9 px-3 text-left font-medium">Vence</th>
              {puede && <th className="h-9 w-[120px] px-3" />}
            </tr>
          </thead>
          <tbody>
            {lineas.map((l) => {
              const r = resumen.find((x) => x.acopio.id === l.acopioId);
              const p = l.productoId ? db.productos.find((x) => x.id === l.productoId) : undefined;
              const c = db.clientes.find((x) => x.id === l.clienteId);
              const linea = l.cantidad !== undefined ? presentarLinea({ cantidad: l.cantidad, precioUnitario: l.precio ?? 0, unidadVenta: l.unidadVenta, cantidadVenta: l.cantidadVenta }, p) : undefined;
              return (
                <tr key={l.key} className="h-10 border-t border-border">
                  {mostrarCliente && <td className="px-3 py-1.5"><Link href={`/clientes/${l.clienteId}?tab=pendiente`} className="hover:underline">{c?.nombreFantasia ?? c?.razonSocial}</Link></td>}
                  <td className="whitespace-nowrap px-3 py-1.5 font-mono text-[12px]"><Link href={`/acopios/${l.acopioId}`} className="hover:underline">{r?.acopio.numero}</Link></td>
                  <td className="px-3 py-1.5">
                    {p ? <><span className="mr-2 font-mono text-[11px] text-muted">{p.codigo}</span>{p.nombre}</> : l.tipo === "USADO" ? <span className="text-muted">Ya usado en otros artículos</span> : <span className="text-muted">Saldo en pesos (lo que necesite de la lista congelada)</span>}
                    {l.observacion && <div className="mt-0.5 text-[12px] italic text-muted">{l.observacion}</div>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-right font-semibold text-accent tnum">{linea?.texto ?? "—"}</td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-right tnum">{linea ? formatMoney(linea.precio) : "—"}</td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-right font-medium tnum">{formatMoney(l.importe)}</td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-muted">{r && (r.estado === "VENCIDO" ? <StatusBadge tipo="ACOPIO" estado="VENCIDO" /> : formatDate(r.acopio.fechaVencimiento))}</td>
                  {puede && (
                    <td className="px-3 py-1.5 text-right">
                      {l.tipo !== "USADO" && (
                        <Button size="sm" variant="secondary" onClick={() => router.push(`/ventas/notas-pedido/nueva?cliente=${l.clienteId}&origen=acopio&acopio=${l.acopioId}${l.productoId ? `&articulo=${l.productoId}` : ""}`)}>
                          <Truck /> Entregar
                        </Button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
