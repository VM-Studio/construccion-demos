"use client";
/**
 * Tesorería: todos los bancos y billeteras y las dos cajas chicas (pesos y dólares) en un lugar.
 * Saldo de cada banco, lo que falta debitar (cheques y eCheqs propios), saldo esperado, lo que
 * debería haber en cada caja y lo cobrado / pagado por razón social. Cada movimiento lleva al
 * documento que lo originó (recibo → venta, orden de pago → compra).
 */
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeftRight, Ban, FileSpreadsheet, Landmark, Minus, Pencil, Plus, Wallet } from "lucide-react";
import { useStore } from "@/store";
import { useDb, usePuede } from "@/store/selectors";
import type { Banco, EstadoInicial } from "@/domain/types";
import { movimientosConSaldoBanco, movimientosDeBanco, porRazonSocial, resumenBancos, resumenTesoreria, type MovBanco } from "@/domain/tesoreria";
import { saldoCaja } from "@/domain/caja";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, type Column } from "@/components/shared/data-table";
import { DateRangePicker } from "@/components/shared/filter-bar";
import { KpiCard } from "@/components/shared/kpi-card";
import { EmptyState } from "@/components/shared/empty-state";
import { FiltroRazonSocial, SelectorRazonSocial, coincideRazonSocial, nombreRazonSocial } from "@/components/shared/multiempresa";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, NumberInput, DateInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Segmented } from "@/components/ui/tabs";
import { FormField } from "@/components/ui/form-field";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Impacto, medir } from "@/capacitacion";
import { formatDate, formatMoney } from "@/lib/format";
import { formatUSD } from "@/lib/tipo-cambio";
import { PRESETS_LISTADO, diaLocal, periodoDesdePreset, type Periodo } from "@/lib/periodos";
import { cn } from "@/lib/utils";

export const deInput = (v: string) => {
  const [y, m, d] = v.split("-").map(Number);
  const n = new Date();
  return new Date(y, m - 1, d, n.getHours(), n.getMinutes()).toISOString();
};

export const CATEGORIAS_BANCO = ["Impuesto a los débitos y créditos", "Comisiones bancarias", "IVA bancario", "Percepciones y retenciones", "Impuesto de sellos", "Intereses", "Gastos bancarios", "Ingreso sin identificar", "Aporte de socios", "Retiro de socios", "Sueldos", "Servicios", "Otros"];

export const ORIGEN_LABEL: Record<MovBanco["origen"], string> = { RECIBO: "Cobro", ORDEN_PAGO: "Pago", CHEQUE: "Cheque depositado", MANUAL: "Manual", CONCILIACION: "Conciliación", PRESTAMO: "Préstamo", VENCIMIENTO: "Vencimiento pagado" };

/** Link al documento que originó el movimiento (el recibo lleva a la venta que pagó). */
export function origenMovimiento(db: Pick<EstadoInicial, "cobranzas" | "comprobantes">, m: MovBanco): { href: string; texto: string }[] {
  if (m.origen === "RECIBO") {
    const rec = db.cobranzas.find((r) => r.id === m.referenciaId);
    const np = rec?.imputaciones.map((i) => db.comprobantes.find((c) => c.id === i.comprobanteId)?.notaPedidoId).find(Boolean);
    return [{ href: `/ventas/recibos?id=${m.referenciaId}`, texto: rec?.numero ?? "Recibo" }, ...(np ? [{ href: `/ventas/notas-pedido/${np}`, texto: "Venta" }] : [])];
  }
  if (m.origen === "ORDEN_PAGO") return [{ href: `/compras/ordenes-pago?id=${m.referenciaId}`, texto: "Orden de pago" }];
  if (m.origen === "CHEQUE") return [{ href: "/cuentas-corrientes/cheques", texto: "Cartera de cheques" }];
  if (m.origen === "CONCILIACION") return [{ href: `/tesoreria/conciliacion?id=${m.referenciaId}`, texto: "Conciliación" }];
  if (m.origen === "PRESTAMO") return [{ href: `/tesoreria/prestamos?id=${m.referenciaId}`, texto: "Préstamo" }];
  if (m.origen === "VENCIMIENTO") return [{ href: `/tesoreria/vencimientos?id=${m.referenciaId}`, texto: "Calendario de vencimientos" }];
  return [];
}

