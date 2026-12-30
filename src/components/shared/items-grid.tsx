"use client";

import { Badge } from "@/components/ui/badge";
import { depositoSalida, nombreSalida } from "@/domain/stock";
import * as React from "react";
import { Lock, PackageOpen, Trash2 } from "lucide-react";
import { NumberInput } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useDb, usePosiciones, posicionEn } from "@/store/selectors";
import { calcularTotales } from "@/domain/ventas";
import { formatMoney, formatNumber, formatQty, unidadCorta } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Producto, Unidad } from "@/domain/types";
import { round3 } from "@/lib/redondeo";
import { importeExacto, barrasDeHierroEnTN, cantidadEnVenta, cantidadExacta, equivalenteAlternativa, lineaDesdeVenta, esAlternativa, pareceBarrasEnTN, precioABase, precioEn, tieneAlternativa, unidadEquivalente, unidadesDe } from "@/domain/unidades";
import { opcionesCalculadora } from "@/domain/sueltos";
import { ProductoPicker } from "./producto-picker";
import { BotonCalculadora, CalculadoraUnidades, materialDe } from "./calculadora-unidades";

export interface LineaBase {
  id: string;
  productoId: string;
  cantidad: number;
  precio?: number;
  descuentoPct?: number;
  /** Unidad en que se carga la línea (la alternativa del artículo, ej. TN). Cantidad y precio quedan en la base. */
  unidadVenta?: Unidad;
  /** Lo cargado en `unidadVenta` (ej. 50 barras): el importe sale de acá y no de la base redondeada. */
  cantidadVenta?: number;
  /** Observación de la línea (cotizaciones: la ve el cliente). */
  observacion?: string;
}

export interface ColumnaExtra<T> {
  header: string;
  width?: number;
  align?: "left" | "right";
  cell: (item: T, update: (patch: Partial<T>) => void) => React.ReactNode;
}

/**
 * Grilla editable de líneas reutilizable en OC, presupuestos, pedidos, acopios,
 * transferencias y ajustes. Calcula subtotales y totales con `calcularTotales`.
 */
