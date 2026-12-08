"use client";

import * as React from "react";
import { toast } from "sonner";
import { Calculator, Plus, Trash2 } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input, NumberInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useStore } from "@/store";
import { useDb, useDepositoActivo, usePosiciones, usePuede, posicionEn } from "@/store/selectors";
import type { Producto, Unidad } from "@/domain/types";
import { alcanzaPara, aUnidadBase, contenidoEnBase, convertir, nombreUnidad, opcionesCalculadora, repartir, UNIDADES_CONTENIDO, type OpcionUnidadCalc } from "@/domain/sueltos";
import { formatNumber, formatQty } from "@/lib/format";
import { cn, newId } from "@/lib/utils";
import { medir } from "@/capacitacion";
import { ProductoPicker } from "./producto-picker";

const r3 = (n: number) => Math.round(n * 1000) / 1000;

interface Salida {
  id: string;
  clave: string;
  /** null = "lo máximo que alcance". */
  cantidad: number | null;
}

interface Medida {
  id: string;
  nombre: string;
  cantidad: number;
  unidad: Unidad;
}

export interface UsoCalculadora {
  /** Artículo de la línea (el material o una de sus presentaciones). */
  productoId: string;
  /** Cantidad en la unidad base de ese artículo. */
  cantidad: number;
  /** Unidad en que conviene mostrar la línea (si es una unidad del artículo). */
  unidadVenta?: Unidad;
}

/** El material a granel de un artículo: el propio, o del que se arma si es un bolsón / bolsita. */
export function materialDe(p: Producto | undefined, productos: Producto[]): Producto | undefined {
  if (!p) return undefined;
  return p.presentacionDeId ? (productos.find((x) => x.id === p.presentacionDeId) ?? p) : p;
}

/**
 * Calculadora de unidades: un material (arena, piedra, hierro, cemento…), lo que entra en una
 * unidad (49,64 toneladas) y en qué sale (m³, bolsones, bolsitas, granel). Muestra la cantidad
 * en todas las unidades, reparte en varias salidas a la vez ("30 bolsones, 100 bolsitas y el resto
 * a granel" o "solo bolsones = 55") y, según desde dónde se abra, usa el resultado en la línea
 * o registra el armado de bolsones / bolsitas en un depósito.
 */