function useMovimientosBanco(bancoId?: string) {
  const db = useDb();
  return React.useMemo(
    () => movimientosDeBanco({ cobranzas: db.cobranzas, pagosProveedores: db.pagosProveedores, cheques: db.cheques, movimientosBanco: db.movimientosBanco ?? [], clientes: db.clientes, proveedores: db.proveedores, prestamos: db.prestamos ?? [] }, bancoId),
    [db.cobranzas, db.pagosProveedores, db.cheques, db.movimientosBanco, db.clientes, db.proveedores, db.prestamos, bancoId],
  );
}

// ───────────────────────── Resumen ─────────────────────────

export function TesoreriaView() {
  const db = useDb();
  const puedeOperar = usePuede("caja.operar");
  const puedeConciliar = usePuede("caja.administrar");
  const [periodo, setPeriodo] = React.useState<Periodo>(() => periodoDesdePreset("30D"));
  const [razon, setRazon] = React.useState("");
  const [dialogo, setDialogo] = React.useState<"INGRESO" | "EGRESO" | "TRANSFERENCIA" | null>(null);
  const [saldoDe, setSaldoDe] = React.useState<Banco | null>(null);
  const movs = useMovimientosBanco();
  const bancos = React.useMemo(() => [...(db.bancos ?? [])].filter((b) => b.activo || movs.some((m) => m.bancoId === b.id)).sort((a, b) => a.orden - b.orden), [db.bancos, movs]);
  const movsFiltrados = React.useMemo(() => movs.filter((m) => coincideRazonSocial(razon, m.razonSocialId)), [movs, razon]);
  const resumen = resumenBancos(bancos, razon ? movsFiltrados : movs, periodo.desde, periodo.hasta);
  const total = resumenTesoreria(resumen, db.cajas, db.movimientosCaja, db.cheques);
  const cajas = db.cajas.filter((c) => c.activa).sort((a, b) => a.orden - b.orden);
  const porRS = porRazonSocial(db, periodo.desde, periodo.hasta);
  const razones = [...(db.razonesSociales ?? [])].sort((a, b) => a.orden - b.orden);

  return (
    <>
      <PageHeader
        titulo="Tesorería"
        descripcion="Saldo de cada banco y billetera, cajas chicas en pesos y en dólares y lo que se espera tener."
        acciones={
          <>
            {puedeConciliar && bancos.length > 0 && <Link href="/tesoreria/conciliacion?nueva=1"><Button variant="secondary"><FileSpreadsheet /> Conciliar extracto</Button></Link>}
            {puedeOperar && bancos.length > 0 && <Button variant="secondary" onClick={() => setDialogo("TRANSFERENCIA")}><ArrowLeftRight /> Transferir / depositar</Button>}
            {puedeOperar && bancos.length > 0 && <Button onClick={() => setDialogo("EGRESO")}><Plus /> Movimiento de banco</Button>}
          </>
        }
      />
      {bancos.length === 0 ? (
        <EmptyState icono={Landmark} titulo="Todavía no hay bancos cargados" descripcion="Cargá los bancos y billeteras (Galicia, Provincia, Santander, Mercado Pago…) con su saldo inicial: después cada cobro y pago se elige a qué banco entra o de cuál sale." accion={<Link href="/configuracion?tab=empresas"><Button size="sm"><Plus /> Cargar bancos</Button></Link>} />
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
            <KpiCard label="En bancos" valor={formatMoney(total.bancos, { compact: true })} acento subtexto={[total.aDebitar ? `${formatMoney(total.aDebitar, { compact: true })} a debitar` : "", total.aAcreditar ? `${formatMoney(total.aAcreditar, { compact: true })} a acreditar` : ""].filter(Boolean).join(" · ") || "Sin cheques propios a debitar"} />
            <KpiCard label="Cajas en pesos" valor={formatMoney(total.cajasPesos, { compact: true })} />
            <KpiCard label="Cajas en dólares" valor={formatUSD(total.cajasDolares)} />
            <KpiCard label="Cheques en cartera" valor={formatMoney(total.cartera, { compact: true })} subtexto={<Link href="/cuentas-corrientes/cheques" className="underline underline-offset-2">Ver cartera</Link>} />
            <KpiCard label="Disponible esperado (pesos)" valor={formatMoney(total.esperado, { compact: true })} subtexto="Bancos − a debitar + a acreditar + cajas + cartera" />
          </div>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <DateRangePicker value={periodo} onChange={setPeriodo} presets={PRESETS_LISTADO} />
            <FiltroRazonSocial value={razon} onChange={setRazon} />
          </div>
          <Card className="mb-4">
            <CardHeader><CardTitle>Bancos y billeteras</CardTitle></CardHeader>
            <CardContent className="overflow-x-auto pt-0">
              <table className="w-full min-w-[720px] text-table">
                <thead>
                  <tr className="text-[12px] text-muted">
                    <th className="h-9 px-3 text-left font-medium">Banco</th>
                    <th className="h-9 px-3 text-right font-medium">Ingresos del período</th>
                    <th className="h-9 px-3 text-right font-medium">Egresos del período</th>
                    <th className="h-9 px-3 text-right font-medium">Saldo</th>
                    <th className="h-9 px-3 text-right font-medium">A debitar / acreditar</th>
                    <th className="h-9 px-3 text-right font-medium">Saldo esperado</th>
                  </tr>
                </thead>
                <tbody>
                  {resumen.map((r) => (
                    <tr key={r.banco.id} className="border-t border-border hover:bg-subtle">
                      <td className="px-3 py-2">
                        <Link href={`/tesoreria/movimientos?banco=${r.banco.id}`} className="font-medium hover:underline">{r.banco.nombre}</Link>
                        {!r.banco.activo && <Badge className="ml-2" variant="neutral">De baja</Badge>}
                        {r.banco.descripcion && <span className="block text-[11px] text-muted">{r.banco.descripcion}</span>}
                      </td>
                      <td className="px-3 py-2 text-right tnum text-success">{formatMoney(r.ingresosPeriodo, { decimals: false })}</td>
                      <td className="px-3 py-2 text-right tnum">{formatMoney(r.egresosPeriodo, { decimals: false })}</td>
                      <td className={cn("whitespace-nowrap px-3 py-2 text-right font-semibold tnum", r.saldo < 0 && "text-danger")}>
                        {formatMoney(r.saldo)}
                        {puedeConciliar && !razon && <Button className="ml-1.5" size="sm" variant="ghost" aria-label={`Modificar el saldo de ${r.banco.nombre}`} onClick={() => setSaldoDe(r.banco)}><Pencil /> Modificar</Button>}
                      </td>
                      <td className="px-3 py-2 text-right tnum text-muted">
                        {r.aDebitar ? <span className="block">− {formatMoney(r.aDebitar, { decimals: false })}</span> : r.aAcreditar ? null : "—"}
                        {r.aAcreditar ? <span className="block">{r.aAcreditar > 0 ? "+" : "−"} {formatMoney(Math.abs(r.aAcreditar), { decimals: false })}</span> : null}
                      </td>
                      <td className={cn("px-3 py-2 text-right font-medium tnum", r.esperado < 0 && "text-danger")}>{formatMoney(r.esperado)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-border-strong font-semibold">
                    <td className="px-3 py-2">Total</td>
                    <td className="px-3 py-2 text-right tnum">{formatMoney(resumen.reduce((a, r) => a + r.ingresosPeriodo, 0), { decimals: false })}</td>
                    <td className="px-3 py-2 text-right tnum">{formatMoney(resumen.reduce((a, r) => a + r.egresosPeriodo, 0), { decimals: false })}</td>
                    <td className="px-3 py-2 text-right tnum">{formatMoney(resumen.reduce((a, r) => a + r.saldo, 0))}</td>
                    <td className="px-3 py-2 text-right tnum">{formatMoney(resumen.reduce((a, r) => a + r.aAcreditar - r.aDebitar, 0), { decimals: false })}</td>
                    <td className="px-3 py-2 text-right tnum">{formatMoney(resumen.reduce((a, r) => a + r.esperado, 0))}</td>
                  </tr>
                </tfoot>
              </table>
              {razon && <p className="mt-2 text-[12px] text-muted">Con una razón social elegida, el saldo muestra el inicial del banco más solo los movimientos de esa razón social.</p>}
            </CardContent>
          </Card>
        </>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Cajas chicas</CardTitle><Link href="/caja" className="text-[13px] underline underline-offset-2">Ir a Caja chica</Link></CardHeader>
          <CardContent className="pt-0">
            <ul className="divide-y divide-border rounded-control border border-border">
              {cajas.map((c) => (
                <li key={c.id} className="flex items-center gap-3 px-3 py-2 text-[13px]">
                  <Wallet className="size-4 text-muted" />
                  <Link href="/caja" className="flex-1 font-medium hover:underline">{c.nombre}</Link>
                  {c.moneda !== "USD" && <span className="tnum font-semibold">{formatMoney(saldoCaja(c.id, "ARS", db.movimientosCaja))}</span>}
                  {c.moneda !== "ARS" && (c.moneda === "USD" || saldoCaja(c.id, "USD", db.movimientosCaja) !== 0) && <span className={cn("tnum", c.moneda === "USD" ? "font-semibold" : "text-muted")}>{formatUSD(saldoCaja(c.id, "USD", db.movimientosCaja))}</span>}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[12px] text-muted">Es lo que debería haber en cada cajón según el sistema: contalo con un arqueo en Caja chica.</p>
          </CardContent>
        </Card>
        {razones.length > 0 && (
          <Card>
            <CardHeader><CardTitle>Por razón social · {formatDate(periodo.desde)} al {formatDate(periodo.hasta)}</CardTitle></CardHeader>
            <CardContent className="pt-0">
              <table className="w-full text-table">
                <thead>
                  <tr className="text-[12px] text-muted">
                    <th className="h-8 px-3 text-left font-medium">Razón social</th>
                    <th className="h-8 px-3 text-right font-medium">Cobrado</th>
                    <th className="h-8 px-3 text-right font-medium">Pagado</th>
                    <th className="h-8 px-3 text-right font-medium">Neto</th>
                  </tr>
                </thead>
                <tbody>
                  {[...razones.map((r) => ({ id: r.id, nombre: r.nombre })), { id: "", nombre: "Sin razón social" }].map((r) => {
                    const x = porRS.get(r.id) ?? { cobrado: 0, pagado: 0 };
                    if (!r.id && !x.cobrado && !x.pagado) return null;
                    return (
                      <tr key={r.id || "sin"} className="border-t border-border">
                        <td className={cn("px-3 py-1.5", !r.id && "text-muted")}>{r.nombre}</td>
                        <td className="px-3 py-1.5 text-right tnum text-success">{formatMoney(x.cobrado, { decimals: false })}</td>
                        <td className="px-3 py-1.5 text-right tnum">{formatMoney(x.pagado, { decimals: false })}</td>
                        <td className="px-3 py-1.5 text-right font-medium tnum">{formatMoney(x.cobrado - x.pagado, { decimals: false })}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="mt-2 text-[12px] text-muted">Recibos y órdenes de pago del período (todos los medios), según la razón social elegida en cada uno.</p>
            </CardContent>
          </Card>
        )}
      </div>

      {(dialogo === "INGRESO" || dialogo === "EGRESO") && <MovimientoBancoDialog tipo={dialogo} onClose={() => setDialogo(null)} />}
      {dialogo === "TRANSFERENCIA" && <TransferenciaDialog onClose={() => setDialogo(null)} />}
      {saldoDe && <SaldoBancoDialog banco={saldoDe} saldo={resumenBancos([saldoDe], movs)[0].saldo} onClose={() => setSaldoDe(null)} />}
    </>
  );
}

// ───────────────────────── Movimientos de un banco ─────────────────────────

export function MovimientosBancoView() {
  const db = useDb();
  const params = useSearchParams();
  const router = useRouter();
  const puedeOperar = usePuede("caja.operar");
  const bancos = [...(db.bancos ?? [])].sort((a, b) => a.orden - b.orden);
  const bancoId = params.get("banco") ?? bancos[0]?.id ?? "";
  const banco = bancos.find((b) => b.id === bancoId);
  const [periodo, setPeriodo] = React.useState<Periodo>(() => periodoDesdePreset("30D"));
  const [razon, setRazon] = React.useState("");
  const [dialogo, setDialogo] = React.useState<"INGRESO" | "EGRESO" | "TRANSFERENCIA" | null>(null);
  const [anular, setAnular] = React.useState<MovBanco | null>(null);
  const [modificarSaldo, setModificarSaldo] = React.useState(false);
  const puedeAjustar = usePuede("caja.administrar");
  const movs = useMovimientosBanco(bancoId || undefined);
  const conSaldo = React.useMemo(() => (banco ? movimientosConSaldoBanco(banco, movs) : []), [banco, movs]);
  const filas = conSaldo.filter((m) => (m.aDebitar || m.futuro || (m.fecha >= periodo.desde && m.fecha <= periodo.hasta)) && coincideRazonSocial(razon, m.razonSocialId)).reverse();
  const ing = filas.filter((m) => m.signo === 1 && !m.aDebitar && !m.futuro).reduce((a, m) => a + m.importe, 0);
  const egr = filas.filter((m) => m.signo === -1 && !m.aDebitar && !m.futuro).reduce((a, m) => a + m.importe, 0);
  const res = banco ? resumenBancos([banco], movs)[0] : undefined;
  const hayRazones = (db.razonesSociales ?? []).length > 0;

  const columnas: Column<(typeof filas)[number]>[] = [
    { key: "f", header: "Fecha", cell: (m) => <span className="whitespace-nowrap text-muted">{formatDate(m.fecha)}</span> },
    {
      key: "c",
      header: "Concepto",
      cell: (m) => (
        <span className="block min-w-[220px]">
          {m.concepto}
          {m.aDebitar && <Badge className="ml-2" variant="warning">A debitar</Badge>}
          {m.futuro && <Badge className="ml-2" variant="neutral">{m.signo === 1 ? "A acreditar" : "Con fecha futura"}</Badge>}
          <span className="block text-[11px] text-muted">
            {ORIGEN_LABEL[m.origen]}
            {m.categoria ? ` · ${m.categoria}` : ""}
            {origenMovimiento(db, m).map((o) => (
              <React.Fragment key={o.href}>
                {" · "}
                <Link href={o.href} className="underline underline-offset-2" onClick={(e) => e.stopPropagation()}>{o.texto}</Link>
              </React.Fragment>
            ))}
          </span>
        </span>
      ),
    },
    ...(hayRazones ? [{ key: "rs", header: "Razón social", hideOnMobile: true, cell: (m: (typeof filas)[number]) => <span className="text-[12px] text-muted">{nombreRazonSocial(db, m.razonSocialId) ?? "—"}</span> }] : []),
    { key: "i", header: "Ingreso", align: "right", cell: (m) => (m.signo === 1 ? <span className="tnum text-success">{formatMoney(m.importe)}</span> : null) },
    { key: "e", header: "Egreso", align: "right", cell: (m) => (m.signo === -1 ? <span className={cn("tnum", m.aDebitar && "text-muted")}>{formatMoney(m.importe)}</span> : null) },
    { key: "s", header: "Saldo", align: "right", cell: (m) => (m.saldo === null ? <span className="text-disabled">—</span> : <span className="font-medium tnum">{formatMoney(m.saldo)}</span>) },
    { key: "a", header: "", align: "right", cell: (m) => (puedeOperar && m.manualId && (m.origen === "MANUAL" || m.origen === "CONCILIACION") ? <Button size="icon-sm" variant="ghost" aria-label="Anular movimiento" onClick={(e) => { e.stopPropagation(); setAnular(m); }}><Ban className="text-muted" /></Button> : null) },
  ];

  return (
    <>
      <PageHeader
        titulo={banco ? `Movimientos · ${banco.nombre}` : "Movimientos de bancos"}
        descripcion="Cobros y pagos con ese banco, cheques depositados y movimientos cargados a mano, con el saldo corrido."
        acciones={
          puedeOperar && banco && (
            <>
              {puedeAjustar && <Button variant="secondary" onClick={() => setModificarSaldo(true)}><Pencil /> Modificar saldo</Button>}
              <Button variant="secondary" onClick={() => setDialogo("TRANSFERENCIA")}><ArrowLeftRight /> Transferir / depositar</Button>
              <Button variant="secondary" onClick={() => setDialogo("INGRESO")}><Plus /> Ingreso</Button>
              <Button onClick={() => setDialogo("EGRESO")}><Minus /> Egreso</Button>
            </>
          )
        }
      />
      {!banco ? (
        <EmptyState icono={Landmark} titulo="Todavía no hay bancos cargados" accion={<Link href="/configuracion?tab=empresas"><Button size="sm"><Plus /> Cargar bancos</Button></Link>} />
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard label="Saldo" valor={formatMoney(res?.saldo ?? 0)} acento subtexto={banco.saldoInicial ? `Inicial ${formatMoney(banco.saldoInicial, { compact: true })}${banco.saldoInicialFecha ? ` al ${formatDate(banco.saldoInicialFecha)}` : ""}` : undefined} />
            <KpiCard label="A debitar" valor={formatMoney(res?.aDebitar ?? 0, { compact: true })} subtexto="Cheques y eCheqs propios" />
            <KpiCard label="Saldo esperado" valor={formatMoney(res?.esperado ?? 0)} subtexto={res?.aAcreditar ? `Incluye ${formatMoney(res.aAcreditar, { compact: true })} a acreditar` : undefined} />
            <KpiCard label="Neto del período" valor={formatMoney(ing - egr, { compact: true })} subtexto={`+${formatMoney(ing, { compact: true })} / −${formatMoney(egr, { compact: true })}`} />
          </div>
          <DataTable
            rows={filas}
            columns={columnas}
            getRowId={(m) => m.clave}
            searchText={(m) => `${m.concepto} ${m.categoria ?? ""}`}
            empty={{ icono: Landmark, titulo: "Sin movimientos en el período" }}
            filters={
              <>
                <div className="w-[200px]"><Select size="sm" aria-label="Banco" value={bancoId} onValueChange={(v) => router.replace(`/tesoreria/movimientos?banco=${v}`)} options={bancos.map((b) => ({ value: b.id, label: b.nombre }))} /></div>
                <DateRangePicker value={periodo} onChange={setPeriodo} presets={PRESETS_LISTADO} />
                <FiltroRazonSocial value={razon} onChange={setRazon} />
              </>
            }
          />
        </>
      )}
      {(dialogo === "INGRESO" || dialogo === "EGRESO") && <MovimientoBancoDialog tipo={dialogo} bancoId={bancoId} onClose={() => setDialogo(null)} />}
      {dialogo === "TRANSFERENCIA" && <TransferenciaDialog bancoId={bancoId} onClose={() => setDialogo(null)} />}
      {modificarSaldo && banco && <SaldoBancoDialog banco={banco} saldo={res?.saldo ?? 0} onClose={() => setModificarSaldo(false)} />}
      {anular && <AnularMovimientoDialog mov={anular} onClose={() => setAnular(null)} />}
    </>
  );
}

// ───────────────────────── Diálogos ─────────────────────────

/** Modificar el saldo de un banco: se escribe lo que hay de verdad y el sistema calcula la diferencia. */
function SaldoBancoDialog({ banco, saldo, onClose }: { banco: Banco; saldo: number; onClose: () => void }) {
  const [nuevo, setNuevo] = React.useState(saldo);
  // Sin saldo inicial cargado, lo que falta es justamente eso; si ya lo tiene, un ajuste deja constancia.
  const [modo, setModo] = React.useState<"INICIAL" | "AJUSTE">(banco.saldoInicial ? "AJUSTE" : "INICIAL");
  const [motivo, setMotivo] = React.useState("");
  const [cargando, setCargando] = React.useState(false);
  const dif = Math.round((nuevo - saldo) * 100) / 100;
  const guardar = async () => {
    setCargando(true);
    const r = await medir("ajustarSaldoBanco", {}, () => useStore.getState().ajustarSaldoBanco(banco.id, { saldo: nuevo, modo, motivo: motivo.trim() || undefined }));
    setCargando(false);
    if (!r.ok) return toast.error(r.error);
    toast.success(`Saldo de ${banco.nombre}: ${formatMoney(r.data.saldo)}`);
    onClose();
  };
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        size="md"
        title={`Modificar el saldo de ${banco.nombre}`}
        description="Escribí lo que hay hoy en la cuenta: el saldo queda en ese importe."
        footer={<><Impacto accion="ajustarSaldoBanco" /><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button loading={cargando} disabled={Math.abs(dif) < 0.01} onClick={guardar}>Guardar saldo</Button></>}
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="text-[13px]"><span className="block text-muted">Saldo en el sistema</span><span className="text-[16px] font-semibold tnum">{formatMoney(saldo)}</span></div>
            <FormField label="Saldo real" htmlFor="sb-s"><NumberInput id="sb-s" value={nuevo} onValueChange={setNuevo} /></FormField>
          </div>
          <div className="space-y-1.5">
            <Segmented value={modo} onChange={setModo} options={[{ value: "INICIAL", label: "Corregir saldo inicial" }, { value: "AJUSTE", label: "Ajuste de hoy" }]} />
            <p className="text-[12px] text-muted">{modo === "INICIAL" ? "Para cargarlo por primera vez o si se cargó mal. No agrega movimientos." : "Deja un movimiento de hoy por la diferencia, que se puede anular."}</p>
          </div>
          <FormField label="Motivo (opcional)" htmlFor="sb-m"><Input id="sb-m" value={motivo} placeholder="Ej. según el extracto" onChange={(e) => setMotivo(e.target.value)} /></FormField>
          {Math.abs(dif) >= 0.01 && <p className="text-[13px]">Diferencia: <span className={cn("font-medium tnum", dif < 0 ? "text-danger" : "text-success")}>{dif > 0 ? "+ " : "− "}{formatMoney(Math.abs(dif))}</span></p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function MovimientoBancoDialog({ tipo: tipoInicial, bancoId, onClose }: { tipo: "INGRESO" | "EGRESO"; bancoId?: string; onClose: () => void }) {
  const db = useDb();
  const bancos = (db.bancos ?? []).filter((b) => b.activo).sort((a, b) => a.orden - b.orden);
  const [d, setD] = React.useState({ tipo: tipoInicial, bancoId: bancoId ?? bancos[0]?.id ?? "", fecha: diaLocal(new Date()), importe: 0, concepto: "", categoria: tipoInicial === "EGRESO" ? "Impuesto a los débitos y créditos" : "", razonSocialId: undefined as string | undefined });
  const [cargando, setCargando] = React.useState(false);
  const guardar = async () => {
    setCargando(true);
    const r = await medir("movimientoBanco", {}, () => useStore.getState().registrarMovimientoBanco({ bancoId: d.bancoId, fecha: deInput(d.fecha), tipo: d.tipo, importe: d.importe, concepto: d.concepto || d.categoria, categoria: d.categoria || undefined, razonSocialId: d.razonSocialId }));
    setCargando(false);
    if (!r.ok) return toast.error(r.error);
    toast.success("Movimiento registrado");
    onClose();
  };
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent size="md" title="Movimiento de banco" description="Gastos e impuestos bancarios, ingresos sin documento, aportes o retiros de socios." footer={<><Impacto accion="movimientoBanco" /><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button loading={cargando} disabled={!d.bancoId || d.importe <= 0} onClick={guardar}>Guardar</Button></>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Tipo" className="sm:col-span-2"><Segmented value={d.tipo} onChange={(v) => setD({ ...d, tipo: v })} options={[{ value: "EGRESO", label: "Sale del banco" }, { value: "INGRESO", label: "Entra al banco" }]} /></FormField>
          <FormField label="Banco"><Select aria-label="Banco" value={d.bancoId} onValueChange={(v) => setD({ ...d, bancoId: v })} options={bancos.map((b) => ({ value: b.id, label: b.nombre }))} /></FormField>
          <FormField label="Fecha" htmlFor="mb-f"><DateInput id="mb-f" value={d.fecha} onChange={(e) => setD({ ...d, fecha: e.target.value })} /></FormField>
          <FormField label="Importe" htmlFor="mb-i"><NumberInput id="mb-i" value={d.importe} min={0} onValueChange={(v) => setD({ ...d, importe: v })} /></FormField>
          <FormField label="Categoría"><Select aria-label="Categoría" value={d.categoria} onValueChange={(v) => setD({ ...d, categoria: v })} options={[{ value: "", label: "Sin categoría" }, ...CATEGORIAS_BANCO.map((c) => ({ value: c, label: c }))]} /></FormField>
          <FormField label="Concepto" className="sm:col-span-2" htmlFor="mb-c"><Input id="mb-c" value={d.concepto} placeholder={d.categoria || "Ej. Comisión mantenimiento de cuenta"} onChange={(e) => setD({ ...d, concepto: e.target.value })} /></FormField>
          <SelectorRazonSocial className="sm:col-span-2" value={d.razonSocialId} onChange={(v) => setD({ ...d, razonSocialId: v })} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function TransferenciaDialog({ bancoId, onClose }: { bancoId?: string; onClose: () => void }) {
  const db = useDb();
  const bancos = (db.bancos ?? []).filter((b) => b.activo).sort((a, b) => a.orden - b.orden);
  const cajas = db.cajas.filter((c) => c.activa && c.moneda !== "USD").sort((a, b) => a.orden - b.orden);
  const [d, setD] = React.useState({ tipo: "TRANSFERENCIA" as "TRANSFERENCIA" | "DEPOSITO" | "EXTRACCION", origen: bancoId ?? bancos[0]?.id ?? "", destino: bancos.find((b) => b.id !== (bancoId ?? bancos[0]?.id))?.id ?? "", cajaId: cajas[0]?.id ?? "", fecha: diaLocal(new Date()), importe: 0, concepto: "", razonSocialId: undefined as string | undefined });
  const [cargando, setCargando] = React.useState(false);
  const guardar = async () => {
    setCargando(true);
    const r = await medir("transferenciaTesoreria", {}, () =>
      useStore.getState().transferenciaTesoreria({
        tipo: d.tipo,
        fecha: deInput(d.fecha),
        importe: d.importe,
        origenBancoId: d.tipo === "DEPOSITO" ? undefined : d.origen,
        destinoBancoId: d.tipo === "EXTRACCION" ? undefined : d.tipo === "DEPOSITO" ? d.origen : d.destino,
        cajaId: d.tipo === "TRANSFERENCIA" ? undefined : d.cajaId,
        razonSocialId: d.razonSocialId,
        concepto: d.concepto || undefined,
      }),
    );
    setCargando(false);
    if (!r.ok) return toast.error(r.error);
    toast.success(d.tipo === "TRANSFERENCIA" ? "Transferencia registrada" : d.tipo === "DEPOSITO" ? "Depósito registrado" : "Extracción registrada");
    onClose();
  };
  const opcionesBanco = bancos.map((b) => ({ value: b.id, label: b.nombre }));
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent size="md" title="Mover plata" footer={<><Impacto accion="transferenciaTesoreria" /><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button loading={cargando} disabled={d.importe <= 0 || (d.tipo === "TRANSFERENCIA" && (!d.destino || d.destino === d.origen))} onClick={guardar}>Guardar</Button></>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Qué es" className="sm:col-span-2"><Segmented value={d.tipo} onChange={(v) => setD({ ...d, tipo: v })} options={[{ value: "TRANSFERENCIA", label: "Entre bancos" }, { value: "DEPOSITO", label: "Depósito de caja" }, { value: "EXTRACCION", label: "Extracción a caja" }]} /></FormField>
          {d.tipo === "TRANSFERENCIA" ? (
            <>
              <FormField label="Sale de"><Select aria-label="Banco de origen" value={d.origen} onValueChange={(v) => setD({ ...d, origen: v, destino: d.destino === v ? (bancos.find((b) => b.id !== v)?.id ?? "") : d.destino })} options={opcionesBanco} /></FormField>
              <FormField label="Entra a"><Select aria-label="Banco de destino" value={d.destino} onValueChange={(v) => setD({ ...d, destino: v })} options={opcionesBanco.filter((o) => o.value !== d.origen)} /></FormField>
            </>
          ) : (
            <>
              <FormField label={d.tipo === "DEPOSITO" ? "Sale de la caja" : "Sale del banco"}>{d.tipo === "DEPOSITO" ? <Select aria-label="Caja" value={d.cajaId} onValueChange={(v) => setD({ ...d, cajaId: v })} options={cajas.map((c) => ({ value: c.id, label: c.nombre }))} /> : <Select aria-label="Banco" value={d.origen} onValueChange={(v) => setD({ ...d, origen: v })} options={opcionesBanco} />}</FormField>
              <FormField label={d.tipo === "DEPOSITO" ? "Entra al banco" : "Entra a la caja"}>{d.tipo === "DEPOSITO" ? <Select aria-label="Banco" value={d.origen} onValueChange={(v) => setD({ ...d, origen: v })} options={opcionesBanco} /> : <Select aria-label="Caja" value={d.cajaId} onValueChange={(v) => setD({ ...d, cajaId: v })} options={cajas.map((c) => ({ value: c.id, label: c.nombre }))} />}</FormField>
            </>
          )}
          <FormField label="Fecha" htmlFor="tr-f"><DateInput id="tr-f" value={d.fecha} onChange={(e) => setD({ ...d, fecha: e.target.value })} /></FormField>
          <FormField label="Importe" htmlFor="tr-i"><NumberInput id="tr-i" value={d.importe} min={0} onValueChange={(v) => setD({ ...d, importe: v })} /></FormField>
          <FormField label="Observación" className="sm:col-span-2" htmlFor="tr-c"><Input id="tr-c" value={d.concepto} onChange={(e) => setD({ ...d, concepto: e.target.value })} /></FormField>
          <SelectorRazonSocial className="sm:col-span-2" value={d.razonSocialId} onChange={(v) => setD({ ...d, razonSocialId: v })} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AnularMovimientoDialog({ mov, onClose }: { mov: MovBanco; onClose: () => void }) {
  const [motivo, setMotivo] = React.useState("");
  const [cargando, setCargando] = React.useState(false);
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        size="sm"
        title="Anular movimiento"
        description={`${mov.concepto} · ${formatMoney(mov.importe)}`}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>Volver</Button>
            <Button
              variant="danger"
              loading={cargando}
              onClick={async () => {
                setCargando(true);
                const r = await medir("anularMovimientoBanco", {}, () => useStore.getState().anularMovimientoBanco(mov.manualId!, motivo));
                setCargando(false);
                if (!r.ok) return toast.error(r.error);
                toast.success("Movimiento anulado");
                onClose();
              }}
            >
              Anular
            </Button>
          </>
        }
      >
        <FormField label="Motivo (opcional)" htmlFor="am-m"><Input id="am-m" value={motivo} onChange={(e) => setMotivo(e.target.value)} /></FormField>
        <p className="mt-2 text-[12px] text-muted">Si es una transferencia, un depósito o una extracción, se anula también la otra parte (el otro banco o la caja).</p>
      </DialogContent>
    </Dialog>
  );
}
