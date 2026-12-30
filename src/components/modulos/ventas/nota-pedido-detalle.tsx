"use client";
import { round2, sumar2 } from "@/lib/redondeo";
import * as React from "react";
import Link from "next/link";
import { VolverLink } from "@/components/shared/volver-link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Ban, CalendarDays, CalendarPlus, Copy, Download, Loader2, Pencil, Printer, Receipt, Truck, Undo2, Wallet } from "lucide-react";
import { CambiarFechaDialog } from "./ventas-listados";
import { useStore } from "@/store";
import { useDb, usePuede, useRentabilidadNP } from "@/store/selectors";
import type { NotaPedido } from "@/domain/types";
import { pendienteLinea, movimientosAcopio } from "@/domain/acopios";
import { FORMA_PAGO_LABEL, TIPO_COMPROBANTE_LABEL } from "@/domain/estados";
import { importeParte, lineasPorFacturar, porcentajeEntregado, ventaNeta } from "@/domain/ventas";
import { PageHeader } from "@/components/shared/page-header";
import { nombreRazonSocial } from "@/components/shared/multiempresa";
import { StatusBadge } from "@/components/shared/status-badge";
import { CircuitoBadge } from "@/components/shared/circuito-badge";
import { AdjuntosPanel, ClipContador, useAdjuntos } from "@/components/shared/adjuntos-panel";
import { HistorialEntidad } from "@/components/shared/historial-entidad";
import { ArticuloImpreso, PrintLayout, PrintPreview, PrintTable } from "@/components/shared/print-layout";
import { NumeroDescargable, useDescargaPdf } from "@/components/shared/descarga-pdf";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { medir } from "@/capacitacion";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Tooltip } from "@/components/ui/tooltip";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { NumberInput, Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { formatDate, formatMoney, formatPrecio, formatNumber, formatPercent, formatQty } from "@/lib/format";
import { cn } from "@/lib/utils";
import { aDolares, formatUSD, textoTipoCambioAplicado } from "@/lib/tipo-cambio";
import { CobranzaDialog } from "@/components/modulos/cuentas/cobranza-dialog";
import { ComprobanteDocumento } from "@/components/modulos/cuentas/documentos";
import { ProgramarEntregaDialog, useFilasPendientes } from "./pendientes-tabla";
import { lineasPendientes, depositoDeLinea, nombreSalida } from "@/domain/stock";
import { presentarLinea, textoParte } from "@/lib/lineas";
import { ModificarVentaDialog } from "./modificar-venta-dialog";
import { RehacerRemito } from "./rehacer-remito";
import { AvisoCompensacion } from "@/components/modulos/cuentas/compensacion-dialog";

/** Saldo del acopio antes y después de una NP (según el detalle corrido). */
export function saldosDeNP(np: NotaPedido, db: ReturnType<typeof useDb>) {
  if (!np.acopioId) return null;
  const a = db.acopios.find((x) => x.id === np.acopioId);
  if (!a) return null;
  const g = movimientosAcopio(a, db.notasPedido, db.devoluciones, db.ajustesAcopio, db).find((x) => x.id === np.id);
  if (!g) return null;
  const despues = g.lineas.at(-1)?.saldoDisponible ?? 0;
  return { acopio: a, antes: round2(despues + np.monto), despues };
}

export function NotaPedidoDetalle({ np }: { np: NotaPedido }) {
  const db = useDb();
  const router = useRouter();
  const rent = useRentabilidadNP().get(np.id);
  const verMargen = usePuede("margenes.ver");
  const puedeEditar = usePuede("ventas.editar");
  const puedeFacturar = usePuede("ventas.facturar");
  const puedeCobrarCC = usePuede("ctacte.cobrar");
  const puedePagarCC = usePuede("ctacte.pagar");
  const puedeCompensar = puedeCobrarCC && puedePagarCC;
  const puedeCobrar = usePuede("ctacte.cobrar");
  const puedeAnular = usePuede("ventas.anular");
  const puedeEditarAcopio = usePuede("acopios.editar");
  const [modificar, setModificar] = React.useState(false);
  const [cambiarFecha, setCambiarFecha] = React.useState(false);
  const [anular, setAnular] = React.useState(false);
  const [motivoAnulacion, setMotivoAnulacion] = React.useState("");
  const [imprimir, setImprimir] = React.useState(false);
  const [cobrar, setCobrar] = React.useState(false);
  const [devolver, setDevolver] = React.useState(false);
  const [verFactura, setVerFactura] = React.useState<string | null>(null);
  const descarga = useDescargaPdf();
  const [programar, setProgramar] = React.useState(false);
  const [tab, setTab] = React.useState("articulos");
  const cliente = db.clientes.find((c) => c.id === np.clienteId);
  const adjuntos = useAdjuntos("NOTA_PEDIDO", np.id);
  const facturas = db.comprobantes.filter((c) => np.comprobanteIds.includes(c.id) && c.tipo === "FACTURA" && c.estado !== "ANULADO");
  const factura = facturas[0];
  // Factura con saldo para el cobro (si la venta se modificó puede haber una complementaria).
  const facturaACobrar = facturas.find((f) => f.saldoPendiente > 0.009);
  const porFacturar = np.origen === "ACOPIO" ? [] : lineasPorFacturar(np, db.comprobantes);
  const remitos = db.remitos.filter((r) => np.remitoIds.includes(r.id) || r.notaPedidoId === np.id);
  /** "50 barras · 370 kg" / "1.332 kilos": en la unidad en que se vendió (si es una sola). */
  const cantidadRemito = (r: (typeof remitos)[number]) => {
    const unidades = new Set(r.items.map((i) => np.items.find((l) => l.id === i.itemNPId)?.unidadVenta ?? db.productos.find((p) => p.id === i.productoId)?.unidad ?? "UN"));
    const u = unidades.size === 1 ? [...unidades][0] : null;
    const cant = u ? formatQty(r.cantidadTotal, u) : `${formatNumber(r.cantidadTotal)} u.`;
    return u === "KG" || !r.pesoTotalKg ? cant : `${cant} · ${formatNumber(r.pesoTotalKg)} kg`;
  };
  const devoluciones = db.devoluciones.filter((d) => d.notaPedidoId === np.id);
  const saldos = saldosDeNP(np, db);
  const abierta = np.estado !== "ANULADA";
  // Lo que quedó vendido (sin lo devuelto): importes y totales.
  const neta = ventaNeta(np);
  const lineasPend = React.useMemo(() => lineasPendientes([np], db.remitos), [np, db.remitos]);
  const filasPend = useFilasPendientes(lineasPend);
  const hayPendienteSinRemito = lineasPend.length > 0;
  const prod = (id: string) => db.productos.find((p) => p.id === id);
  const ctx = { clienteId: np.clienteId, productoIds: np.items.map((i) => i.productoId), depositoIds: [...new Set(np.items.map((i) => depositoDeLinea(np, i)))], acopioId: np.acopioId, notaPedidoId: np.id };
  const puedeGenerarRemito = abierta && hayPendienteSinRemito && puedeEditar;
  const puedeFacturarNP = abierta && np.origen !== "ACOPIO" && porFacturar.length > 0 && puedeFacturar;
  const puedeModificar = abierta && (np.origen === "ACOPIO" ? puedeEditarAcopio : puedeEditar);

  const run = (r: { ok: true; data?: unknown } | { ok: false; error: string }, msg: string) => {
    if (!r.ok) {
      toast.error(r.error);
      return false;
    }
    toast.success(msg);
    return true;
  };

  const generarRemito = async () => {
    const directo = np.pendienteEntrega && np.modalidadEntrega === "RETIRA";
    const r = await medir("generarRemito", ctx, () => useStore.getState().generarRemito(np.id, { estado: directo ? "HECHO" : "PICKING" }));
    if (!r.ok) return toast.error(r.error);
    toast.success(`Remito ${r.data.numero} ${directo ? "hecho (cliente retira)" : "en picking"}`, { action: { label: "Ver remito", onClick: () => router.push(`/remitos/${r.data.id}`) } });
  };

  return (
    <div>
      <VolverLink href="/ventas/notas-pedido">Notas de pedido</VolverLink>
      <PageHeader
        titulo={
          <span className="flex flex-wrap items-center gap-2">
            Nota de pedido {np.numero}
            <StatusBadge tipo="NP" estado={np.estado} />
          </span>
        }
        descripcion={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link href={`/clientes/${np.clienteId}`} className="font-medium text-ink hover:underline">{cliente?.razonSocial}</Link>· {formatDate(np.fecha)} ·
            <CircuitoBadge circuito={np.circuito} />
            {np.origen === "ACOPIO" ? <Badge variant="accent">Retiro de acopio</Badge> : <Badge>Venta nueva</Badge>}
            <span>· {FORMA_PAGO_LABEL[np.formaPago]}</span>
            {np.razonSocialId && <span>· {nombreRazonSocial(db, np.razonSocialId)}</span>}
            {np.pendienteEntrega && <Badge variant="warning">Pendiente de entrega</Badge>}
            <ClipContador cantidad={adjuntos.length} onClick={() => setTab("adjuntos")} />
          </span>
        }
        acciones={
          abierta && (
            <>
              {hayPendienteSinRemito && puedeEditar && (
                <Button onClick={generarRemito}><Truck /> Generar remito</Button>
              )}
              {hayPendienteSinRemito && puedeEditar && (
                <Button variant="secondary" onClick={() => setProgramar(true)}><CalendarPlus /> Programar entrega</Button>
              )}
              {np.origen === "ACOPIO" ? (
                <Tooltip content="Los retiros de acopio no se facturan: el acopio ya se facturó">
                  <span><Button variant="secondary" disabled><Receipt /> Facturar</Button></span>
                </Tooltip>
              ) : (
                puedeFacturarNP && (
                  <Button variant="secondary" onClick={async () => { const r = await medir("facturarNotaPedido", ctx, () => useStore.getState().facturarNotaPedido(np.id)); if (r.ok) { toast.success(`Factura ${r.data.numero} emitida`); if (np.formaPago === "CONTADO") setCobrar(true); } else toast.error(r.error); }}>
                    <Receipt /> {factura ? "Facturar lo agregado" : `Facturar ${np.circuito === 1 ? "F1" : "F2"}`}
                  </Button>
                )
              )}
              {puedeModificar && (
                <Button variant="secondary" onClick={() => setModificar(true)}><Pencil /> Modificar</Button>
              )}
              <RehacerRemito np={np} />
              {facturaACobrar && puedeCobrar && (
                <Button variant="secondary" onClick={() => setCobrar(true)}><Wallet /> Registrar cobro</Button>
              )}
              {np.items.some((i) => i.cantidad - (i.devueltos ?? 0) > 0) && puedeEditar && (
                <Button variant="ghost" onClick={() => setDevolver(true)}><Undo2 /> Devolución</Button>
              )}
              {puedeEditar && np.estado !== "BORRADOR" && (
                <Button variant="ghost" onClick={() => setCambiarFecha(true)}><CalendarDays /> Cambiar fecha</Button>
              )}
              <Button variant="ghost" onClick={() => setImprimir(true)}><Printer /> Imprimir</Button>
              {(np.origen === "ACOPIO" ? puedeEditarAcopio : puedeEditar) ? (
                <Tooltip content="Nueva venta para el mismo cliente con los mismos artículos y cantidades, a precios de hoy">
                  <Button variant="ghost" onClick={() => router.push(`/ventas/notas-pedido/nueva?repetir=${np.id}`)}><Copy /> Repetir venta</Button>
                </Tooltip>
              ) : null}
              {puedeAnular && (
                <Button variant="ghost" onClick={() => setAnular(true)}>
                  <Ban /> Anular
                </Button>
              )}
            </>
          )
        }
      />
      {/* El cliente también es proveedor: se pueden cruzar las cuentas corrientes. */}
      {puedeCompensar && <AvisoCompensacion clienteId={np.clienteId} className="mb-4" />}
      {(puedeGenerarRemito || puedeFacturarNP) && (
        <div className="mb-4 space-y-2">
        </div>
      )}
      {np.estado === "ANULADA" && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-card border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger">
          <span>Venta anulada{np.anuladaEn ? ` el ${formatDate(np.anuladaEn)}` : ""}{np.motivoAnulacion ? ` · ${np.motivoAnulacion}` : ""}</span>
          {puedeEditar && np.origen !== "ACOPIO" && (
            <Button size="sm" variant="secondary" onClick={async () => { const r = await useStore.getState().recuperarVenta(np.id); if (!r.ok) toast.error(r.error); else router.push("/ventas/cotizaciones"); }}>Recuperar</Button>
          )}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <Tabs value={tab} onValueChange={setTab} className="min-w-0">
          <TabsList className="mb-3">
            <TabsTrigger value="articulos">Artículos</TabsTrigger>
            <TabsTrigger value="remitos">Remitos ({remitos.length})</TabsTrigger>
            <TabsTrigger value="comprobantes">Comprobantes</TabsTrigger>
            <TabsTrigger value="adjuntos">Adjuntos ({adjuntos.length})</TabsTrigger>
            <TabsTrigger value="historial">Historial</TabsTrigger>
          </TabsList>
          <TabsContent value="articulos">
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-table">
                  <thead className="bg-[#FAFAF8] text-[12px] text-muted">
                    <tr>
                      <th className="h-9 px-3 text-left font-medium">Artículo</th>
                      <th className="h-9 px-3 text-left font-medium">Obra</th>
                      <th className="h-9 px-3 text-right font-medium">Cantidad</th>
                      <th className="h-9 px-3 text-right font-medium">Entregados</th>
                      <th className="h-9 px-3 text-right font-medium">Devueltos</th>
                      <th className="h-9 px-3 text-right font-medium">Pendiente</th>
                      <th className="h-9 px-3 text-right font-medium">Precio</th>
                      <th className="h-9 px-3 text-right font-medium">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {np.items.map((i) => {
                      const p = prod(i.productoId);
                      const pend = np.estado === "ANULADA" ? 0 : pendienteLinea(i);
                      const queda = neta.items.find((x) => x.id === i.id);
                      return (
                        <tr key={i.id} className={cn("h-10 border-t border-border", !queda && "text-muted line-through")} title={queda ? undefined : "Quitado de la venta"}>
                          <td className="px-3 py-1.5"><span className="mr-1.5 font-mono text-[11px] text-muted">{p?.codigo}</span>{p?.nombre}{i.depositoId && i.depositoId !== np.depositoId && <Badge className="ml-1.5">Sale de {nombreSalida(i.depositoId, db)}</Badge>}{i.observacion && <span className="block text-[12px] text-muted">{i.observacion}</span>}</td>
                          <td className="px-3 text-[12px] text-muted">{db.obras.find((o) => o.id === i.obraId)?.nombre ?? "—"}</td>
                          <td className="px-3 text-right tnum">{presentarLinea(i, p).texto}</td>
                          <td className="px-3 text-right tnum">{textoParte(i.entregados, i, p)}</td>
                          <td className="px-3 text-right tnum text-muted">{textoParte(i.devueltos ?? 0, i, p)}</td>
                          <td className={cn("px-3 text-right font-medium tnum", pend > 0 && "text-warning")}>{textoParte(pend, i, p)}</td>
                          <td className="px-3 text-right tnum">{formatPrecio(presentarLinea(i, p).precio)}{i.descuentoPct ? <span className="block text-[11px] text-muted">−{i.descuentoPct} %</span> : null}</td>
                          <td className="px-3 text-right tnum">{formatMoney(queda?.subtotal ?? 0)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
            {filasPend.length > 0 && (
              <p className="mt-2 text-[12px] text-muted">
                {filasPend.some((f) => f.despacho) ? `Despacho asignado: ${[...new Set(filasPend.filter((f) => f.despacho).map((f) => f.despacho!.numero))].join(", ")}` : "Sin despacho programado"}
                {np.fechaEntregaProgramada && ` · programada para el ${formatDate(np.fechaEntregaProgramada)}`}
                {np.direccionEntrega && ` · ${np.direccionEntrega}`}
                {np.contactoEntrega && ` · Contacto: ${np.contactoEntrega}`}
              </p>
            )}
          </TabsContent>
          <TabsContent value="remitos">
            <Card>
              {remitos.length === 0 ? (
                <p className="py-8 text-center text-[13px] text-muted">Todavía no se generaron remitos.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {remitos.map((r) => (
                    <li key={r.id}>
                      <Link href={`/remitos/${r.id}`} className="flex items-center gap-3 px-4 py-2.5 text-[13px] hover:bg-subtle">
                        <span className="font-mono text-[12px]">{r.numero}</span>
                        <span className="flex-1 text-muted">{formatDate(r.fechaEntrega ?? r.fecha)} · {cantidadRemito(r)}</span>
                        <ClipContador cantidad={db.adjuntos.filter((a) => a.entidadId === r.id).length} firmado={!!r.firmadoAdjuntoId} />
                        <StatusBadge tipo="REMITO" estado={r.estado} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </TabsContent>
          <TabsContent value="comprobantes">
            <Card>
              <ul className="divide-y divide-border">
                {db.comprobantes.filter((c) => np.comprobanteIds.includes(c.id)).map((c) => (
                  <li key={c.id} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
                    <span className="font-medium">{TIPO_COMPROBANTE_LABEL[c.tipo]}{c.letra ? ` ${c.letra}` : ""}</span>
                    <NumeroDescargable numero={c.numero} nombre={`${TIPO_COMPROBANTE_LABEL[c.tipo]} ${c.numero}`} documento={() => <ComprobanteDocumento comprobante={c} />} descarga={descarga} />
                    <span className="flex-1 text-muted">{formatDate(c.fecha)} · saldo {formatMoney(c.saldoPendiente)}</span>
                    <span className="tnum">{formatMoney(c.total)}</span>
                    <StatusBadge tipo="COMPROBANTE" estado={c.estado} />
                  </li>
                ))}
                {devoluciones.map((d) => (
                  <li key={d.id} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
                    <span className="font-medium">Devolución</span>
                    <span className="font-mono text-[12px]">{d.numero}</span>
                    <span className="flex-1 text-muted">{formatDate(d.fecha)} · {d.motivo}</span>
                    <span className="tnum">{formatMoney(d.monto)}</span>
                  </li>
                ))}
                {!np.comprobanteIds.length && !devoluciones.length && <li className="py-8 text-center text-[13px] text-muted">{np.origen === "ACOPIO" ? "Retiro de acopio: no lleva comprobante propio." : "Sin comprobantes."}</li>}
              </ul>
            </Card>
          </TabsContent>
          <TabsContent value="adjuntos"><Card className="p-4"><AdjuntosPanel entidadTipo="NOTA_PEDIDO" entidadId={np.id} /></Card></TabsContent>
          <TabsContent value="historial"><Card className="p-4"><HistorialEntidad ids={[np.id, ...remitos.map((r) => r.id), ...devoluciones.map((d) => d.id)]} /></Card></TabsContent>
        </Tabs>

        <aside className="space-y-4">
          <Card>
            <CardHeader><CardTitle>Resumen</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <dl className="grid grid-cols-[1fr_auto] gap-y-1.5 text-[13px]">
                <dt className="text-muted">Subtotal</dt><dd className="text-right tnum">{formatMoney(neta.monto)}</dd>
                {np.descuentoPct > 0 && (<><dt className="text-muted">Descuento {np.descuentoPct} %</dt><dd className="text-right tnum">− {formatMoney(neta.monto * np.descuentoPct / 100)}</dd></>)}
                {np.iva > 0 && (<><dt className="text-muted">IVA</dt><dd className="text-right tnum">{formatMoney(neta.iva)}</dd></>)}
                <dt className="border-t border-border pt-1.5 font-semibold">Total</dt><dd className="border-t border-border pt-1.5 text-right text-[16px] font-semibold tnum">{formatMoney(neta.total)}</dd>
                {np.moneda === "USD" && (
                  np.tipoCambioAplicado ? (
                    <>
                      <dt className="text-muted">Total en USD</dt><dd className="text-right font-medium tnum">{formatUSD(aDolares(neta.total, np.tipoCambioAplicado))}</dd>
                      <dt className="col-span-2 text-[11px] text-muted">{textoTipoCambioAplicado(np.tipoCambioAplicado, np.tipoCambioFecha, null)}</dt>
                    </>
                  ) : (
                    <dt className="col-span-2 text-[11px] text-muted">Precios en USD · Tipo de cambio: se fija al confirmar</dt>
                  )
                )}
              </dl>
              <div>
                <div className="mb-1 flex justify-between text-[12px] text-muted"><span>Entregado</span><span className="tnum">{Math.round(porcentajeEntregado(np) * 100)} %</span></div>
                <Progress value={porcentajeEntregado(np)} tone={porcentajeEntregado(np) >= 1 ? "success" : "ink"} />
              </div>
              {saldos && (
                <div className="rounded-control border border-accent/30 bg-accent-soft p-3 text-[13px]">
                  <Link href={`/acopios/${saldos.acopio.id}`} className="font-mono text-[12px] font-medium hover:underline">{saldos.acopio.numero}</Link>
                  <dl className="mt-1 grid grid-cols-[1fr_auto] gap-y-1">
                    <dt className="text-muted">Saldo anterior</dt><dd className="text-right tnum">{formatMoney(saldos.antes)}</dd>
                    <dt className="text-muted">Este retiro</dt><dd className="text-right tnum">− {formatMoney(np.monto)}</dd>
                    <dt className="font-medium">Saldo posterior</dt><dd className={cn("text-right font-semibold tnum", saldos.despues < 0 && "text-danger")}>{formatMoney(saldos.despues)}</dd>
                  </dl>
                </div>
              )}
              {verMargen && rent && (
                <div className="rounded-control border border-border p-3">
                  <div className="text-[12px] text-muted">Margen bruto (costo al vender)</div>
                  <div className="flex items-baseline justify-between"><span className="text-[16px] font-semibold tnum">{formatMoney(rent.margenBruto)}</span><span className="text-[13px] text-muted tnum">{formatPercent(rent.margenPct)}</span></div>
                </div>
              )}
              {facturas.map((f) => (
                <div key={f.id} className="flex w-full items-center gap-2 rounded-control border border-border px-3 py-2 text-[13px]">
                  <button onClick={() => setVerFactura(f.id)} className="min-w-0 flex-1 text-left hover:underline">
                    <span className="block font-medium">Factura {f.numero}</span><span className="block text-[12px] text-muted">Total {formatMoney(f.total)} · saldo {formatMoney(f.saldoPendiente)}</span>
                  </button>
                  <StatusBadge tipo="COMPROBANTE" estado={f.estado} />
                  <Button size="icon-sm" variant="ghost" aria-label={`Descargar factura ${f.numero} en PDF`} title="Descargar PDF" disabled={!!descarga.generando} onClick={() => descarga.descargar(<ComprobanteDocumento comprobante={f} />, `Factura ${f.numero}`)}>
                    {descarga.generando === `Factura ${f.numero}` ? <Loader2 className="animate-spin" /> : <Download />}
                  </Button>
                </div>
              ))}
              {factura && porFacturar.length > 0 && abierta && <p className="text-[12px] text-warning">Hay artículos agregados sin facturar.</p>}
              {np.cotizacionId && <p className="text-[12px] text-muted">Desde la cotización {db.cotizaciones.find((c) => c.id === np.cotizacionId)?.numero}</p>}
              {np.forzadoSinDisponible && <Badge variant="warning">{np.pendienteEntrega ? "Vendida sin stock · se entrega cuando ingrese" : "Confirmada sin stock disponible"}</Badge>}
              {np.autorizadoSaldoNegativo && <Badge variant="danger">Retiro autorizado sin saldo</Badge>}
              {np.observaciones && <p className="text-[12px] text-muted">{np.observaciones}</p>}
            </CardContent>
          </Card>
        </aside>
      </div>

      {descarga.portal}
      <PrintPreview open={imprimir} onOpenChange={setImprimir} titulo={`Nota de pedido ${np.numero}`}>
        <NotaPedidoDocumento np={np} />
      </PrintPreview>
      {facturas.filter((f) => f.id === verFactura).map((f) => (
        <PrintPreview key={f.id} open onOpenChange={(v) => !v && setVerFactura(null)} titulo={`Factura ${f.numero}`}>
          <ComprobanteDocumento comprobante={f} />
        </PrintPreview>
      ))}
      <CobranzaDialog open={cobrar} onOpenChange={setCobrar} clienteId={np.clienteId} comprobanteId={facturaACobrar?.id ?? factura?.id} />
      <ModificarVentaDialog np={np} open={modificar} onOpenChange={setModificar} />
      <DevolucionDialog np={np} open={devolver} onOpenChange={setDevolver} />
      <ProgramarEntregaDialog filas={filasPend} open={programar} onOpenChange={setProgramar} />
      <ConfirmDialog
        open={anular}
        onOpenChange={setAnular}
        titulo={`¿Anular la venta ${np.numero}?`}
        descripcion={[
          factura ? `Se anula la factura ${factura.numero}${factura.arcaEstado === "AUTORIZADO" ? " con nota de crédito" : ""} y los cobros aplicados.` : "",
          np.items.some((i) => i.entregados > 0) ? "Lo entregado vuelve al stock con un remito de devolución." : "",
          np.acopioId ? "El monto vuelve al saldo del acopio." : "",
          "Queda en Ventas anuladas y se puede recuperar.",
        ].filter(Boolean).join(" ")}
        confirmLabel="Anular venta"
        variant="danger"
        onConfirm={async () => {
          return run(await useStore.getState().anularVenta(np.id, motivoAnulacion.trim()), "Venta anulada");
        }}
      >
        <FormField label="Motivo (opcional)" htmlFor="anv-m">
          <Input id="anv-m" value={motivoAnulacion} onChange={(e) => setMotivoAnulacion(e.target.value)} placeholder="Ej. el cliente se arrepintió" />
        </FormField>
      </ConfirmDialog>
      {cambiarFecha && (factura && factura.estado !== "ANULADO" ? <CambiarFechaDialog comprobante={factura} onClose={() => setCambiarFecha(false)} /> : <CambiarFechaDialog notaPedido={np} onClose={() => setCambiarFecha(false)} />)}
    </div>
  );
}

/** Nueva devolución (DP) desde una NP: líneas, cantidades y motivo. */
export function DevolucionDialog({ np, open, onOpenChange }: { np: NotaPedido; open: boolean; onOpenChange: (v: boolean) => void }) {
  const db = useDb();
  const [cant, setCant] = React.useState<Record<string, number>>({});
  const [motivo, setMotivo] = React.useState("");
  React.useEffect(() => {
    if (open) {
      setCant({});
      setMotivo("");
    }
  }, [open]);
  const total = sumar2(np.items.map((i) => importeParte(i, cant[i.id] ?? 0)));
  const registrar = async () => {
    const r = await medir("crearDevolucion", { clienteId: np.clienteId, productoIds: np.items.filter((i) => (cant[i.id] ?? 0) > 0).map((i) => i.productoId), depositoIds: [...new Set(np.items.map((i) => depositoDeLinea(np, i)))], acopioId: np.acopioId, notaPedidoId: np.id }, () => useStore.getState().registrarDevolucion({ notaPedidoId: np.id, items: Object.entries(cant).map(([itemId, cantidad]) => ({ itemId, cantidad })), motivo }));
    if (!r.ok) return toast.error(r.error);
    const d = r.data;
    const partes = np.acopioId
      ? ["El saldo del acopio volvió a subir."]
      : [d.remitoId ? "Se generó el remito de devolución y reingresó el stock." : "", d.aplicadoDeuda ? `Se descontaron ${formatMoney(d.aplicadoDeuda)} de lo que debía.` : "", d.aFavor ? `Le quedan ${formatMoney(d.aFavor)} a favor para la próxima compra.` : ""];
    toast.success(`Devolución ${d.numero} registrada`, { description: partes.filter(Boolean).join(" ") || undefined, duration: 8000 });
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="lg"
        title={`Devolución de ${np.numero}`}
        description="Lo pendiente se da de baja; lo entregado reingresa con un remito de devolución (RD). Si estaba facturado se emite nota de crédito."
        footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>Cancelar</Button><Button onClick={registrar} disabled={!total || !motivo.trim()}><Undo2 /> Registrar devolución · {formatMoney(total)}</Button></>}
      >
        <div className="space-y-3">
          <table className="w-full text-table">
            <thead className="text-[12px] text-muted">
              <tr>
                <th className="h-8 text-left font-medium">Artículo</th>
                <th className="h-8 text-right font-medium">Entregado</th>
                <th className="h-8 text-right font-medium">Pendiente</th>
                <th className="h-8 w-[120px] text-right font-medium">Devolver</th>
              </tr>
            </thead>
            <tbody>
              {np.items.map((i) => {
                const p = db.productos.find((x) => x.id === i.productoId);
                const max = i.cantidad - (i.devueltos ?? 0);
                return (
                  <tr key={i.id} className="border-t border-border">
                    <td className="py-2 pr-2">{p?.nombre}</td>
                    <td className="py-2 text-right tnum">{i.entregados}</td>
                    <td className="py-2 text-right tnum">{pendienteLinea(i)}</td>
                    <td className="py-2 pl-2"><NumberInput aria-label={`Cantidad a devolver de ${p?.nombre}`} value={cant[i.id] ?? 0} min={0} max={max} onValueChange={(v) => setCant({ ...cant, [i.id]: Math.min(max, Math.max(0, v)) })} className="h-8" /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <FormField label="Motivo" required htmlFor="dev-m"><Input id="dev-m" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej. sobrante de obra, material fallado…" /></FormField>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Vista imprimible de la nota de pedido (con saldo anterior/posterior si es de acopio). */
export function NotaPedidoDocumento({ np: bruta }: { np: NotaPedido }) {
  const db = useDb();
  // Se imprime la venta como quedó: sin los artículos quitados o devueltos.
  const np = ventaNeta(bruta);
  const c = db.clientes.find((x) => x.id === np.clienteId);
  const corrido = saldosDeNP(bruta, db);
  const saldos = corrido && { ...corrido, despues: round2(corrido.antes - np.monto) };
  const obras = [...new Set(np.items.map((i) => db.obras.find((o) => o.id === i.obraId)?.nombre).filter(Boolean))].join(" · ");
  // NP en USD: importes guardados en pesos, impresos en dólares al tipo de cambio aplicado.
  const tc = np.tipoCambioAplicado;
  const usd = np.moneda === "USD" && !!tc;
  const m = (pesos: number) => (usd ? formatUSD(aDolares(pesos, tc)) : formatMoney(pesos));
  // Con descuento general o IVA, el pie muestra cómo se llega de la suma de los renglones al total.
  const bruto = sumar2(np.items.map((i) => i.subtotal));
  const simple = Math.abs(bruto - np.total) < 0.005;
  const descuento = round2(bruto - (np.total - np.iva));
  return (
    <PrintLayout
      titulo="Nota de pedido"
      numero={np.numero}
      razonSocialId={np.razonSocialId}
      fecha={formatDate(np.fecha)}
      leyenda={np.circuito === 1 ? "Documento no válido como factura" : "Documento interno"}
      subtitulo={
        <div className="grid grid-cols-2 gap-3 text-[11px]">
          <div><b>Cliente:</b> {c?.razonSocial} ({c?.codigo})<br />CUIT {c?.cuit || "—"} · {c?.direccion}, {c?.localidad}</div>
          <div><b>Obra:</b> {obras || "—"}<br /><b>Origen:</b> {np.origen === "ACOPIO" ? `Retiro de acopio ${saldos?.acopio.numero ?? ""}` : "Venta nueva"} · <b>Pago:</b> {FORMA_PAGO_LABEL[np.formaPago]}<br />{np.pendienteEntrega ? `Entrega pendiente${np.fechaEntregaProgramada ? ` · programada ${formatDate(np.fechaEntregaProgramada)}` : ""}` : "Entrega inmediata"}</div>
        </div>
      }
      pie={np.observaciones}
    >
      <PrintTable
        head={["Código", "Artículo", "Obra", "Cantidad", "Precio", "Subtotal"]}
        rows={np.items.map((i) => {
          const p = db.productos.find((x) => x.id === i.productoId);
          const l = presentarLinea(i, p);
          return [p?.codigo, <ArticuloImpreso key="a" nombre={p?.nombre} comentario={i.observacion} />, db.obras.find((o) => o.id === i.obraId)?.nombre ?? "", l.texto, usd ? m(l.precio) : formatPrecio(l.precio), m(i.subtotal)];
        })}
        foot={["", "", "", "", simple ? "Total" : "Subtotal", m(simple ? np.total : bruto)]}
      />
      {!simple && (
        <dl className="ml-auto mt-3 grid w-64 grid-cols-[1fr_auto] gap-y-1 text-[11px]">
          {descuento > 0.004 && (<><dt>Descuento {np.descuentoPct} %</dt><dd className="text-right tnum">− {m(descuento)}</dd></>)}
          {np.iva > 0 && (<><dt>IVA</dt><dd className="text-right tnum">{m(np.iva)}</dd></>)}
          <dt className="border-t border-ink pt-1 font-semibold">Total</dt><dd className="border-t border-ink pt-1 text-right font-semibold tnum">{m(np.total)}</dd>
        </dl>
      )}
      {usd && (
        <p className="mt-3 text-[11px]">
          Equivalente en pesos: {formatMoney(np.total)} · {textoTipoCambioAplicado(tc!, np.tipoCambioFecha, null)}
        </p>
      )}
      {np.moneda === "USD" && !tc && <p className="mt-3 text-[11px]">Precios en USD · Tipo de cambio: se fija al confirmar</p>}
      {saldos && (
        <div className="ml-auto mt-4 w-72 space-y-1 border border-border p-3 text-[12px]">
          <div className="flex justify-between"><span>Saldo anterior del acopio</span><span className="tnum">{formatMoney(saldos.antes)}</span></div>
          <div className="flex justify-between"><span>Este retiro</span><span className="tnum">− {formatMoney(np.monto)}</span></div>
          <div className="flex justify-between border-t border-ink pt-1 font-semibold"><span>Saldo posterior</span><span className="tnum">{formatMoney(saldos.despues)}</span></div>
        </div>
      )}
      <div className="mt-10 grid grid-cols-2 gap-10 text-center text-[11px]">
        <div className="border-t border-ink pt-1">Firma del cliente</div>
        <div className="border-t border-ink pt-1">Vendedor · {db.usuarios.find((u) => u.id === np.vendedorId)?.nombre}</div>
      </div>
    </PrintLayout>
  );
}