export function ItemsGrid<T extends LineaBase>({
  items,
  onChange,
  crearItem,
  depositoId,
  listaId,
  proveedorId,
  mostrarCosto,
  precioLabel = "Precio unit.",
  conPrecio = true,
  conDescuento = true,
  extras = [],
  avisoLinea,
  totales,
  readOnly,
  vacio = "Agregá productos con el buscador.",
  precioFijo,
  filtroProductos,
  precioDe,
  ocultarTotales,
  fijo,
  observacionLinea,
  venta,
}: {
  items: T[];
  onChange: (items: T[]) => void;
  crearItem: (p: Producto) => T;
  depositoId?: string | null;
  /** Venta: los artículos que salen siempre de otro depósito (ej. arena → CD) muestran el disponible de ese depósito. */
  venta?: boolean;
  listaId?: string;
  proveedorId?: string;
  mostrarCosto?: boolean;
  precioLabel?: string;
  conPrecio?: boolean;
  conDescuento?: boolean;
  extras?: ColumnaExtra<T>[];
  /** Mensaje bajo la línea (p. ej. "Supera el disponible"), con tono. */
  avisoLinea?: (item: T, p: Producto) => { texto: string; tono: "danger" | "warning" | "muted" } | undefined;
  totales?: { descuentoPct: number; ivaPct: number; onDescuentoChange?: (v: number) => void; extra?: React.ReactNode };
  readOnly?: boolean;
  vacio?: string;
  /** Si devuelve texto, el precio no es editable (y se muestra ese tooltip). */
  precioFijo?: (item: T) => string | undefined;
  filtroProductos?: (p: Producto) => boolean;
  precioDe?: (p: Producto) => number | undefined;
  ocultarTotales?: boolean;
  /** Si devuelve texto, la línea no se puede quitar (el texto explica por qué). */
  fijo?: (item: T) => string | undefined;
  /** Campo opcional de observación debajo de cada artículo (con su largo máximo). Plegable: se abre con "+ Comentario". */
  observacionLinea?: { max: number; placeholder?: string; plegable?: boolean; etiqueta?: string };
}) {
  const db = useDb();
  const posiciones = usePosiciones();
  const productos = React.useMemo(() => new Map(db.productos.map((p) => [p.id, p])), [db.productos]);
  const update = (id: string, patch: Partial<T>) => onChange(items.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  const remove = (id: string) => onChange(items.filter((i) => i.id !== id));
  const usados = React.useMemo(() => new Set(items.map((i) => i.productoId)), [items]);
  // Hierro en toneladas: la cantidad también se puede cargar en barras (se guarda en TN).
  // Se carga en barras cuando la línea tiene unidadVenta UN (el precio pasa a ser por barra).
  const enBarras = { has: (id: string) => items.find((x) => x.id === id)?.unidadVenta === "UN" };
  const r3 = round3;
  // Barras de la línea: las tipeadas (guardadas en cantidadVenta) o, si no, las que dan las toneladas.
  const barrasDe = (i: T, p: Producto, bpt: number) => (i.unidadVenta === "UN" ? cantidadEnVenta(i, p) : Math.round(i.cantidad * bpt));

  // Líneas con el comentario abierto (cuando el campo es plegable y todavía está vacío).
  const [conComentario, setConComentario] = React.useState<Set<string>>(new Set());
  // Calculadora de unidades abierta para una línea.
  const [calcDe, setCalcDe] = React.useState<string | null>(null);
  const lineaCalc = calcDe ? items.find((i) => i.id === calcDe) : undefined;
  const conCalculadora = (p: Producto) => {
    const mat = materialDe(p, db.productos);
    return !!mat && opcionesCalculadora(mat, db.productos).length > 1;
  };

  // Importe con la cantidad exacta (50 barras × precio por barra, no 0,370 tn × precio por tn).
  const subtotalLinea = (i: T) => importeExacto(i, productos.get(i.productoId));
  const t = totales
    ? calcularTotales(items.map((i) => ({ cantidad: cantidadExacta(i, productos.get(i.productoId)), precioUnitario: i.precio ?? 0, descuentoPct: i.descuentoPct ?? 0 })), totales.descuentoPct, totales.ivaPct)
    : null;

  return (
    <div className="min-w-0">
      <div className="overflow-x-auto rounded-card border border-border">
        <table className="w-full min-w-[720px] border-collapse text-table">
          <thead className="bg-[#FAFAF8]">
            <tr className="text-[12px] text-muted">
              <th className="h-9 px-3 text-left font-medium">Producto</th>
              <th className="h-9 w-[170px] px-3 text-right font-medium">Cantidad</th>
              {extras.map((e) => (
                <th key={e.header} style={{ width: e.width }} className={cn("h-9 px-3 font-medium", e.align === "right" ? "text-right" : "text-left")}>
                  {e.header}
                </th>
              ))}
              {conPrecio && <th className="h-9 w-[140px] px-3 text-right font-medium">{precioLabel}</th>}
              {conPrecio && conDescuento && <th className="h-9 w-[90px] px-3 text-right font-medium">Desc. %</th>}
              {conPrecio && <th className="h-9 w-[130px] px-3 text-right font-medium">Subtotal</th>}
              {!readOnly && <th className="h-9 w-10" />}
            </tr>
          </thead>
          <tbody>
            {items.map((i) => {
              const p = productos.get(i.productoId);
              if (!p) return null;
              const pos = posicionEn(posiciones.get(p.id), venta && depositoId ? depositoSalida(p, depositoId) : (depositoId ?? null));
              const saleDe = venta && depositoId && depositoSalida(p, depositoId) !== depositoId ? nombreSalida(p.depositoSalidaId!, db) : undefined;
              const aviso = avisoLinea?.(i, p);
              const bpt = barrasDeHierroEnTN(p);
              return (
                <tr key={i.id} className="border-t border-border align-top">
                  <td className="px-3 py-2">
                    <div className="flex items-baseline gap-2">
                      <span className="whitespace-nowrap font-mono text-[11px] text-muted">{p.codigo}</span>
                      <span className="text-ink">{p.nombre}</span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-x-3 text-[11px] text-muted">
                      {p.marca && <span>{p.marca}</span>}
                      {depositoId !== undefined && (
                        <span className={cn("tnum", pos.disponible < i.cantidad && "text-danger")}>Disponible {formatQty(pos.disponible, p.unidad)}{saleDe ? ` en ${saleDe}` : ""}</span>
                      )}
                      {saleDe && <Badge>Sale de {saleDe}</Badge>}
                      {p.unidadesPorPallet && <span>{p.unidadesPorPallet} por pallet</span>}
                    </div>
                    {observacionLinea &&
                      (readOnly ? (
                        i.observacion && <div className="mt-0.5 text-[12px] italic text-muted">{i.observacion}</div>
                      ) : observacionLinea.plegable && !i.observacion && !conComentario.has(i.id) ? (
                        <button type="button" onClick={() => setConComentario((x) => new Set(x).add(i.id))} className="mt-1 text-[11.5px] text-muted underline-offset-2 hover:text-ink hover:underline">
                          + {observacionLinea.etiqueta ?? "Comentario"}
                        </button>
                      ) : (
                        <input
                          aria-label={`${observacionLinea.etiqueta ?? "Observación"} de ${p.nombre}`}
                          value={i.observacion ?? ""}
                          maxLength={observacionLinea.max}
                          autoFocus={observacionLinea.plegable && !i.observacion}
                          placeholder={observacionLinea.placeholder ?? "Observación (opcional)"}
                          onChange={(e) => update(i.id, { observacion: e.target.value } as Partial<T>)}
                          className="mt-1 h-7 w-full rounded-control border border-border bg-surface px-2 text-[12px] placeholder:text-disabled focus:border-ink focus:outline-none"
                        />
                      ))}
                    {aviso && <div className={cn("mt-0.5 text-[11px]", aviso.tono === "danger" ? "text-danger" : aviso.tono === "warning" ? "text-warning" : "text-muted")}>{aviso.texto}</div>}
                  </td>
                  <td className="px-3 py-2">
                    {readOnly ? (
                      <div className="text-right tnum">{bpt && i.unidadVenta === "UN" ? `${formatNumber(cantidadEnVenta(i, p), 0)} barras` : esAlternativa(p, i.unidadVenta) ? formatQty(cantidadEnVenta(i, p), i.unidadVenta!) : formatQty(i.cantidad, p.unidad)}</div>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        {bpt && enBarras.has(i.id) ? (
                          <NumberInput
                            aria-label={`Barras de ${p.nombre}`}
                            value={barrasDe(i, p, bpt)}
                            min={0}
                            onValueChange={(v) => update(i.id, { cantidad: r3(v / bpt), cantidadVenta: v } as Partial<T>)}
                            className="h-8 min-w-[64px]"
                          />
                        ) : (
                          <NumberInput
                            aria-label={`Cantidad de ${p.nombre}`}
                            value={cantidadEnVenta(i, p)}
                            min={0}
                            onValueChange={(v) => update(i.id, { cantidadVenta: undefined, ...lineaDesdeVenta(v, p, i.unidadVenta) } as Partial<T>)}
                            className="h-8 min-w-[64px]"
                          />
                        )}
                        {bpt ? (
                          <select
                            aria-label={`Cargar ${p.nombre} en`}
                            value={enBarras.has(i.id) ? "BARRAS" : "TN"}
                            onChange={(e) => {
                              // A barras: se redondea a barras enteras (y quedan guardadas tal cual); a tn, manda la tonelada.
                              const barras = Math.round(i.cantidad * bpt);
                              update(i.id, (e.target.value === "BARRAS" ? { unidadVenta: "UN", cantidad: r3(barras / bpt), cantidadVenta: barras } : { unidadVenta: undefined, cantidadVenta: undefined }) as Partial<T>);
                            }}
                            className="h-8 w-16 shrink-0 rounded-control border border-border-strong bg-surface px-1 text-[11px]"
                          >
                            <option value="TN">tn</option>
                            <option value="BARRAS">barras</option>
                          </select>
                        ) : tieneAlternativa(p) ? (
                          <select
                            aria-label={`Unidad de ${p.nombre}`}
                            value={esAlternativa(p, i.unidadVenta) ? i.unidadVenta : p.unidad}
                            onChange={(e) => {
                              // Lo que se ve en la unidad nueva queda guardado tal cual: cantidad × precio = subtotal.
                              const u = e.target.value === p.unidad ? undefined : (e.target.value as Unidad);
                              update(i.id, { unidadVenta: u, cantidadVenta: undefined, ...(u ? lineaDesdeVenta(cantidadEnVenta({ cantidad: i.cantidad, unidadVenta: u }, p), p, u) : {}) } as Partial<T>);
                            }}
                            className="h-8 w-14 shrink-0 rounded-control border border-border-strong bg-surface px-1 text-[11px]"
                          >
                            {unidadesDe(p).map((u) => (
                              <option key={u} value={u}>{unidadCorta(u)}</option>
                            ))}
                          </select>
                        ) : (
                          <span className="w-9 shrink-0 text-[11px] text-muted">{unidadCorta(p.unidad)}</span>
                        )}
                        {conCalculadora(p) && <BotonCalculadora className="shrink-0" label={`Calculadora de unidades para ${p.nombre}`} onClick={() => setCalcDe(i.id)} />}
                      </div>
                    )}
                    {bpt && i.cantidad > 0 && (
                      <div className="mt-0.5 text-right text-[11px] text-muted tnum">
                        = {enBarras.has(i.id) ? formatQty(i.cantidad, "TN") : `${formatNumber(barrasDe(i, p, bpt), 0)} barras`}
                      </div>
                    )}
                    {bpt && !readOnly && !enBarras.has(i.id) && pareceBarrasEnTN(i.cantidad, depositoId !== undefined ? pos.disponible : undefined) && (
                      <div className="mt-0.5 text-right text-[11px] text-warning">
                        ¿Son {formatNumber(i.cantidad, 0)} barras?{" "}
                        <button
                          type="button"
                          className="font-medium underline underline-offset-2"
                          onClick={() => {
                            update(i.id, { cantidad: r3(i.cantidad / bpt), unidadVenta: "UN", cantidadVenta: i.cantidad } as Partial<T>);
                          }}
                        >
                          Pasar a {formatQty(r3(i.cantidad / bpt), "TN")}
                        </button>
                      </div>
                    )}
                    {!bpt && tieneAlternativa(p) && i.cantidad > 0 && (
                      <div className="mt-0.5 text-right text-[11px] text-muted tnum">
                        = {esAlternativa(p, i.unidadVenta) ? formatQty(i.cantidad, p.unidad) : formatQty(Math.round(equivalenteAlternativa(i.cantidad, p)! * 1000) / 1000, unidadEquivalente(p)!)}
                      </div>
                    )}
                  </td>
                  {extras.map((e) => (
                    <td key={e.header} className={cn("px-3 py-2", e.align === "right" && "text-right")}>
                      {e.cell(i, (patch) => update(i.id, patch))}
                    </td>
                  ))}
                  {conPrecio && (
                    <td className="px-3 py-2">
                      {readOnly || precioFijo?.(i) ? (
                        <div className="pt-1.5 text-right tnum" title={precioFijo?.(i)}>
                          {formatMoney(precioEn(i.precio ?? 0, p, i.unidadVenta))}
                          {precioFijo?.(i) && <span className="block text-[10px] text-muted">congelado</span>}
                        </div>
                      ) : (
                        <NumberInput aria-label={`${precioLabel} de ${p.nombre}`} value={precioEn(i.precio ?? 0, p, i.unidadVenta)} min={0} onValueChange={(v) => update(i.id, { precio: precioABase(v, p, i.unidadVenta) } as Partial<T>)} className="h-8 min-w-[96px]" />
                      )}
                    </td>
                  )}
                  {conPrecio && conDescuento && (
                    <td className="px-3 py-2">
                      {readOnly ? (
                        <div className="text-right tnum">{i.descuentoPct ?? 0} %</div>
                      ) : (
                        <NumberInput aria-label={`Descuento de ${p.nombre}`} value={i.descuentoPct ?? 0} min={0} onValueChange={(v) => update(i.id, { descuentoPct: Math.min(100, v) } as Partial<T>)} className="h-8" />
                      )}
                    </td>
                  )}
                  {conPrecio && <td className="px-3 py-2 pt-3.5 text-right font-medium tnum">{formatMoney(subtotalLinea(i))}</td>}
                  {!readOnly && (
                    <td className="px-1 py-2">
                      {fijo?.(i) ? (
                        <span className="flex size-7 items-center justify-center" title={fijo(i)}>
                          <Lock className="size-3.5 text-disabled" />
                        </span>
                      ) : (
                        <Button variant="ghost" size="icon-sm" aria-label={`Quitar ${p.nombre}`} onClick={() => remove(i.id)}>
                          <Trash2 className="text-muted" />
                        </Button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
            {!items.length && (
              <tr>
                <td colSpan={10} className="px-3 py-10 text-center text-[13px] text-muted">
                  <PackageOpen className="mx-auto mb-2 size-5 text-disabled" />
                  {vacio}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          {!readOnly && (
            <ProductoPicker
              onSelect={(p) => onChange([...items, crearItem(p)])}
              depositoId={depositoId}
              venta={venta}
              listaId={listaId}
              proveedorId={proveedorId}
              mostrarCosto={mostrarCosto}
              excluir={usados}
              filtro={filtroProductos}
              precioDe={precioDe}
            />
          )}
        </div>
        {t && totales && !ocultarTotales && (
          <dl className="grid w-full max-w-[320px] grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-[13px] sm:ml-auto">
            <dt className="text-muted">Subtotal</dt>
            <dd className="text-right tnum">{formatMoney(t.subtotal)}</dd>
            <dt className="flex items-center gap-2 text-muted">
              Descuento
              {totales.onDescuentoChange && !readOnly ? (
                <NumberInput aria-label="Descuento general" value={totales.descuentoPct} min={0} onValueChange={(v) => totales.onDescuentoChange?.(Math.min(100, v))} className="h-7 w-16" />
              ) : (
                <span>{totales.descuentoPct} %</span>
              )}
            </dt>
            <dd className="text-right tnum">− {formatMoney(t.descuento)}</dd>
            <dt className="text-muted">IVA {totales.ivaPct} %</dt>
            <dd className="text-right tnum">{formatMoney(t.iva)}</dd>
            <dt className="border-t border-border pt-1.5 font-semibold">Total</dt>
            <dd className="border-t border-border pt-1.5 text-right font-semibold tnum">{formatMoney(t.total)}</dd>
            {totales.extra}
          </dl>
        )}
      </div>
      <CalculadoraUnidades
        open={!!lineaCalc}
        onClose={() => setCalcDe(null)}
        productoId={lineaCalc?.productoId}
        cantidadInicial={lineaCalc?.cantidad}
        unidadInicial={lineaCalc?.unidadVenta}
        onUsar={readOnly || !lineaCalc ? undefined : (u) => {
          const p = productos.get(lineaCalc.productoId);
          update(lineaCalc.id, { cantidad: u.cantidad, unidadVenta: u.unidadVenta, cantidadVenta: undefined, ...(u.unidadVenta ? lineaDesdeVenta(cantidadEnVenta({ cantidad: u.cantidad, unidadVenta: u.unidadVenta }, p), p, u.unidadVenta) : {}) } as Partial<T>);
        }}
      />
    </div>
  );
}
