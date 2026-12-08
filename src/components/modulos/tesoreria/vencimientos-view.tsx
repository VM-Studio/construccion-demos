"use client";
/**
 * Calendario de vencimientos ("la Biblia"): todo lo que hay que cubrir cada día, con el banco del
 * que sale. Se arma solo con los cheques y eCheqs propios emitidos, las cuotas de préstamos, las
 * facturas de proveedores y los pagos programados (alquiler, sueldos, cargas sociales, VEP…).
 * Avisa si con el saldo de cada banco no alcanza para lo que se debita en la semana.
 */
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { addDays, addMonths, endOfMonth, startOfMonth, startOfWeek } from "date-fns";
import { AlertTriangle, CalendarClock, Check, ChevronLeft, ChevronRight, Pencil, Plus, Trash2, Undo2 } from "lucide-react";
import { useStore } from "@/store";
import { useDb, usePuede } from "@/store/selectors";
import type { EstadoInicial, MedioVencimiento, Vencimiento } from "@/domain/types";
import { CATEGORIAS_VENCIMIENTO, MEDIO_VENCIMIENTO_LABEL, TIPO_ITEM_LABEL, calendarioVencimientos, porDia, proyeccionBancos, type ItemCalendario, type TipoItemCalendario } from "@/domain/vencimientos";
import { saldoCaja } from "@/domain/caja";
import { PageHeader } from "@/components/shared/page-header";
import { KpiCard } from "@/components/shared/kpi-card";
import { FiltroRazonSocial, SelectorRazonSocial, coincideRazonSocial, nombreBanco } from "@/components/shared/multiempresa";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, NumberInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Segmented } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { FormField } from "@/components/ui/form-field";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Impacto, medir } from "@/capacitacion";
import { formatDate, formatMoney } from "@/lib/format";
import { diaLocal } from "@/lib/periodos";
import { cn } from "@/lib/utils";
import { PagoDialog } from "@/components/modulos/cuentas/pago-dialog";
import { deInput } from "./tesoreria-view";

type Vista = "SEMANA" | "MES" | "LISTA";

/** Datos que necesita el calendario, sacados del espejo. */
export function datosCalendario(db: EstadoInicial) {
  return { pagosProveedores: db.pagosProveedores, proveedores: db.proveedores, comprobantes: db.comprobantes, prestamos: db.prestamos ?? [], vencimientos: db.vencimientos ?? [], cobranzas: db.cobranzas, cheques: db.cheques, movimientosBanco: db.movimientosBanco ?? [], clientes: db.clientes, bancos: db.bancos ?? [] };
}

const finDelDia = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);

/** Donde sale el pago: banco, efectivo, VEP… */
export function medioItem(db: Pick<EstadoInicial, "bancos">, i: ItemCalendario) {
  return i.bancoId ? (nombreBanco(db, i.bancoId) ?? "Banco") : (i.medio ?? "—");
}

