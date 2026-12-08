"use client";

import * as React from "react";
import Link from "next/link";
import { Calculator, Mountain, PackagePlus } from "lucide-react";
import { useDb, useDepositoActivo, usePosiciones, usePuede, posicionEn } from "@/store/selectors";
import type { Producto } from "@/domain/types";
import { contenidoEnBase, presentacionesDe } from "@/domain/sueltos";
import { factorUnidad } from "@/domain/unidades";
import { CalculadoraUnidades } from "@/components/shared/calculadora-unidades";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { formatNumber, formatQty } from "@/lib/format";
import { cn } from "@/lib/utils";

const DIAS = [7, 30, 90];
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Materiales sueltos: por cada material a granel (arena, piedra, cascote…) cuánto queda suelto,
 * cuántos bolsones y bolsitas hay armados, el total equivalente y cuánto se va yendo en las
 * ventas (notas de pedido no anuladas del período, netas de devoluciones), con los días que alcanza.
 */
export function SueltosTab() {
  const db = useDb();
  const posiciones = usePosiciones();
  const depositoActivo = useDepositoActivo();
  const puedeArmar = usePuede("stock.ajustar");
  const [dias, setDias] = React.useState(30);
  const [deposito, setDeposito] = React.useState<string>(depositoActivo ?? "");
  const [armar, setArmar] = React.useState<string | null>(null);
  const [calc, setCalc] = React.useState<string | null>(null);

  // Materiales: los que tienen presentaciones o se guardan en m³ / toneladas con peso cargado.
  const materiales = React.useMemo(
    () =>
      db.productos
        .filter((p) => p.activo && !p.presentacionDeId && (presentacionesDe(p.id, db.productos).length > 0 || (["M3", "TN"].includes(p.unidad) && factorUnidad(p, p.unidad === "M3" ? "TN" : "M3") !== null)))
        .sort((a, b) => a.nombre.localeCompare(b.nombre)),
    [db.productos],
  );

  // Lo vendido por artículo en el período (cantidad neta de devoluciones).
  const vendido = React.useMemo(() => {
    const desde = Date.now() - dias * 86_400_000;
    const m = new Map<string, number>();
    for (const np of db.notasPedido) {
      if (np.estado === "ANULADA" || np.estado === "BORRADOR" || new Date(np.fecha).getTime() < desde) continue;
      if (deposito && np.depositoId !== deposito) continue;
      for (const it of np.items) m.set(it.productoId, (m.get(it.productoId) ?? 0) + it.cantidad - (it.devueltos ?? 0));
    }
    return m;
  }, [db.notasPedido, dias, deposito]);

  const fisico = (p: Producto) => posicionEn(posiciones.get(p.id), deposito || null).fisico;
  const filas = materiales.map((mat) => {
    const pres = presentacionesDe(mat.id, db.productos).map((pr) => {
      const c = contenidoEnBase(pr, mat) ?? 0;
      return { pr, c, stock: fisico(pr), vendido: vendido.get(pr.id) ?? 0 };
    });
    const granel = fisico(mat);
    const vendidoGranel = vendido.get(mat.id) ?? 0;
    const total = granel + pres.reduce((a, x) => a + x.stock * x.c, 0);
    const salida = vendidoGranel + pres.reduce((a, x) => a + x.vendido * x.c, 0);
    const porDia = salida / dias;
    const tn = mat.unidad === "TN" ? 1 : factorUnidad(mat, "TN");
    return { mat, pres, granel, vendidoGranel, total, salida, porDia, alcanza: porDia > 0 ? total / porDia : null, tn };
  });

  const enTn = (n: number, tn: number | null, unidad: string) => (tn && unidad !== "TN" ? <span className="block text-[11px] text-muted">{formatQty(r3(n / tn), "TN")}</span> : null);

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select size="sm" aria-label="Depósito" className="w-48" value={deposito || "todos"} onValueChange={(v) => setDeposito(v === "todos" ? "" : v)} options={[{ value: "todos", label: "Todos los depósitos" }, ...db.depositos.map((d) => ({ value: d.id, label: d.nombre }))]} />
        <Select size="sm" aria-label="Período de ventas" className="w-44" value={String(dias)} onValueChange={(v) => setDias(Number(v))} options={DIAS.map((d) => ({ value: String(d), label: `Ventas de ${d} días` }))} />
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => setCalc("")}><Calculator /> Calculadora</Button>
          {puedeArmar && <Button size="sm" onClick={() => setArmar("")}><PackagePlus /> Armar bolsones</Button>}
        </div>
      </div>

      {filas.length === 0 ? (
        <EmptyState
          icono={Mountain}
          titulo="Todavía no hay materiales sueltos"
          descripcion="Cargá la arena, la piedra o el cascote en m³ con su peso por m³, y creá los bolsones y bolsitas como artículos que se arman con ese material (en la ficha del artículo, sección Otras unidades)."
          accion={<Link href="/productos" className="text-[13px] font-medium underline underline-offset-2">Ir a Artículos</Link>}
        />
      ) : (
        <div className="space-y-3">
          {filas.map((f) => (
            <div key={f.mat.id} className="rounded-card border border-border bg-surface">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
                <div>
                  <Link href={`/productos?id=${f.mat.id}`} className="font-medium hover:underline">{f.mat.nombre}</Link>
                  <span className="ml-2 font-mono text-[11px] text-muted">{f.mat.codigo}</span>
                </div>
                <div className="flex gap-1.5">
                  <Button size="sm" variant="ghost" onClick={() => setCalc(f.mat.id)}><Calculator /> Calcular</Button>
                  {puedeArmar && f.pres.length > 0 && <Button size="sm" variant="secondary" onClick={() => setArmar(f.mat.id)}><PackagePlus /> Armar</Button>}
                </div>
              </div>
              <table className="w-full text-table">
                <thead>
                  <tr className="text-[12px] text-muted">
                    <th className="px-4 py-1.5 text-left font-medium">Cómo está</th>
                    <th className="px-4 py-1.5 text-right font-medium">Stock</th>
                    <th className="px-4 py-1.5 text-right font-medium">Equivale a</th>
                    <th className="px-4 py-1.5 text-right font-medium">Vendido ({dias} días)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-t border-border">
                    <td className="px-4 py-1.5">A granel</td>
                    <td className="px-4 py-1.5 text-right tnum">{formatQty(r3(f.granel), f.mat.unidad)}</td>
                    <td className="px-4 py-1.5 text-right tnum">{enTn(f.granel, f.tn, f.mat.unidad) ?? "—"}</td>
                    <td className="px-4 py-1.5 text-right tnum">{formatQty(r3(f.vendidoGranel), f.mat.unidad)}</td>
                  </tr>
                  {f.pres.map((x) => (
                    <tr key={x.pr.id} className="border-t border-border">
                      <td className="px-4 py-1.5">
                        <Link href={`/productos?id=${x.pr.id}`} className="hover:underline">{x.pr.nombre}</Link>
                        <span className="block text-[11px] text-muted">{formatQty(r3(x.c), f.mat.unidad)} c/u</span>
                      </td>
                      <td className="px-4 py-1.5 text-right tnum">{formatNumber(x.stock, 0)}</td>
                      <td className="px-4 py-1.5 text-right tnum">{formatQty(r3(x.stock * x.c), f.mat.unidad)}</td>
                      <td className="px-4 py-1.5 text-right tnum">
                        {formatNumber(x.vendido, 0)}
                        <span className="block text-[11px] text-muted">{formatQty(r3(x.vendido * x.c), f.mat.unidad)}</span>
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t border-border bg-subtle font-medium">
                    <td className="px-4 py-1.5">Total</td>
                    <td className="px-4 py-1.5" />
                    <td className="px-4 py-1.5 text-right tnum">
                      {formatQty(r3(f.total), f.mat.unidad)}
                      {enTn(f.total, f.tn, f.mat.unidad)}
                    </td>
                    <td className="px-4 py-1.5 text-right tnum">
                      {formatQty(r3(f.salida), f.mat.unidad)}
                      <span className={cn("block text-[11px] font-normal", f.alcanza !== null && f.alcanza < 7 ? "text-danger" : "text-muted")}>
                        {f.porDia > 0 ? `${formatQty(r3(f.porDia), f.mat.unidad)} por día · alcanza ${formatNumber(Math.floor(f.alcanza ?? 0), 0)} días` : "sin ventas en el período"}
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}

      <CalculadoraUnidades open={armar !== null} onClose={() => setArmar(null)} productoId={armar || undefined} armar />
      <CalculadoraUnidades open={calc !== null} onClose={() => setCalc(null)} productoId={calc || undefined} />
    </>
  );
}
