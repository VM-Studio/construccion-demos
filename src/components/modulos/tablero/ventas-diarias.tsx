"use client";
/** Lo que vende cada sucursal por día: hoy destacado arriba y el detalle de los últimos días. */
import * as React from "react";
import { Store } from "lucide-react";
import { ventasPorDiaYSucursal } from "@/domain/metricas";
import { useDb, useSucursalActiva } from "@/store/selectors";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Segmented } from "@/components/ui/tabs";
import { formatDate, formatMoney } from "@/lib/format";
import { diaLocal } from "@/lib/periodos";
import { cn } from "@/lib/utils";

const ventas = (n: number) => `${n} venta${n === 1 ? "" : "s"}`;

export function VentasDiarias({ className }: { className?: string }) {
  const db = useDb();
  const activa = useSucursalActiva();
  const [dias, setDias] = React.useState<"7" | "14" | "30">("7");
  const hoy = diaLocal(new Date());
  const filas = React.useMemo(() => {
    const [y, m, d] = hoy.split("-").map(Number);
    return ventasPorDiaYSucursal(db, diaLocal(new Date(y, m - 1, d - Number(dias) + 1)), hoy);
  }, [db, dias, hoy]);
  // Todas las sucursales que venden (CD solo entrega: aparece si alguna vez vendió en el período).
  const conVentas = new Set(filas.flatMap((f) => Object.keys(f.porSucursal)));
  const depositosDeSalida = new Set(db.productos.map((p) => p.depositoSalidaId).filter(Boolean));
  const sucursales = db.sucursales.filter((s) => (!activa || s.id === activa) && (conVentas.has(s.id) || !depositosDeSalida.has(s.depositoId)));
  const deHoy = filas[0];
  const suma = (id: string) => filas.reduce((a, f) => ({ total: a.total + (f.porSucursal[id]?.total ?? 0), cantidad: a.cantidad + (f.porSucursal[id]?.cantidad ?? 0) }), { total: 0, cantidad: 0 });
  const delDia = (f: (typeof filas)[number]) => sucursales.reduce((a, s) => ({ total: a.total + (f.porSucursal[s.id]?.total ?? 0), cantidad: a.cantidad + (f.porSucursal[s.id]?.cantidad ?? 0) }), { total: 0, cantidad: 0 });
  const total = sucursales.reduce((a, s) => a + suma(s.id).total, 0);
  return (
    <Card className={className} data-tour="ventas-diarias">
      <CardHeader className="flex-wrap">
        <div className="flex items-center gap-2">
          <Store className="size-4 text-muted" />
          <CardTitle>Ventas por día de cada sucursal</CardTitle>
        </div>
        <Segmented value={dias} onChange={setDias} options={[{ value: "7", label: "7 días" }, { value: "14", label: "14 días" }, { value: "30", label: "30 días" }]} />
      </CardHeader>
      <div className="flex flex-wrap border-y border-border">
        {sucursales.map((s) => {
          const x = deHoy?.porSucursal[s.id];
          return (
            <div key={s.id} className="min-w-[180px] flex-1 border-r border-border px-4 py-3 last:border-r-0">
              <div className="text-[12px] text-muted">{s.nombre} · hoy</div>
              <div className="text-[20px] font-semibold tnum">{formatMoney(x?.total ?? 0, { decimals: false })}</div>
              <div className="text-[12px] text-muted">{ventas(x?.cantidad ?? 0)}</div>
            </div>
          );
        })}
      </div>
      <div className="max-h-[360px] overflow-auto">
        <table className="w-full min-w-[520px] text-table">
          <thead className="sticky top-0 bg-[#FAFAF8]">
            <tr className="text-[12px] text-muted">
              <th className="h-9 px-4 text-left font-medium">Día</th>
              {sucursales.map((s) => <th key={s.id} className="h-9 px-3 text-right font-medium">{s.nombre}</th>)}
              {sucursales.length > 1 && <th className="h-9 px-4 text-right font-medium">Total</th>}
            </tr>
          </thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f.dia} className={cn("h-10 border-t border-border", f.dia === hoy && "bg-subtle font-medium")}>
                <td className="whitespace-nowrap px-4 capitalize">{f.dia === hoy ? "Hoy" : formatDate(`${f.dia}T12:00:00`, "EEE dd/MM")}</td>
                {sucursales.map((s) => {
                  const x = f.porSucursal[s.id];
                  return (
                    <td key={s.id} className="whitespace-nowrap px-3 text-right tnum">
                      {x ? <>{formatMoney(x.total, { decimals: false })} <span className="text-[11px] font-normal text-muted">· {x.cantidad}</span></> : <span className="text-disabled">—</span>}
                    </td>
                  );
                })}
                {sucursales.length > 1 && <td className="whitespace-nowrap px-4 text-right font-medium tnum">{delDia(f).cantidad || delDia(f).total ? formatMoney(delDia(f).total, { decimals: false }) : "—"}</td>}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="h-10 border-t border-border-strong bg-[#FAFAF8] font-semibold">
              <td className="px-4">Total</td>
              {sucursales.map((s) => <td key={s.id} className="whitespace-nowrap px-3 text-right tnum">{formatMoney(suma(s.id).total, { decimals: false })} <span className="text-[11px] font-normal text-muted">· {suma(s.id).cantidad}</span></td>)}
              {sucursales.length > 1 && <td className="whitespace-nowrap px-4 text-right text-accent tnum">{formatMoney(total, { decimals: false })}</td>}
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="border-t border-border px-4 py-2 text-[12px] text-muted">Ventas confirmadas, con IVA y menos devoluciones; al lado, la cantidad de ventas. Los retiros de acopio no suman (ya se facturaron).</p>
    </Card>
  );
}