export function VencimientosView() {
  const db = useDb();
  const params = useSearchParams();
  const router = useRouter();
  const puedeOperar = usePuede("caja.operar");
  const [vista, setVista] = React.useState<Vista>(() => (params.get("vista") === "lista" ? "LISTA" : params.get("vista") === "mes" ? "MES" : "SEMANA"));
  const [ancla, setAncla] = React.useState(() => new Date());
  const [banco, setBanco] = React.useState("");
  const [tipo, setTipo] = React.useState<"" | TipoItemCalendario>("");
  const [razon, setRazon] = React.useState("");
  const [verPagados, setVerPagados] = React.useState(true);
  const [facturas, setFacturas] = React.useState(true);
  const [nuevo, setNuevo] = React.useState(false);
  const hoy = new Date().toISOString();

  const todos = React.useMemo(() => calendarioVencimientos(datosCalendario(db), hoy, { facturasProveedor: facturas }), [db, facturas, hoy.slice(0, 10)]); // eslint-disable-line react-hooks/exhaustive-deps
  const hoyInicio = new Date(new Date().setHours(0, 0, 0, 0));
  const desde = vista === "SEMANA" ? startOfWeek(ancla, { weekStartsOn: 1 }) : vista === "MES" ? startOfMonth(ancla) : hoyInicio;
  const hasta = vista === "SEMANA" ? finDelDia(addDays(desde, 6)) : vista === "MES" ? finDelDia(endOfMonth(ancla)) : finDelDia(addDays(hoyInicio, 90));
  const filtrados = todos.filter((i) => (!banco || i.bancoId === banco) && (!tipo || i.tipo === tipo) && coincideRazonSocial(razon, i.razonSocialId) && (verPagados || i.estado !== "PAGADO"));
  // Lo vencido sin pagar se arrastra al período que se mira (en la lista, al principio).
  const vencidos = filtrados.filter((i) => i.estado === "VENCIDO" && i.fecha < desde.toISOString());
  const delPeriodo = filtrados.filter((i) => i.fecha >= desde.toISOString() && i.fecha <= hasta.toISOString());
  const pendientes = delPeriodo.filter((i) => i.estado !== "PAGADO");
  const totalPendiente = pendientes.reduce((a, i) => a + i.importe, 0);
  const totalPagado = delPeriodo.filter((i) => i.estado === "PAGADO").reduce((a, i) => a + i.importe, 0);

  // Proyección por banco para la semana que viene (siempre desde hoy).
  const semana = finDelDia(addDays(new Date(), 7)).toISOString();
  const proyeccion = React.useMemo(() => proyeccionBancos(datosCalendario(db), semana, hoy), [db, semana.slice(0, 10)]); // eslint-disable-line react-hooks/exhaustive-deps
  const enRojo = proyeccion.filter((p) => p.primerDiaEnRojo);
  const abierto = (db.vencimientos ?? []).find((v) => v.id === params.get("id"));

  const mover = (n: number) => setAncla(vista === "SEMANA" ? addDays(ancla, 7 * n) : addMonths(ancla, n));
  const titulo = vista === "LISTA" ? "Todo lo pendiente: lo atrasado y los próximos 90 días" : vista === "SEMANA" ? `Semana del ${formatDate(desde, "d 'de' MMMM")} al ${formatDate(hasta, "d 'de' MMMM")}` : formatDate(desde, "MMMM yyyy");
  const bancos = (db.bancos ?? []).filter((b) => b.activo).sort((a, b) => a.orden - b.orden);
  const abrir = (i: ItemCalendario) => (i.vencimientoId ? router.replace(`/tesoreria/vencimientos?id=${i.vencimientoId}`) : router.push(i.href));

  return (
    <>
      <PageHeader
        titulo="Calendario de vencimientos"
        descripcion="Todo lo que hay que cubrir cada día y de qué banco sale: cheques y eCheqs propios, cuotas de préstamos, facturas de proveedores y pagos programados."
        acciones={<><Link href="/tesoreria/pagos"><Button variant="secondary"><Check /> Lista de pagos</Button></Link>{puedeOperar && <Button onClick={() => setNuevo(true)}><Plus /> Programar pago</Button>}</>}
      />

      {enRojo.length > 0 && (
        <div className="mb-4 rounded-card border border-danger/30 bg-danger-soft px-4 py-3 text-[13px]">
          <div className="mb-1 flex items-center gap-2 font-semibold text-danger"><AlertTriangle className="size-4" /> No alcanza la plata en {enRojo.length === 1 ? "un banco" : `${enRojo.length} bancos`} esta semana</div>
          <ul className="space-y-0.5">
            {enRojo.map((p) => (
              <li key={p.banco.id}>
                <Link className="font-medium underline underline-offset-2" href={`/tesoreria/movimientos?banco=${p.banco.id}`}>{p.banco.nombre}</Link>: hoy tiene {formatMoney(p.saldoHoy)} y el {formatDate(p.primerDiaEnRojo!, "EEEE d/MM")} queda en {formatMoney(p.porDia.find((d) => d.dia === p.primerDiaEnRojo)!.saldo)}. Hay que cubrir {formatMoney(-Math.min(...p.porDia.map((d) => d.saldo)))}.
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label={vista === "SEMANA" ? "A pagar esta semana" : "A pagar en el período"} valor={formatMoney(totalPendiente, { compact: true })} acento subtexto={`${pendientes.length} vencimiento${pendientes.length === 1 ? "" : "s"}`} />
        <KpiCard label="Ya pagado en el período" valor={formatMoney(totalPagado, { compact: true })} />
        <KpiCard label="Vencido sin pagar" valor={formatMoney(vencidos.reduce((a, i) => a + i.importe, 0), { compact: true })} invertirColor subtexto={vencidos.length ? `${vencidos.length} de antes de este período` : "Nada atrasado"} />
        <KpiCard label="Próximos 7 días · bancos" valor={formatMoney(proyeccion.reduce((a, p) => a + p.porDia.reduce((s, d) => s + d.egresos, 0), 0), { compact: true })} subtexto="Cheques, cuotas y débitos programados" />
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented value={vista} onChange={setVista} options={[{ value: "SEMANA", label: "Semana" }, { value: "MES", label: "Mes" }, { value: "LISTA", label: "Pendientes" }]} />
        <div className={cn("flex items-center gap-1", vista === "LISTA" && "hidden")}>
          <Button size="icon-sm" variant="secondary" aria-label="Anterior" onClick={() => mover(-1)}><ChevronLeft /></Button>
          <Button size="sm" variant="secondary" onClick={() => setAncla(new Date())}>Hoy</Button>
          <Button size="icon-sm" variant="secondary" aria-label="Siguiente" onClick={() => mover(1)}><ChevronRight /></Button>
        </div>
        <span className="text-[13px] font-medium first-letter:uppercase">{titulo}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="w-[170px]"><Select size="sm" aria-label="Banco" value={banco || "_"} onValueChange={(v) => setBanco(v === "_" ? "" : v)} options={[{ value: "_", label: "Todos los bancos" }, ...bancos.map((b) => ({ value: b.id, label: b.nombre }))]} /></div>
          <div className="w-[190px]"><Select size="sm" aria-label="Tipo" value={tipo || "_"} onValueChange={(v) => setTipo(v === "_" ? "" : (v as TipoItemCalendario))} options={[{ value: "_", label: "Todo" }, ...(Object.keys(TIPO_ITEM_LABEL) as TipoItemCalendario[]).map((k) => ({ value: k, label: TIPO_ITEM_LABEL[k] }))]} /></div>
          <FiltroRazonSocial value={razon} onChange={setRazon} />
          <label className="flex items-center gap-1.5 text-[13px] text-muted"><Switch checked={verPagados} onCheckedChange={setVerPagados} /> Pagados</label>
          <label className="flex items-center gap-1.5 text-[13px] text-muted"><Switch checked={facturas} onCheckedChange={setFacturas} /> Facturas de proveedores</label>
        </div>
      </div>

      {vista === "SEMANA" ? (
        <VistaSemana desde={desde} items={delPeriodo} vencidos={vencidos} onAbrir={abrir} />
      ) : (
        <VistaPlanilla items={vista === "LISTA" ? delPeriodo.filter((i) => i.estado !== "PAGADO") : delPeriodo} vencidos={vencidos} onAbrir={abrir} puedeOperar={puedeOperar} />
      )}

      <Card className="mt-4">
        <CardHeader><CardTitle>Saldo de cada banco en los próximos 7 días</CardTitle><Link href="/tesoreria" className="text-[13px] underline underline-offset-2">Ir a Tesorería</Link></CardHeader>
        <CardContent className="overflow-x-auto pt-0">
          <table className="w-full min-w-[640px] text-table">
            <thead>
              <tr className="text-[12px] text-muted">
                <th className="h-8 px-3 text-left font-medium">Banco</th>
                <th className="h-8 px-3 text-right font-medium">Saldo hoy</th>
                <th className="h-8 px-3 text-right font-medium">Se debita</th>
                <th className="h-8 px-3 text-right font-medium">Queda</th>
                <th className="h-8 px-3 text-left font-medium">Aviso</th>
              </tr>
            </thead>
            <tbody>
              {proyeccion.map((p) => {
                const egresos = p.porDia.reduce((a, d) => a + d.egresos, 0);
                return (
                  <tr key={p.banco.id} className="border-t border-border">
                    <td className="px-3 py-1.5"><Link href={`/tesoreria/movimientos?banco=${p.banco.id}`} className="font-medium hover:underline">{p.banco.nombre}</Link></td>
                    <td className={cn("px-3 py-1.5 text-right tnum", p.saldoHoy < 0 && "text-danger")}>{formatMoney(p.saldoHoy)}</td>
                    <td className="px-3 py-1.5 text-right tnum text-muted">{egresos ? `− ${formatMoney(egresos)}` : "—"}</td>
                    <td className={cn("px-3 py-1.5 text-right font-semibold tnum", p.saldoFinal < 0 && "text-danger")}>{formatMoney(p.saldoFinal)}</td>
                    <td className="px-3 py-1.5 text-[12px]">{p.primerDiaEnRojo ? <span className="text-danger">Depositá antes del {formatDate(p.primerDiaEnRojo, "EEEE d/MM")}</span> : egresos ? <span className="text-success">Alcanza</span> : <span className="text-muted">Sin débitos</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-2 text-[12px] text-muted">Saldo de hoy menos los cheques propios, las cuotas y los pagos programados con ese banco. No cuenta lo que pueda entrar en la semana.</p>
        </CardContent>
      </Card>

      {nuevo && <VencimientoDialog onClose={() => setNuevo(false)} />}
      {abierto && <DetalleVencimiento vencimiento={abierto} onClose={() => router.replace("/tesoreria/vencimientos")} />}
    </>
  );
}

// ───────────────────────── Vistas ─────────────────────────

function ItemChip({ i, onAbrir }: { i: ItemCalendario; onAbrir: (i: ItemCalendario) => void }) {
  const db = useDb();
  return (
    <button
      type="button"
      onClick={() => onAbrir(i)}
      className={cn(
        "w-full rounded-control border px-2 py-1.5 text-left text-[12px] transition-colors hover:border-border-strong",
        i.estado === "PAGADO" ? "border-success/25 bg-success-soft" : i.estado === "VENCIDO" ? "border-danger/30 bg-danger-soft" : "border-border bg-surface",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="line-clamp-2 font-medium">{i.concepto}</span>
        {i.estado === "PAGADO" && <Check className="size-3.5 shrink-0 text-success" />}
      </div>
      <div className="mt-0.5 flex items-center justify-between gap-2">
        <span className="truncate text-[11px] text-muted">{medioItem(db, i)}{i.numeroCheque ? ` · ${i.numeroCheque}` : ""}</span>
        <span className="tnum font-semibold">{formatMoney(i.importe, { decimals: false })}</span>
      </div>
    </button>
  );
}

function VistaSemana({ desde, items, vencidos, onAbrir }: { desde: Date; items: ItemCalendario[]; vencidos: ItemCalendario[]; onAbrir: (i: ItemCalendario) => void }) {
  const dias = Array.from({ length: 7 }, (_, k) => addDays(desde, k));
  const grupos = new Map(porDia(items).map((d) => [d.dia, d]));
  const hoy = diaLocal(new Date());
  return (
    <>
      {vencidos.length > 0 && (
        <div className="mb-3 rounded-card border border-danger/30 p-3">
          <div className="mb-2 text-[13px] font-medium text-danger">Vencido sin pagar de antes ({formatMoney(vencidos.reduce((a, i) => a + i.importe, 0))})</div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{vencidos.map((i) => <ItemChip key={i.clave} i={i} onAbrir={onAbrir} />)}</div>
        </div>
      )}
      <div className="grid gap-2 md:grid-cols-7">
        {dias.map((d) => {
          const k = diaLocal(d);
          const g = grupos.get(k);
          const pend = g?.items.filter((i) => i.estado !== "PAGADO").reduce((a, i) => a + i.importe, 0) ?? 0;
          return (
            <div key={k} className={cn("flex min-h-[160px] flex-col rounded-card border p-2", k === hoy ? "border-accent bg-accent-soft/40" : "border-border bg-surface")}>
              <div className="mb-2 flex items-baseline justify-between">
                <span className="text-[12px] font-medium capitalize">{formatDate(d, "EEE d/MM")}</span>
                {pend > 0 && <span className="tnum text-[12px] font-semibold">{formatMoney(pend, { compact: true })}</span>}
              </div>
              <div className="flex flex-1 flex-col gap-1.5">
                {g?.items.map((i) => <ItemChip key={i.clave} i={i} onAbrir={onAbrir} />) ?? <span className="text-[11px] text-muted">Sin vencimientos</span>}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

function VistaPlanilla({ items, vencidos, onAbrir, puedeOperar }: { items: ItemCalendario[]; vencidos: ItemCalendario[]; onAbrir: (i: ItemCalendario) => void; puedeOperar: boolean }) {
  const db = useDb();
  const [pagar, setPagar] = React.useState<Vencimiento | null>(null);
  const [pagarProveedor, setPagarProveedor] = React.useState<string | null>(null);
  const puedePagarProveedor = usePuede("ctacte.pagar");
  const dias = porDia([...vencidos, ...items.filter((i) => !vencidos.includes(i))]);
  if (!dias.length)
    return (
      <div className="rounded-card border border-border px-4 py-10 text-center text-[13px] text-muted">
        <CalendarClock className="mx-auto mb-2 size-6" />
        No hay vencimientos en este período.
      </div>
    );
  return (
    <div className="overflow-x-auto rounded-card border border-border">
      <table className="w-full min-w-[820px] text-table">
        <thead className="bg-subtle">
          <tr className="text-[12px] text-muted">
            <th className="h-9 px-3 text-left font-medium">Fecha</th>
            <th className="h-9 px-3 text-left font-medium">Nº cheque</th>
            <th className="h-9 px-3 text-right font-medium">Importe</th>
            <th className="h-9 px-3 text-left font-medium">Concepto</th>
            <th className="h-9 px-3 text-left font-medium">Banco / medio</th>
            <th className="h-9 px-3 text-left font-medium">Estado</th>
            <th className="h-9 w-[90px]" />
          </tr>
        </thead>
        <tbody>
          {dias.map((d) => (
            <React.Fragment key={d.dia}>
              {d.items.map((i, k) => {
                const v = i.vencimientoId ? (db.vencimientos ?? []).find((x) => x.id === i.vencimientoId) : undefined;
                return (
                  <tr key={i.clave} className={cn("cursor-pointer border-t border-border hover:bg-subtle", i.estado === "PAGADO" && "bg-success-soft/60", i.estado === "VENCIDO" && "bg-danger-soft/50")} onClick={() => onAbrir(i)}>
                    <td className="whitespace-nowrap px-3 py-1.5 tnum">{k === 0 ? <span className="font-medium capitalize">{formatDate(d.dia, "EEE dd/MM")}</span> : ""}</td>
                    <td className="px-3 py-1.5 tnum text-muted">{i.numeroCheque ?? ""}</td>
                    <td className="px-3 py-1.5 text-right font-medium tnum">{formatMoney(i.importe)}</td>
                    <td className="px-3 py-1.5">
                      {i.concepto}
                      <span className="block text-[11px] text-muted">{TIPO_ITEM_LABEL[i.tipo]}{i.detalle ? ` · ${i.detalle}` : ""}</span>
                    </td>
                    <td className="px-3 py-1.5">{medioItem(db, i)}</td>
                    <td className="px-3 py-1.5">{i.estado === "PAGADO" ? <Badge variant="success">Pagado</Badge> : i.estado === "VENCIDO" ? <Badge variant="danger">Vencido</Badge> : <Badge>Pendiente</Badge>}</td>
                    <td className="px-2 py-1 text-right" onClick={(e) => e.stopPropagation()}>
                      {v && v.estado === "PENDIENTE" && puedeOperar && <Button size="sm" variant="secondary" onClick={() => setPagar(v)}>Pagar</Button>}
                      {i.tipo === "FACTURA_PROVEEDOR" && i.proveedorId && puedePagarProveedor && <Button size="sm" variant="secondary" onClick={() => setPagarProveedor(i.proveedorId!)}>Pagar</Button>}
                    </td>
                  </tr>
                );
              })}
              <tr className="border-t border-border bg-subtle/60 text-[12px]">
                <td colSpan={2} className="px-3 py-1 text-muted">Total del día</td>
                <td className="px-3 py-1 text-right font-semibold tnum">{formatMoney(d.total)}</td>
                <td colSpan={4} />
              </tr>
            </React.Fragment>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-border-strong font-semibold">
            <td colSpan={2} className="px-3 py-2">Total</td>
            <td className="px-3 py-2 text-right tnum">{formatMoney(dias.reduce((a, d) => a + d.total, 0))}</td>
            <td colSpan={4} className="px-3 py-2 text-[12px] font-normal text-muted">Pendiente: {formatMoney(dias.flatMap((d) => d.items).filter((i) => i.estado !== "PAGADO").reduce((a, i) => a + i.importe, 0))}</td>
          </tr>
        </tfoot>
      </table>
      {pagar && <PagarVencimientoDialog vencimiento={pagar} onClose={() => setPagar(null)} />}
      {pagarProveedor && <PagoDialog open onOpenChange={(v) => !v && setPagarProveedor(null)} proveedorId={pagarProveedor} />}
    </div>
  );
}

// ───────────────────────── Detalle y diálogos ─────────────────────────

function DetalleVencimiento({ vencimiento: v, onClose }: { vencimiento: Vencimiento; onClose: () => void }) {
  const db = useDb();
  const puedeOperar = usePuede("caja.operar");
  const [dialogo, setDialogo] = React.useState<"pagar" | "editar" | "eliminar" | null>(null);
  const [cargando, setCargando] = React.useState(false);
  const deSerie = v.serieId ? (db.vencimientos ?? []).filter((x) => x.serieId === v.serieId && x.estado !== "ANULADO").length : 0;
  const anularPago = async () => {
    setCargando(true);
    const r = await medir("anularPagoVencimiento", {}, () => useStore.getState().anularPagoVencimiento(v.id));
    setCargando(false);
    if (!r.ok) return toast.error(r.error);
    toast.success("El vencimiento volvió a pendiente");
  };
  const caja = v.cajaId ? db.cajas.find((c) => c.id === v.cajaId) : undefined;
  return (
    <Dialog open onOpenChange={(x) => !x && onClose()}>
      <DialogContent
        size="md"
        title={v.concepto}
        description={`${v.categoria} · ${MEDIO_VENCIMIENTO_LABEL[v.medio]}${v.bancoId ? ` · ${nombreBanco(db, v.bancoId)}` : ""}${caja ? ` · ${caja.nombre}` : ""}`}
        footer={
          puedeOperar ? (
            <>
              {v.estado === "PENDIENTE" && (
                <>
                  <Button variant="ghost" onClick={() => setDialogo("eliminar")}><Trash2 /> Eliminar</Button>
                  <Button variant="secondary" onClick={() => setDialogo("editar")}><Pencil /> Editar</Button>
                  <Button onClick={() => setDialogo("pagar")}><Check /> Marcar pagado</Button>
                </>
              )}
              {v.estado === "PAGADO" && <Button variant="secondary" loading={cargando} onClick={anularPago}><Undo2 /> Anular pago</Button>}
              <Button variant="secondary" onClick={onClose}>Cerrar</Button>
            </>
          ) : (
            <Button onClick={onClose}>Cerrar</Button>
          )
        }
      >
        <dl className="grid grid-cols-2 gap-3 text-[13px]">
          <div><dt className="text-[11px] text-muted">Vence</dt><dd className="font-medium">{formatDate(v.fecha, "EEEE dd/MM/yyyy")}</dd></div>
          <div><dt className="text-[11px] text-muted">Importe</dt><dd className="font-semibold tnum">{formatMoney(v.importe)}</dd></div>
          <div><dt className="text-[11px] text-muted">Estado</dt><dd>{v.estado === "PAGADO" ? <Badge variant="success">Pagado el {formatDate(v.pagadoEn)}</Badge> : v.estado === "ANULADO" ? <Badge>Eliminado</Badge> : v.fecha < new Date().toISOString().slice(0, 10) ? <Badge variant="danger">Vencido</Badge> : <Badge>Pendiente</Badge>}</dd></div>
          {v.estado === "PAGADO" && <div><dt className="text-[11px] text-muted">Pagado</dt><dd className="tnum">{formatMoney(v.importePagado ?? v.importe)} · {v.movimientoCajaId ? <Link className="underline underline-offset-2" href="/caja">caja</Link> : <Link className="underline underline-offset-2" href={`/tesoreria/movimientos?banco=${v.bancoId}`}>{nombreBanco(db, v.bancoId)}</Link>}</dd></div>}
          {v.numeroCheque && <div><dt className="text-[11px] text-muted">Nº de cheque</dt><dd className="tnum">{v.numeroCheque}</dd></div>}
          {deSerie > 1 && <div><dt className="text-[11px] text-muted">Serie</dt><dd>Se repite ({deSerie} vencimientos)</dd></div>}
          {v.observaciones && <div className="col-span-2"><dt className="text-[11px] text-muted">Observaciones</dt><dd>{v.observaciones}</dd></div>}
        </dl>
        {dialogo === "pagar" && <PagarVencimientoDialog vencimiento={v} onClose={() => setDialogo(null)} />}
        {dialogo === "editar" && <VencimientoDialog vencimiento={v} onClose={() => setDialogo(null)} />}
        {dialogo === "eliminar" && <EliminarVencimientoDialog vencimiento={v} onClose={() => setDialogo(null)} onEliminado={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

export function VencimientoDialog({ vencimiento, onClose }: { vencimiento?: Vencimiento; onClose: () => void }) {
  const db = useDb();
  const bancos = (db.bancos ?? []).filter((b) => b.activo || b.id === vencimiento?.bancoId).sort((a, b) => a.orden - b.orden);
  const cajas = db.cajas.filter((c) => c.activa && c.moneda !== "USD").sort((a, b) => a.orden - b.orden);
  const [d, setD] = React.useState(() => ({
    fecha: vencimiento ? diaLocal(vencimiento.fecha) : diaLocal(new Date()),
    concepto: vencimiento?.concepto ?? "",
    categoria: vencimiento?.categoria ?? "Alquiler",
    importe: vencimiento?.importe ?? 0,
    medio: (vencimiento?.medio ?? "BANCO") as MedioVencimiento,
    bancoId: vencimiento?.bancoId ?? bancos[0]?.id ?? "",
    cajaId: vencimiento?.cajaId ?? cajas[0]?.id ?? "",
    razonSocialId: vencimiento?.razonSocialId,
    numeroCheque: vencimiento?.numeroCheque ?? "",
    observaciones: vencimiento?.observaciones ?? "",
    repetir: "NO" as "NO" | "MENSUAL" | "SEMANAL",
    veces: 12,
  }));
  const [cargando, setCargando] = React.useState(false);
  const conBanco = d.medio !== "EFECTIVO" && d.medio !== "OTRO";
  const guardar = async () => {
    setCargando(true);
    const r = await medir("guardarVencimiento", {}, () =>
      useStore.getState().guardarVencimiento(
        {
          fecha: deInput(d.fecha),
          concepto: d.concepto,
          categoria: d.categoria,
          importe: d.importe,
          medio: d.medio,
          bancoId: conBanco ? d.bancoId || undefined : undefined,
          cajaId: d.medio === "EFECTIVO" ? d.cajaId || undefined : undefined,
          razonSocialId: d.razonSocialId,
          numeroCheque: d.medio === "CHEQUE" ? d.numeroCheque : undefined,
          observaciones: d.observaciones || undefined,
          repetir: !vencimiento && d.repetir !== "NO" ? { cada: d.repetir, veces: d.veces } : undefined,
        },
        vencimiento?.id,
      ),
    );
    setCargando(false);
    if (!r.ok) return toast.error(r.error);
    toast.success(vencimiento ? "Vencimiento actualizado" : d.repetir !== "NO" ? `Programados ${d.veces} vencimientos` : "Vencimiento programado");
    onClose();
  };
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        size="md"
        title={vencimiento ? "Editar vencimiento" : "Programar pago"}
        description="Alquileres, sueldos, aguinaldo, cargas sociales, VEP, ingresos brutos, servicios… Los cheques a proveedores y las cuotas de préstamos ya aparecen solos."
        footer={<><Impacto accion="guardarVencimiento" /><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button loading={cargando} disabled={!d.concepto.trim() || !(d.importe > 0) || ((d.medio === "BANCO" || d.medio === "CHEQUE") && !d.bancoId)} onClick={guardar}>Guardar</Button></>}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Concepto" required className="sm:col-span-2" htmlFor="vn-c"><Input id="vn-c" value={d.concepto} placeholder="Ej. Alquiler San Cayetano, Cargas sociales noviembre" onChange={(e) => setD({ ...d, concepto: e.target.value })} /></FormField>
          <FormField label="Categoría"><Select aria-label="Categoría" value={d.categoria} onValueChange={(v) => setD({ ...d, categoria: v })} options={CATEGORIAS_VENCIMIENTO.map((c) => ({ value: c, label: c }))} /></FormField>
          <FormField label="Vence" htmlFor="vn-f"><Input id="vn-f" type="date" value={d.fecha} onChange={(e) => setD({ ...d, fecha: e.target.value })} /></FormField>
          <FormField label="Importe" required htmlFor="vn-i"><NumberInput id="vn-i" value={d.importe} min={0} onValueChange={(v) => setD({ ...d, importe: v })} /></FormField>
          <FormField label="Cómo se paga"><Select aria-label="Cómo se paga" value={d.medio} onValueChange={(v) => setD({ ...d, medio: v as MedioVencimiento })} options={(Object.keys(MEDIO_VENCIMIENTO_LABEL) as MedioVencimiento[]).map((k) => ({ value: k, label: MEDIO_VENCIMIENTO_LABEL[k] }))} /></FormField>
          {conBanco && <FormField label={d.medio === "VEP" ? "Banco (opcional)" : "Sale del banco"}><Select aria-label="Sale del banco" value={d.bancoId || "_"} onValueChange={(v) => setD({ ...d, bancoId: v === "_" ? "" : v })} options={[...(d.medio === "VEP" ? [{ value: "_", label: "A definir" }] : []), ...bancos.map((b) => ({ value: b.id, label: b.nombre }))]} /></FormField>}
          {d.medio === "EFECTIVO" && <FormField label="Sale de la caja"><Select aria-label="Sale de la caja" value={d.cajaId} onValueChange={(v) => setD({ ...d, cajaId: v })} options={cajas.map((c) => ({ value: c.id, label: c.nombre }))} /></FormField>}
          {d.medio === "CHEQUE" && <FormField label="Nº de cheque" htmlFor="vn-n"><Input id="vn-n" value={d.numeroCheque} onChange={(e) => setD({ ...d, numeroCheque: e.target.value })} /></FormField>}
          <SelectorRazonSocial className="sm:col-span-2" value={d.razonSocialId} onChange={(v) => setD({ ...d, razonSocialId: v })} />
          {!vencimiento && (
            <>
              <FormField label="Repetir"><Select aria-label="Repetir" value={d.repetir} onValueChange={(v) => setD({ ...d, repetir: v as typeof d.repetir })} options={[{ value: "NO", label: "Una sola vez" }, { value: "MENSUAL", label: "Todos los meses" }, { value: "SEMANAL", label: "Todas las semanas" }]} /></FormField>
              {d.repetir !== "NO" && <FormField label="Cantidad de veces" htmlFor="vn-v"><NumberInput id="vn-v" value={d.veces} min={2} onValueChange={(v) => setD({ ...d, veces: Math.min(60, Math.max(2, Math.round(v))) })} /></FormField>}
            </>
          )}
          <FormField label="Observaciones" className="sm:col-span-2" htmlFor="vn-o"><Input id="vn-o" value={d.observaciones} onChange={(e) => setD({ ...d, observaciones: e.target.value })} /></FormField>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function PagarVencimientoDialog({ vencimiento: v, onClose }: { vencimiento: Vencimiento; onClose: () => void }) {
  const db = useDb();
  const bancos = (db.bancos ?? []).filter((b) => b.activo).sort((a, b) => a.orden - b.orden);
  const cajas = db.cajas.filter((c) => c.activa && c.moneda !== "USD").sort((a, b) => a.orden - b.orden);
  const efectivo = v.medio === "EFECTIVO";
  const [d, setD] = React.useState({ fecha: diaLocal(new Date()), importe: v.importe, bancoId: v.bancoId ?? bancos[0]?.id ?? "", cajaId: v.cajaId ?? cajas[0]?.id ?? "" });
  const [cargando, setCargando] = React.useState(false);
  const guardar = async () => {
    setCargando(true);
    const r = await medir("pagarVencimiento", {}, () => useStore.getState().pagarVencimiento(v.id, { fecha: deInput(d.fecha), importe: d.importe, bancoId: efectivo ? undefined : d.bancoId, cajaId: efectivo ? d.cajaId : undefined }));
    setCargando(false);
    if (!r.ok) return toast.error(r.error);
    toast.success("Pagado: ya salió del " + (efectivo ? "efectivo" : "banco"));
    onClose();
  };
  const saldo = efectivo && d.cajaId ? saldoCaja(d.cajaId, "ARS", db.movimientosCaja) : undefined;
  return (
    <Dialog open onOpenChange={(x) => !x && onClose()}>
      <DialogContent size="sm" title={`Pagar · ${v.concepto}`} footer={<><Impacto accion="pagarVencimiento" /><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button loading={cargando} disabled={!(d.importe > 0) || (efectivo ? !d.cajaId : !d.bancoId)} onClick={guardar}>Registrar pago</Button></>}>
        <div className="grid gap-3">
          <FormField label="Fecha de pago" htmlFor="pv-f"><Input id="pv-f" type="date" value={d.fecha} onChange={(e) => setD({ ...d, fecha: e.target.value })} /></FormField>
          <FormField label="Importe pagado" htmlFor="pv-i"><NumberInput id="pv-i" value={d.importe} min={0} onValueChange={(x) => setD({ ...d, importe: x })} /></FormField>
          {efectivo ? (
            <FormField label="Sale de la caja" hint={saldo !== undefined ? `Hay ${formatMoney(saldo)}` : undefined}><Select aria-label="Sale de la caja" value={d.cajaId} onValueChange={(x) => setD({ ...d, cajaId: x })} options={cajas.map((c) => ({ value: c.id, label: c.nombre }))} /></FormField>
          ) : (
            <FormField label="Sale del banco"><Select aria-label="Sale del banco" value={d.bancoId} onValueChange={(x) => setD({ ...d, bancoId: x })} options={bancos.map((b) => ({ value: b.id, label: b.nombre }))} /></FormField>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EliminarVencimientoDialog({ vencimiento: v, onClose, onEliminado }: { vencimiento: Vencimiento; onClose: () => void; onEliminado: () => void }) {
  const db = useDb();
  const siguientes = v.serieId ? (db.vencimientos ?? []).filter((x) => x.serieId === v.serieId && x.estado === "PENDIENTE" && x.fecha >= v.fecha).length : 1;
  const [cargando, setCargando] = React.useState(false);
  const eliminar = async (serie: boolean) => {
    setCargando(true);
    const r = await medir("eliminarVencimiento", {}, () => useStore.getState().eliminarVencimiento(v.id, serie));
    setCargando(false);
    if (!r.ok) return toast.error(r.error);
    toast.success(serie ? `Eliminados ${siguientes} vencimientos` : "Vencimiento eliminado");
    onClose();
    onEliminado();
  };
  return (
    <Dialog open onOpenChange={(x) => !x && onClose()}>
      <DialogContent size="sm" title="Eliminar vencimiento" description={`${v.concepto} · ${formatDate(v.fecha)} · ${formatMoney(v.importe)}`} footer={<><Impacto accion="eliminarVencimiento" /><Button variant="secondary" onClick={onClose}>Cancelar</Button>{siguientes > 1 && <Button variant="secondary" loading={cargando} onClick={() => eliminar(true)}>Este y los {siguientes - 1} siguientes</Button>}<Button variant="danger" loading={cargando} onClick={() => eliminar(false)}>Solo este</Button></>}>
        <p className="text-[13px] text-muted">Sale del calendario. No cambia ningún saldo porque todavía no se pagó.</p>
      </DialogContent>
    </Dialog>
  );
}