export function CalculadoraUnidades({
  open,
  onClose,
  productoId,
  cantidadInicial,
  unidadInicial,
  onUsar,
  armar,
}: {
  open: boolean;
  onClose: () => void;
  /** Artículo con el que se abre (si es una presentación, se usa su material). */
  productoId?: string | null;
  /** Cantidad base del artículo con la que se abre (la de la línea). */
  cantidadInicial?: number;
  unidadInicial?: Unidad;
  /** Desde una línea: devuelve la cantidad calculada para ese artículo. */
  onUsar?: (uso: UsoCalculadora) => void;
  /** Abre en modo "armar bolsones / bolsitas" (Stock). */
  armar?: boolean;
}) {
  const db = useDb();
  const posiciones = usePosiciones();
  const depositoActivo = useDepositoActivo();
  const puedeArmar = usePuede("stock.ajustar");
  const armarPresentaciones = useStore((s) => s.armarPresentaciones);

  const lineaProducto = productoId ? db.productos.find((p) => p.id === productoId) : undefined;
  const [materialId, setMaterialId] = React.useState<string | undefined>(() => materialDe(lineaProducto, db.productos)?.id);
  const base = db.productos.find((p) => p.id === materialId);
  // Peso de 1 m³ editable para la cuenta (sin tocar el artículo): para materiales sin peso cargado.
  const [kgM3, setKgM3] = React.useState<number>(0);
  const [medidas, setMedidas] = React.useState<Medida[]>([]);
  const [cantidad, setCantidad] = React.useState<number>(0);
  const [entrada, setEntrada] = React.useState<string>("");
  const [destino, setDestino] = React.useState<string>("");
  const [salidas, setSalidas] = React.useState<Salida[]>([]);
  const [depositoId, setDepositoId] = React.useState<string>(depositoActivo ?? db.depositos[0]?.id ?? "");
  const [armando, setArmando] = React.useState(false);

  // Material con el peso por m³ de la cuenta aplicado.
  const material = React.useMemo<Producto | undefined>(() => {
    if (!base) return undefined;
    if (!(kgM3 > 0)) return base;
    if (base.unidad === "M3") return { ...base, pesoKg: kgM3 };
    const otras = (base.conversiones ?? []).filter((c) => c.unidad !== "M3");
    if (base.unidad === "TN") return { ...base, conversiones: [...otras, { unidad: "M3", equivale: kgM3 / 1000 }] };
    if (base.unidad === "KG") return { ...base, conversiones: [...otras, { unidad: "M3", equivale: kgM3 }] };
    return base;
  }, [base, kgM3]);

  const opciones = React.useMemo<OpcionUnidadCalc[]>(() => {
    if (!material) return [];
    const out = opcionesCalculadora(material, db.productos);
    for (const m of medidas) {
      const f = aUnidadBase(material, m.cantidad, m.unidad);
      if (f && f > 0) out.push({ clave: `c:${m.id}`, nombre: m.nombre || `${formatNumber(m.cantidad)} ${nombreUnidad(m.unidad)}`, factor: f, esPresentacion: true });
    }
    return out;
  }, [material, db.productos, medidas]);
  const op = (clave: string) => opciones.find((o) => o.clave === clave);

  // Al abrir: material, unidad y destino según desde dónde se abrió.
  React.useEffect(() => {
    if (!open) return;
    const mat = materialDe(lineaProducto, db.productos);
    setMaterialId(mat?.id);
    setKgM3(0);
    setMedidas([]);
    setSalidas([]);
    setArmando(false);
    setDepositoId(depositoActivo ?? db.depositos[0]?.id ?? "");
    if (!mat) return;
    const ops = opcionesCalculadora(mat, db.productos);
    const claveLinea = lineaProducto && lineaProducto.id !== mat.id ? `p:${lineaProducto.id}` : (unidadInicial ?? mat.unidad);
    const desdeLinea = ops.find((o) => o.clave === claveLinea);
    if (armar) {
      // Armar: entra lo que hay a granel en el depósito; sale en sus presentaciones.
      const granel = Math.max(0, posicionEn(posiciones.get(mat.id), depositoActivo ?? db.depositos[0]?.id ?? null).fisico);
      setEntrada(mat.unidad);
      setCantidad(r3(granel));
      const pres = ops.filter((o) => o.esPresentacion);
      setDestino(pres[0]?.clave ?? mat.unidad);
      setSalidas(pres.slice(0, 2).map((o, i) => ({ id: newId("s"), clave: o.clave, cantidad: i === pres.length - 1 || i === 1 ? null : 0 })));
      return;
    }
    // Desde una línea: la cantidad de la línea en su unidad; se pide la "TN" (lo que llega) por defecto.
    const ent = ops.find((o) => o.clave === "TN" && o.clave !== claveLinea) ?? ops[0];
    setEntrada(ent?.clave ?? mat.unidad);
    setDestino(desdeLinea?.clave ?? mat.unidad);
    if (cantidadInicial && desdeLinea && ent) {
      const f = lineaProducto && lineaProducto.id !== mat.id ? desdeLinea.factor : 1;
      setCantidad(r3((cantidadInicial * f) / ent.factor));
    } else setCantidad(0);
    // Solo al abrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const elegirMaterial = (p: Producto) => {
    const mat = materialDe(p, db.productos)!;
    setMaterialId(mat.id);
    setKgM3(0);
    setMedidas([]);
    setSalidas([]);
    const ops = opcionesCalculadora(mat, db.productos);
    setEntrada(ops.find((o) => o.clave === "TN")?.clave ?? mat.unidad);
    setDestino(ops.find((o) => o.esPresentacion)?.clave ?? mat.unidad);
  };

  const opEntrada = op(entrada);
  const opDestino = op(destino);
  const totalBase = opEntrada ? cantidad * opEntrada.factor : 0;
  const resultado = opEntrada && opDestino ? convertir(cantidad, opEntrada, opDestino) : 0;
  const reparto = repartir(
    totalBase,
    salidas.map((s) => ({ clave: s.clave, factor: op(s.clave)?.factor ?? 0, cantidad: s.cantidad })),
  );
  const presentaciones = opciones.filter((o) => o.esPresentacion);
  const unidadesMaterial = opciones.filter((o) => !o.esPresentacion);
  const sinPeso = !!base && ["M3", "TN", "KG"].includes(base.unidad) && !unidadesMaterial.some((o) => (base.unidad === "M3" ? o.clave === "TN" : o.clave === "M3"));
  const granelDep = base ? Math.max(0, posicionEn(posiciones.get(base.id), depositoId || null).fisico) : 0;

  // "Usar en la línea": la cantidad calculada, expresada en el artículo de la línea.
  const usar = () => {
    if (!onUsar || !lineaProducto || !material || !opDestino) return;
    const enMaterialBase = resultado * opDestino.factor;
    if (lineaProducto.id !== material.id) {
      const f = contenidoEnBase(lineaProducto, material);
      if (!f) return;
      // Presentaciones enteras: se redondea hacia arriba para cubrir lo pedido.
      const n = enMaterialBase / f;
      onUsar({ productoId: lineaProducto.id, cantidad: Math.ceil(r3(n)) });
    } else {
      const esUnidadDelArticulo = !opDestino.esPresentacion && opDestino.clave !== material.unidad && (["TN", "KG", "M3", "LT", "UN", "BOLSA"] as string[]).includes(opDestino.clave);
      onUsar({ productoId: material.id, cantidad: r3(enMaterialBase), unidadVenta: esUnidadDelArticulo ? (opDestino.clave as Unidad) : undefined });
    }
    onClose();
  };
  const textoUsar = (() => {
    if (!onUsar || !lineaProducto || !material || !opDestino) return null;
    const enMaterialBase = resultado * opDestino.factor;
    if (lineaProducto.id !== material.id) {
      const f = contenidoEnBase(lineaProducto, material);
      return f ? `Usar ${formatNumber(Math.ceil(r3(enMaterialBase / f)), 0)} ${lineaProducto.nombre}` : null;
    }
    return `Usar ${formatQty(r3(enMaterialBase), material.unidad)}`;
  })();

  // Armado: las salidas que son presentaciones reales (artículos) con cantidad.
  const aArmar = reparto.lineas
    .map((l) => ({ ...l, opcion: op(l.clave) }))
    .filter((l) => l.opcion?.productoId && l.cantidad > 0);
  const registrarArmado = async () => {
    if (!base || !aArmar.length) return;
    setArmando(true);
    const r = await medir("armarPresentaciones", { productoIds: [base.id, ...aArmar.map((l) => l.opcion!.productoId!)] }, () =>
      armarPresentaciones({ depositoId, materialId: base.id, items: aArmar.map((l) => ({ productoId: l.opcion!.productoId!, cantidad: l.cantidad })) }),
    );
    setArmando(false);
    if (r.ok) {
      toast.success(`Armado registrado (${r.data.numero}): ${aArmar.map((l) => `${formatNumber(l.cantidad, 0)} ${l.opcion!.nombre}`).join(", ")}. Del granel salieron ${formatQty(r.data.consumo, base.unidad)}.`);
      onClose();
    } else toast.error(r.error);
  };

  const opcionesSelect = opciones.map((o) => ({ value: o.clave, label: o.nombre }));
  const enTodas = opEntrada && cantidad > 0 ? opciones.filter((o) => o.clave !== entrada) : [];

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        size="lg"
        title={armar ? "Armar bolsones y bolsitas" : "Calculadora de unidades"}
        description={armar ? "Lo que entra a granel y en qué presentaciones sale. Lo que no se arma queda a granel." : "Elegí el material, en qué unidad entra y en qué sale. Se puede repartir en varias salidas a la vez."}
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>Cerrar</Button>
            {onUsar && textoUsar && (
              <Button onClick={usar} disabled={!(resultado > 0)}>
                {textoUsar}
              </Button>
            )}
            {armar && puedeArmar && (
              <Button onClick={registrarArmado} disabled={armando || !aArmar.length || !reparto.alcanza || reparto.consumo > granelDep + 1e-6}>
                {armando ? "Registrando…" : `Registrar armado${aArmar.length ? ` (${aArmar.map((l) => formatNumber(l.cantidad, 0)).join(" + ")})` : ""}`}
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-4">
          {/* Material */}
          <div className="flex flex-wrap items-end gap-3">
            <FormField label="Material" className="min-w-[240px] flex-1">
              {lineaProducto && !armar ? (
                <div className="flex h-9 items-center rounded-control border border-border bg-subtle px-3 text-[13px]">{base?.nombre ?? lineaProducto.nombre}</div>
              ) : (
                <div className="flex items-center gap-2">
                  {base && <span className="truncate text-[13px] font-medium">{base.nombre}</span>}
                  <ProductoPicker label={base ? "Cambiar" : "Elegir material"} onSelect={elegirMaterial} filtro={(p) => !p.presentacionDeId && (armar ? db.productos.some((x) => x.presentacionDeId === p.id && x.activo) : true)} />
                </div>
              )}
            </FormField>
            {base && ["M3", "TN", "KG"].includes(base.unidad) && (
              <FormField label="1 m³ pesa (kg)" hint={sinPeso && !(kgM3 > 0) ? "Cargalo para pasar de toneladas a m³" : base.unidad === "M3" && base.pesoKg ? `Del artículo: ${formatNumber(base.pesoKg, 0)} kg` : "Solo para esta cuenta"}>
                <NumberInput aria-label="Kilos por metro cúbico" value={kgM3 || (base.unidad === "M3" ? (base.pesoKg ?? 0) : 0)} min={0} onValueChange={setKgM3} className="w-32" />
              </FormField>
            )}
          </div>

          {!base ? (
            <p className="rounded-control bg-subtle px-3 py-6 text-center text-[13px] text-muted">Elegí un material para empezar.</p>
          ) : (
            <>
              {/* Entrada → salida */}
              <div className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto_1fr]">
                <FormField label="Entra">
                  <NumberInput aria-label="Cantidad que entra" value={cantidad} min={0} onValueChange={setCantidad} />
                </FormField>
                <FormField label="Unidad de ingreso">
                  <Select aria-label="Unidad de ingreso" value={entrada} onValueChange={setEntrada} options={opcionesSelect} />
                </FormField>
                <span className="pb-2 text-center text-muted">→</span>
                <FormField label="Unidad de egreso">
                  <Select aria-label="Unidad de egreso" value={destino} onValueChange={setDestino} options={opcionesSelect} />
                </FormField>
              </div>
              <div className="rounded-card border border-border bg-subtle px-4 py-3">
                <div className="text-[12px] text-muted">Resultado</div>
                <div className="text-[22px] font-semibold tnum text-ink" data-testid="calc-resultado">
                  {formatNumber(r3(resultado), opDestino?.esPresentacion ? 2 : 3)} {opDestino?.nombre ?? ""}
                </div>
                {opDestino?.esPresentacion && resultado > 0 && (
                  <div className="text-[12px] text-muted">
                    Alcanza para {formatNumber(alcanzaPara(totalBase, opDestino.factor), 0)} completos · quedan {formatQty(r3(totalBase - alcanzaPara(totalBase, opDestino.factor) * opDestino.factor), base.unidad)} a granel
                  </div>
                )}
                {enTodas.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted tnum">
                    {enTodas.map((o) => (
                      <span key={o.clave}>
                        = {formatNumber(r3(convertir(cantidad, opEntrada!, o)), o.esPresentacion ? 2 : 3)} {o.nombre}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Reparto en varias salidas */}
              <div className="rounded-card border border-border p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[13px] font-medium">Repartir en varias salidas</div>
                    <div className="text-[12px] text-muted">Ej.: 30 bolsones, 100 bolsitas y el resto a granel. Dejá “lo máximo” para que calcule cuántos alcanzan.</div>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setSalidas((s) => [...s, { id: newId("s"), clave: (presentaciones[s.length] ?? presentaciones[0] ?? opciones[0]).clave, cantidad: null }])}
                  >
                    <Plus /> Salida
                  </Button>
                </div>
                {salidas.length > 0 && (
                  <table className="w-full text-[13px]">
                    <thead>
                      <tr className="text-[12px] text-muted">
                        <th className="pb-1 text-left font-medium">Sale en</th>
                        <th className="pb-1 text-left font-medium">Cantidad</th>
                        <th className="pb-1 text-right font-medium">Resultado</th>
                        <th className="pb-1 text-right font-medium">Usa</th>
                        <th className="w-8" />
                      </tr>
                    </thead>
                    <tbody>
                      {salidas.map((s, idx) => {
                        const l = reparto.lineas[idx];
                        return (
                          <tr key={s.id} className="border-t border-border">
                            <td className="py-1.5 pr-2">
                              <Select size="sm" aria-label="Sale en" value={s.clave} onValueChange={(v) => setSalidas((xs) => xs.map((x) => (x.id === s.id ? { ...x, clave: v } : x)))} options={opcionesSelect} />
                            </td>
                            <td className="py-1.5 pr-2">
                              <div className="flex items-center gap-2">
                                <select
                                  aria-label="Modo"
                                  value={s.cantidad === null ? "max" : "fija"}
                                  onChange={(e) => setSalidas((xs) => xs.map((x) => (x.id === s.id ? { ...x, cantidad: e.target.value === "max" ? null : (l?.cantidad ?? 0) } : x)))}
                                  className="h-8 rounded-control border border-border-strong bg-surface px-1 text-[12px]"
                                >
                                  <option value="fija">Cantidad</option>
                                  <option value="max">Lo máximo</option>
                                </select>
                                {s.cantidad !== null && (
                                  <NumberInput aria-label="Cantidad de la salida" value={s.cantidad} min={0} onValueChange={(v) => setSalidas((xs) => xs.map((x) => (x.id === s.id ? { ...x, cantidad: v } : x)))} className="h-8 w-24" />
                                )}
                              </div>
                            </td>
                            <td className="py-1.5 text-right font-medium tnum">
                              {formatNumber(l?.cantidad ?? 0, op(s.clave)?.esPresentacion ? 0 : 3)} {op(s.clave)?.nombre}
                            </td>
                            <td className="py-1.5 text-right text-muted tnum">{formatQty(l?.consumo ?? 0, base.unidad)}</td>
                            <td className="py-1.5 text-right">
                              <Button variant="ghost" size="icon-sm" aria-label="Quitar salida" onClick={() => setSalidas((xs) => xs.filter((x) => x.id !== s.id))}>
                                <Trash2 className="text-muted" />
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
                {salidas.length > 0 && (
                  <div className={cn("mt-2 rounded-control px-3 py-2 text-[13px]", reparto.alcanza ? "bg-subtle" : "bg-danger-soft text-danger")} data-testid="calc-granel">
                    {reparto.alcanza ? (
                      <>
                        Queda a granel: <strong className="tnum">{formatQty(reparto.sobrante, base.unidad)}</strong>
                        {unidadesMaterial
                          .filter((o) => o.clave !== base.unidad && (o.clave === "TN" || o.clave === "M3"))
                          .map((o) => (
                            <span key={o.clave} className="text-muted tnum"> = {formatNumber(r3(reparto.sobrante / o.factor), 3)} {o.nombre}</span>
                          ))}
                      </>
                    ) : (
                      <>No alcanza: faltan {formatQty(r3(-reparto.sobrante), base.unidad)} para armar todo eso.</>
                    )}
                  </div>
                )}
              </div>

              {/* Presentaciones a medida */}
              <details className="rounded-card border border-border px-3 py-2 text-[13px]">
                <summary className="cursor-pointer text-muted">Otra presentación para la cuenta (sin crear artículo)</summary>
                <div className="mt-2 space-y-2">
                  {medidas.map((m) => (
                    <div key={m.id} className="flex flex-wrap items-center gap-2">
                      <Input aria-label="Nombre de la presentación" value={m.nombre} placeholder="Ej. Bolsón de 1 m³" onChange={(e) => setMedidas((xs) => xs.map((x) => (x.id === m.id ? { ...x, nombre: e.target.value } : x)))} className="h-8 w-48" />
                      <span className="text-muted">de</span>
                      <NumberInput aria-label="Contenido" value={m.cantidad} min={0} onValueChange={(v) => setMedidas((xs) => xs.map((x) => (x.id === m.id ? { ...x, cantidad: v } : x)))} className="h-8 w-24" />
                      <select aria-label="Unidad del contenido" value={m.unidad} onChange={(e) => setMedidas((xs) => xs.map((x) => (x.id === m.id ? { ...x, unidad: e.target.value as Unidad } : x)))} className="h-8 rounded-control border border-border-strong bg-surface px-1 text-[12px]">
                        {UNIDADES_CONTENIDO.map((u) => <option key={u} value={u}>{nombreUnidad(u)}</option>)}
                      </select>
                      {!aUnidadBase(material!, 1, m.unidad) && <span className="text-[12px] text-warning">No se puede convertir a {nombreUnidad(base.unidad)}</span>}
                      <Button variant="ghost" size="icon-sm" aria-label="Quitar presentación" onClick={() => setMedidas((xs) => xs.filter((x) => x.id !== m.id))}><Trash2 className="text-muted" /></Button>
                    </div>
                  ))}
                  <Button size="sm" variant="ghost" onClick={() => setMedidas((xs) => [...xs, { id: newId("m"), nombre: "", cantidad: 900, unidad: "KG" }])}><Plus /> Agregar</Button>
                </div>
              </details>

              {armar && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField label="Depósito donde se arma">
                    <Select value={depositoId} onValueChange={setDepositoId} options={db.depositos.map((d) => ({ value: d.id, label: d.nombre }))} />
                  </FormField>
                  <div className="self-end pb-2 text-[13px] text-muted">
                    A granel en el depósito: <strong className="tnum text-ink">{formatQty(granelDep, base.unidad)}</strong>{" "}
                    <button type="button" className="underline underline-offset-2" onClick={() => { setEntrada(base.unidad); setCantidad(r3(granelDep)); }}>usar todo</button>
                    {reparto.consumo > granelDep + 1e-6 && <span className="block text-danger">Lo que se arma supera lo que hay a granel.</span>}
                    {!presentaciones.some((o) => o.productoId) && <span className="block text-warning">Este material no tiene bolsones ni bolsitas: crealos en Artículos como presentación de {base.nombre}.</span>}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Botón chico con el ícono de la calculadora (para líneas, fichas y encabezados). */
export function BotonCalculadora({ onClick, className, label = "Calculadora de unidades" }: { onClick: () => void; className?: string; label?: string }) {
  return (
    <Button type="button" variant="ghost" size="icon-sm" aria-label={label} title={label} onClick={onClick} className={className}>
      <Calculator className="text-muted" />
    </Button>
  );
}
