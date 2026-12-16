"use client";
/**
 * Lista de pagos (lo que debemos) y lista de cobros (lo que nos deben). Se arman solas con lo que
 * está en el sistema; marcar pagado / cobrado pide la fecha y la cuenta (banco, o efectivo en pesos
 * o dólares) y registra en el servidor el documento de siempre: orden de pago, recibo, pago del
 * vencimiento o depósito del cheque. Todo se puede deshacer desde «Pagados» / «Cobrados».
 */
import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowDownLeft, ArrowUpRight, CalendarClock, Check, Download, ExternalLink, Info, Undo2 } from "lucide-react";
import { useStore } from "@/store";
import { useDb, usePuede } from "@/store/selectors";
import type { EstadoInicial, Moneda } from "@/domain/types";
import { PLAZO_LABEL, TIPO_COBRO_LABEL, TIPO_PAGO_LABEL, listaCobros, listaPagos, totalesPorPlazo, type CobroHecho, type CobroPendiente, type Destino, type PagoHecho, type PagoPendiente, type Plazo } from "@/domain/listas";
import { saldoCaja } from "@/domain/caja";
import { PageHeader } from "@/components/shared/page-header";
import { KpiCard } from "@/components/shared/kpi-card";
import { DataTable, type Column } from "@/components/shared/data-table";
import { DateRangePicker } from "@/components/shared/filter-bar";
import { FiltroRazonSocial, coincideRazonSocial, nombreBanco } from "@/components/shared/multiempresa";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, NumberInput, DateInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Segmented } from "@/components/ui/tabs";
import { FormField } from "@/components/ui/form-field";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Impacto, medir } from "@/capacitacion";
import { formatDate, formatMoney } from "@/lib/format";
import { formatUSD, useTipoCambio } from "@/lib/tipo-cambio";
import { PRESETS_LISTADO, diaLocal, periodoDesdePreset, type Periodo } from "@/lib/periodos";
import { deInput } from "./tesoreria-view";

type Modo = "PAGO" | "COBRO";
type Cuenta = "BANCO" | "ARS" | "USD";

const r2 = (n: number) => Math.round(n * 100) / 100;

function datosListas(db: EstadoInicial) {
  return {
    pagosProveedores: db.pagosProveedores,
    proveedores: db.proveedores,
    comprobantes: db.comprobantes,
    cheques: db.cheques,
    prestamos: db.prestamos ?? [],
    vencimientos: db.vencimientos ?? [],
    bancos: db.bancos ?? [],
    cajas: db.cajas,
    clientes: db.clientes,
    cobranzas: db.cobranzas,
    movimientosBanco: db.movimientosBanco ?? [],
  };
}

/** Hoy (cambia solo al cambiar el día, para no recalcular en cada render). */
function useHoy() {
  const dia = diaLocal(new Date());
  return React.useMemo(() => new Date().toISOString(), [dia]); // eslint-disable-line react-hooks/exhaustive-deps
}

function PlazoBadge({ plazo, dias, diferido }: { plazo: Plazo; dias: number; diferido?: boolean }) {
  if (diferido) return <Badge variant="info">Al cobro en {dias} {dias === 1 ? "día" : "días"}</Badge>;
  if (plazo === "VENCIDO") return <Badge variant="danger">Vencido · {-dias} {dias === -1 ? "día" : "días"}</Badge>;
  if (plazo === "HOY") return <Badge variant="warning">Vence hoy</Badge>;
  if (plazo === "SEMANA") return <Badge variant="accent">En {dias} {dias === 1 ? "día" : "días"}</Badge>;
  return <Badge variant="neutral">En {dias} días</Badge>;
}

function Destinos({ destinos }: { destinos: Destino[] }) {
  return (
    <span className="block min-w-[150px] text-[12px] leading-5">
      {destinos.map((d, i) => (
        <span key={i} className="block whitespace-nowrap">
          {d.cuenta}
          {destinos.length > 1 && <span className="text-muted"> · {d.moneda === "USD" && d.importeME ? formatUSD(d.importeME) : formatMoney(d.importe, { decimals: false })}</span>}
          {destinos.length === 1 && d.moneda === "USD" && d.importeME ? <span className="text-muted"> · {formatUSD(d.importeME)}</span> : null}
        </span>
      ))}
    </span>
  );
}

// ───────────────────────── Vista común ─────────────────────────

interface FilaPendiente {
  clave: string;
  tipo: string;
  tipoLabel: string;
  fecha: string;
  plazo: Plazo;
  dias: number;
  concepto: string;
  detalle: string;
  importe: number;
  total: number;
  razonSocialId?: string;
  bancoId?: string;
  medio?: string;
  automatico: boolean;
  diferido?: boolean;
  href: string;
  /** Lo que se manda al servidor. */
  item?: { tipo: string; id: string };
  efectivo?: boolean;
}

interface FilaHecha {
  clave: string;
  tipoLabel: string;
  fecha: string;
  concepto: string;
  detalle: string;
  importe: number;
  destinos: Destino[];
  razonSocialId?: string;
  href: string;
  deshacer?: { tipo: "ORDEN_PAGO" | "VENCIMIENTO" | "RECIBO" | "CHEQUE"; id: string; nombre: string };
}

function ListaView({ modo, pendientes, hechos, tipos }: { modo: Modo; pendientes: FilaPendiente[]; hechos: FilaHecha[]; tipos: { value: string; label: string }[] }) {
  const db = useDb();
  const pago = modo === "PAGO";
  const puedeCtacte = usePuede(pago ? "ctacte.pagar" : "ctacte.cobrar");
  const puedeCaja = usePuede("caja.operar");
  const puedeMarcar = puedeCtacte || (pago && puedeCaja);
  /** Facturas, recibos, OP y cheques: cuenta corriente; pagos programados: caja. */
  const puedeFila = (tipo?: string) => (tipo === "PROGRAMADO" || tipo === "VENCIMIENTO" ? puedeCaja : puedeCtacte);
  const [vista, setVista] = React.useState<"PENDIENTES" | "HECHOS">("PENDIENTES");
  const [plazo, setPlazo] = React.useState<Plazo | "">("");
  const [tipo, setTipo] = React.useState("");
  const [razon, setRazon] = React.useState("");
  const [banco, setBanco] = React.useState("");
  const [seleccion, setSeleccion] = React.useState<Set<string>>(new Set());
  const [marcar, setMarcar] = React.useState<FilaPendiente[] | null>(null);
  const [deshacer, setDeshacer] = React.useState<FilaHecha | null>(null);
  const [periodo, setPeriodo] = React.useState<Periodo>(() => periodoDesdePreset("30D"));

  const filtrados = pendientes.filter((f) => (!plazo || f.plazo === plazo) && (!tipo || f.tipo === tipo) && coincideRazonSocial(razon, f.razonSocialId) && (!banco || f.bancoId === banco));
  const tot = totalesPorPlazo(pendientes.filter((f) => coincideRazonSocial(razon, f.razonSocialId)));
  const marcables = new Map(filtrados.filter((f) => !f.automatico && puedeFila(f.item?.tipo)).map((f) => [f.clave, f]));
  const elegidos = [...seleccion].map((k) => marcables.get(k)).filter(Boolean) as FilaPendiente[];
  const totalElegido = r2(elegidos.reduce((a, f) => a + f.importe, 0));
  const hechosFiltrados = hechos.filter((h) => h.fecha >= periodo.desde && h.fecha <= periodo.hasta && coincideRazonSocial(razon, h.razonSocialId) && (!banco || h.destinos.some((d) => d.bancoId === banco)));
  const bancos = (db.bancos ?? []).filter((b) => b.activo).sort((a, b) => a.orden - b.orden);

  const columnas: Column<FilaPendiente>[] = [
    { key: "f", header: pago ? "Vence" : "Vence / cobro", sortable: true, sortValue: (f) => f.fecha, cell: (f) => <span className="block whitespace-nowrap"><span className="tnum">{formatDate(f.fecha)}</span><span className="mt-0.5 block"><PlazoBadge plazo={f.plazo} dias={f.dias} diferido={f.diferido} /></span></span> },
    {
      key: "c",
      header: pago ? "A quién" : "Cliente",
      sortable: true,
      sortValue: (f) => f.concepto,
      cell: (f) => (
        <span className="block min-w-[200px]">
          <span className="font-medium">{f.concepto}</span>
          <span className="block text-[11px] text-muted">
            {f.tipoLabel} · <Link href={f.href} className="hover:underline" onClick={(e) => e.stopPropagation()}>{f.detalle || "ver"}</Link>
          </span>
        </span>
      ),
    },
    {
      key: "b",
      header: pago ? "Sale de" : "Entra a",
      hideOnMobile: true,
      cell: (f) => (f.automatico ? <span className="text-[12px]">{nombreBanco(db, f.bancoId) ?? "Banco"}<span className="block text-[11px] text-muted">Débito automático</span></span> : f.efectivo ? <span className="text-[12px]">Efectivo</span> : f.bancoId ? <span className="text-[12px]">{nombreBanco(db, f.bancoId)}<span className="block text-[11px] text-muted">sugerido</span></span> : <span className="text-[12px] text-muted">A elegir</span>),
    },
    { key: "i", header: pago ? "A pagar" : "A cobrar", align: "right", sortable: true, sortValue: (f) => f.importe, cell: (f) => <span className="block whitespace-nowrap"><span className="tnum font-medium">{formatMoney(f.importe)}</span>{f.total - f.importe > 0.009 && <span className="block text-[11px] text-muted">de {formatMoney(f.total, { decimals: false })}</span>}</span>, footer: <span className="tnum">{formatMoney(r2(filtrados.reduce((a, f) => a + f.importe, 0)))}</span> },
    {
      key: "a",
      header: "",
      align: "right",
      cell: (f) =>
        f.automatico ? (
          <span className="text-[11px] text-muted">Lo debita el banco</span>
        ) : puedeFila(f.item?.tipo) ? (
          <Button size="sm" variant="secondary" onClick={(e) => { e.stopPropagation(); setMarcar([f]); }}><Check /> {pago ? "Pagar" : f.tipo === "CHEQUE" || f.tipo === "ECHEQ" ? "Depositar" : "Cobrar"}</Button>
        ) : null,
    },
  ];

  const columnasHechas: Column<FilaHecha>[] = [
    { key: "f", header: "Fecha", sortable: true, sortValue: (h) => h.fecha, cell: (h) => <span className="tnum whitespace-nowrap text-muted">{formatDate(h.fecha)}</span> },
    { key: "c", header: pago ? "A quién" : "Cliente", sortable: true, sortValue: (h) => h.concepto, cell: (h) => <span className="block min-w-[200px]"><span className="font-medium">{h.concepto}</span><span className="block text-[11px] text-muted">{h.tipoLabel} · <Link href={h.href} className="hover:underline">{h.detalle}</Link></span></span> },
    { key: "d", header: pago ? "Salió de" : "Entró a", cell: (h) => <Destinos destinos={h.destinos} /> },
    { key: "i", header: "Importe", align: "right", sortable: true, sortValue: (h) => h.importe, cell: (h) => <span className="tnum font-medium">{formatMoney(h.importe)}</span>, footer: <span className="tnum">{formatMoney(r2(hechosFiltrados.reduce((a, h) => a + h.importe, 0)))}</span> },
    {
      key: "a",
      header: "",
      align: "right",
      cell: (h) => (
        <span className="flex justify-end gap-1">
          <Link href={h.href}><Button size="sm" variant="ghost" aria-label="Ver documento"><ExternalLink /></Button></Link>
          {h.deshacer && puedeFila(h.deshacer.tipo) && <Button size="sm" variant="ghost" onClick={() => setDeshacer(h)}><Undo2 /> Deshacer</Button>}
        </span>
      ),
    },
  ];

  const descargar = async () => {
    const { generarExcel } = await import("@/lib/pdf/excel");
    const pend = vista === "PENDIENTES";
    const blob = await generarExcel({
      hoja: pago ? "Pagos" : "Cobros",
      titulo: [pago ? (pend ? "Lista de pagos pendientes" : "Pagos hechos") : pend ? "Lista de cobros pendientes" : "Cobros hechos", formatDate(new Date().toISOString())],
      columnas: pend
        ? [{ titulo: "Vence", ancho: 12 }, { titulo: pago ? "A quién" : "Cliente", ancho: 36 }, { titulo: "Tipo", ancho: 24 }, { titulo: "Documento", ancho: 28 }, { titulo: "Estado", ancho: 16 }, { titulo: "Importe", dinero: true, ancho: 16 }]
        : [{ titulo: "Fecha", ancho: 12 }, { titulo: pago ? "A quién" : "Cliente", ancho: 36 }, { titulo: "Documento", ancho: 36 }, { titulo: "Cuenta", ancho: 30 }, { titulo: "Importe", dinero: true, ancho: 16 }],
      filas: pend
        ? filtrados.map((f) => [formatDate(f.fecha), f.concepto, f.tipoLabel, f.detalle, PLAZO_LABEL[f.plazo], f.importe])
        : hechosFiltrados.map((h) => [formatDate(h.fecha), h.concepto, h.detalle, h.destinos.map((d) => d.cuenta).join(" / "), h.importe]),
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${pago ? "lista-pagos" : "lista-cobros"}-${diaLocal(new Date())}.xlsx`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success("Planilla descargada");
  };

  const kpi = (p: Plazo | "", label: string, sub: string, valor: number) => (
    <KpiCard label={label} valor={formatMoney(valor, { decimals: false })} subtexto={sub} acento={plazo === p && vista === "PENDIENTES"} onClick={() => { setVista("PENDIENTES"); setPlazo(plazo === p ? "" : p); }} />
  );

  return (
    <>
      <PageHeader
        titulo={pago ? "Lista de pagos" : "Lista de cobros"}
        descripcion={
          pago
            ? "Todo lo que hay que pagar: facturas de proveedores, pagos programados, cheques propios y cuotas. Marcá cada pago con la fecha y la cuenta de la que salió y queda registrado en el banco o la caja."
            : "Todo lo que nos tienen que pagar: facturas y ventas en cuenta corriente, notas de débito y cheques a depositar. Marcá cada cobro con la fecha y la cuenta a la que entró y queda registrado en el banco o la caja."
        }
        acciones={
          <>
            <Button variant="secondary" onClick={descargar}><Download /> Excel</Button>
            <Link href={pago ? "/tesoreria/cobros" : "/tesoreria/pagos"}><Button variant="secondary">{pago ? <ArrowDownLeft /> : <ArrowUpRight />} {pago ? "Lista de cobros" : "Lista de pagos"}</Button></Link>
            {pago && <Link href="/tesoreria/vencimientos"><Button variant="secondary"><CalendarClock /> Calendario</Button></Link>}
          </>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpi("VENCIDO", "Vencido", `${tot.VENCIDO.cantidad} ${pago ? "pagos atrasados" : "cobros atrasados"}`, tot.VENCIDO.importe)}
        {kpi("HOY", "Vence hoy", `${tot.HOY.cantidad} ${tot.HOY.cantidad === 1 ? "ítem" : "ítems"}`, tot.HOY.importe)}
        {kpi("SEMANA", "Próximos 7 días", `${tot.SEMANA.cantidad} ${tot.SEMANA.cantidad === 1 ? "ítem" : "ítems"}`, tot.SEMANA.importe)}
        {kpi("", pago ? "Total a pagar" : "Total a cobrar", `${tot.TOTAL.cantidad} pendientes · ${formatMoney(tot.MAS_ADELANTE.importe, { decimals: false })} más adelante`, tot.TOTAL.importe)}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented value={vista} onChange={(v) => { setVista(v); setSeleccion(new Set()); }} options={[{ value: "PENDIENTES", label: `Pendientes (${pendientes.length})` }, { value: "HECHOS", label: pago ? "Pagados" : "Cobrados" }]} />
        {vista === "PENDIENTES" && elegidos.length > 0 && (
          <div className="ml-auto flex items-center gap-2 rounded-control border border-accent bg-accent-soft px-3 py-1.5 text-[13px]">
            <span>{elegidos.length} {elegidos.length === 1 ? "elegido" : "elegidos"} · <b className="tnum">{formatMoney(totalElegido)}</b></span>
            <Button size="sm" onClick={() => setMarcar(elegidos)}><Check /> {pago ? "Marcar pagados" : "Marcar cobrados"}</Button>
            <Button size="sm" variant="ghost" onClick={() => setSeleccion(new Set())}>Quitar</Button>
          </div>
        )}
      </div>
      {vista === "PENDIENTES" ? (
        <DataTable
          key="pendientes"
          rows={filtrados}
          columns={columnas}
          getRowId={(f) => f.clave}
          selectable={puedeMarcar}
          selected={seleccion}
          onSelectionChange={(s) => setSeleccion(new Set([...s].filter((k) => marcables.has(k))))}
          searchText={(f) => `${f.concepto} ${f.detalle} ${f.tipoLabel}`}
          searchPlaceholder={pago ? "Buscar proveedor, factura o concepto…" : "Buscar cliente, factura o cheque…"}
          showFooter
          pageSize={100}
          initialSort={{ key: "f", dir: "asc" }}
          rowClassName={(f) => (f.plazo === "VENCIDO" && !f.diferido ? "bg-danger-soft/40" : f.automatico ? "text-muted" : undefined)}
          empty={{ icono: Check, titulo: pago ? "No hay pagos pendientes" : "No hay cobros pendientes", descripcion: pago ? "Las facturas de proveedores, los pagos programados y los cheques propios aparecen acá solos." : "Las facturas en cuenta corriente y los cheques en cartera aparecen acá solos." }}
          filters={
            <>
              <div className="w-[150px]"><Select size="sm" aria-label="Plazo" value={plazo || "_"} onValueChange={(v) => setPlazo(v === "_" ? "" : (v as Plazo))} options={[{ value: "_", label: "Todos los plazos" }, ...(Object.keys(PLAZO_LABEL) as Plazo[]).map((p) => ({ value: p, label: PLAZO_LABEL[p] }))]} /></div>
              <div className="w-[190px]"><Select size="sm" aria-label="Tipo" value={tipo || "_"} onValueChange={(v) => setTipo(v === "_" ? "" : v)} options={[{ value: "_", label: "Todos los tipos" }, ...tipos]} /></div>
              {pago && <div className="w-[160px]"><Select size="sm" aria-label="Banco" value={banco || "_"} onValueChange={(v) => setBanco(v === "_" ? "" : v)} options={[{ value: "_", label: "Todos los bancos" }, ...bancos.map((b) => ({ value: b.id, label: b.nombre }))]} /></div>}
              <FiltroRazonSocial value={razon} onChange={setRazon} />
            </>
          }
        />
      ) : (
        <DataTable
          key="hechos"
          rows={hechosFiltrados}
          columns={columnasHechas}
          getRowId={(h) => h.clave}
          searchText={(h) => `${h.concepto} ${h.detalle} ${h.destinos.map((d) => d.cuenta).join(" ")}`}
          showFooter
          pageSize={100}
          initialSort={{ key: "f", dir: "desc" }}
          empty={{ titulo: pago ? "Sin pagos en el período" : "Sin cobros en el período", descripcion: "Probá con un período más largo." }}
          filters={
            <>
              <DateRangePicker value={periodo} onChange={setPeriodo} presets={PRESETS_LISTADO} />
              <div className="w-[160px]"><Select size="sm" aria-label="Banco" value={banco || "_"} onValueChange={(v) => setBanco(v === "_" ? "" : v)} options={[{ value: "_", label: "Todas las cuentas" }, ...bancos.map((b) => ({ value: b.id, label: b.nombre }))]} /></div>
              <FiltroRazonSocial value={razon} onChange={setRazon} />
            </>
          }
        />
      )}
      <p className="mt-2 flex items-start gap-1.5 text-[12px] text-muted">
        <Info className="mt-0.5 size-3.5 shrink-0" />
        {pago
          ? "Los cheques y eCheqs propios y las cuotas de préstamos los debita el banco solo el día que vencen: figuran para saber qué sale. Si el banco cobró algo distinto, comparalo en Conciliación bancaria."
          : "Si el banco se quedó una comisión o retención, cargala al cobrar: la factura se cancela completa y al banco entra lo que llegó. Para revisar diferencias con el extracto real usá Conciliación bancaria."}{" "}
        <Link href="/tesoreria/conciliacion" className="underline">Conciliación bancaria</Link>
      </p>
      {marcar && <MarcarDialog modo={modo} filas={marcar} onClose={() => setMarcar(null)} onListo={() => setSeleccion(new Set())} />}
      {deshacer?.deshacer && <DeshacerDialog fila={deshacer} onClose={() => setDeshacer(null)} />}
    </>
  );
}

// ───────────────────────── Marcar pagado / cobrado ─────────────────────────

function MarcarDialog({ modo, filas, onClose, onListo }: { modo: Modo; filas: FilaPendiente[]; onClose: () => void; onListo: () => void }) {
  const db = useDb();
  const pago = modo === "PAGO";
  const tc = useTipoCambio();
  const bancos = (db.bancos ?? []).filter((b) => b.activo).sort((a, b) => a.orden - b.orden);
  const hayCheques = filas.some((f) => f.tipo === "CHEQUE" || f.tipo === "ECHEQ");
  const sugerido = filas.find((f) => f.bancoId)?.bancoId;
  const todasEfectivo = filas.every((f) => f.efectivo);
  const [cuenta, setCuenta] = React.useState<Cuenta>(todasEfectivo && !hayCheques ? "ARS" : "BANCO");
  const [bancoId, setBancoId] = React.useState(sugerido && bancos.some((b) => b.id === sugerido) ? sugerido : (bancos[0]?.id ?? ""));
  const cajasDe = (m: Moneda) => db.cajas.filter((c) => c.activa && (!c.moneda || c.moneda === m)).sort((a, b) => a.orden - b.orden);
  const [cajaId, setCajaId] = React.useState("");
  const [fecha, setFecha] = React.useState(diaLocal(new Date()));
  const [importes, setImportes] = React.useState<Record<string, number>>(() => Object.fromEntries(filas.map((f) => [f.clave, f.importe])));
  const [comisiones, setComisiones] = React.useState<Record<string, number>>({});
  const [usd, setUsd] = React.useState(0);
  const [tipoCambio, setTipoCambio] = React.useState(0);
  const [referencia, setReferencia] = React.useState("");
  const [cargando, setCargando] = React.useState(false);

  const moneda: Moneda = cuenta === "USD" ? "USD" : "ARS";
  const cajas = cajasDe(moneda);
  const caja = cajas.find((c) => c.id === cajaId) ?? cajas[0];
  React.useEffect(() => {
    if (cuenta !== "BANCO" && !cajas.some((c) => c.id === cajaId)) setCajaId(cajas[0]?.id ?? "");
  }, [cuenta]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    if (!tipoCambio && tc.valor) setTipoCambio(tc.valor);
  }, [tc.valor, tipoCambio]);
  const total = r2(filas.reduce((a, f) => a + (importes[f.clave] ?? 0), 0));
  React.useEffect(() => {
    if (cuenta === "USD" && tipoCambio > 0 && !usd) setUsd(r2(total / tipoCambio));
  }, [cuenta, tipoCambio]); // eslint-disable-line react-hooks/exhaustive-deps
  const conComision = cuenta === "BANCO" && !pago && !hayCheques;
  const comisionDe = (f: FilaPendiente) => (conComision ? (comisiones[f.clave] ?? 0) : 0);
  const comision = r2(filas.reduce((a, f) => a + comisionDe(f), 0));
  // Dólares: si cubren lo elegido con menos de un centavo de dólar de diferencia, se cancela exacto.
  const pesosCalc = r2(usd * tipoCambio);
  const pesosUSD = Math.abs(pesosCalc - total) <= r2(tipoCambio * 0.01) + 0.005 ? total : pesosCalc;
  const saldoCajaSel = caja && cuenta !== "BANCO" ? saldoCaja(caja.id, moneda, db.movimientosCaja) : undefined;
  const sale = cuenta === "USD" ? usd : total;
  const sinFondos = pago && saldoCajaSel !== undefined && sale > saldoCajaSel + 0.009;
  const futura = fecha > diaLocal(new Date());
  const invalido = !(total > 0) || futura || (cuenta === "BANCO" ? !bancoId : !caja) || (cuenta === "USD" && !(usd > 0 && tipoCambio > 0)) || sinFondos || (pago && cuenta === "USD" && pesosUSD > total + 0.009) || filas.some((f) => !((importes[f.clave] ?? 0) > 0) || (importes[f.clave] ?? 0) > f.importe + 0.009 || comisionDe(f) >= (importes[f.clave] ?? 0));

  const guardar = async () => {
    setCargando(true);
    const destino = cuenta === "BANCO" ? { tipo: "BANCO" as const, bancoId } : { tipo: "EFECTIVO" as const, cajaId: caja!.id, moneda, ...(cuenta === "USD" ? { importeME: usd, tipoCambio } : {}) };
    const base = { fecha: deInput(fecha), destino, referencia: referencia.trim() || undefined };
    const r = pago
      ? await medir("pagarDesdeLista", {}, () => useStore.getState().pagarDesdeLista({ ...base, items: filas.map((f) => ({ tipo: f.item!.tipo as "FACTURA_PROVEEDOR" | "PROGRAMADO", id: f.item!.id, importe: importes[f.clave] })) }))
      : await medir("cobrarDesdeLista", {}, () => useStore.getState().cobrarDesdeLista({ ...base, items: filas.map((f) => ({ tipo: f.item!.tipo as "COMPROBANTE" | "CHEQUE", id: f.item!.id, importe: importes[f.clave], ...(comisionDe(f) > 0 ? { comision: comisionDe(f) } : {}) })) }));
    setCargando(false);
    if (!r.ok) return toast.error(r.error, { duration: 8000 });
    const docs = r.data.documentos;
    toast.success(`${pago ? "Pagado" : "Cobrado"}: ${docs.slice(0, 3).join(", ")}${docs.length > 3 ? ` y ${docs.length - 3} más` : ""}`);
    onListo();
    onClose();
  };

  const opciones: { value: Cuenta; label: string }[] = [{ value: "BANCO", label: "Banco" }, ...(!hayCheques ? [{ value: "ARS" as Cuenta, label: "Efectivo pesos" }, { value: "USD" as Cuenta, label: "Efectivo dólares" }] : [])];
  const nombreCuenta = cuenta === "BANCO" ? (bancos.find((b) => b.id === bancoId)?.nombre ?? "el banco") : (caja?.nombre ?? "la caja");

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        size="lg"
        title={pago ? (filas.length === 1 ? `Pagar · ${filas[0].concepto}` : `Marcar ${filas.length} pagos`) : filas.length === 1 ? `${hayCheques ? "Depositar" : "Cobrar"} · ${filas[0].concepto}` : `Marcar ${filas.length} cobros`}
        description={pago ? "Se registra la orden de pago (facturas) o el pago del vencimiento y sale de la cuenta elegida." : "Se registra el recibo (facturas) o el depósito (cheques) y entra a la cuenta elegida."}
        footer={
          <>
            <Impacto accion={pago ? "pagarDesdeLista" : "cobrarDesdeLista"} />
            <Button variant="secondary" onClick={onClose}>Cancelar</Button>
            <Button loading={cargando} disabled={invalido} onClick={guardar}><Check /> {pago ? "Registrar pago" : "Registrar cobro"}</Button>
          </>
        }
      >
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-[auto_1fr_160px] sm:items-end">
            <FormField label={pago ? "Pagado con" : "Cobrado en"}>
              <Segmented value={cuenta} onChange={setCuenta} options={opciones} />
            </FormField>
            {cuenta === "BANCO" ? (
              <FormField label={pago ? "Sale del banco" : "Entra al banco"}>
                <Select aria-label="Banco" value={bancoId} onValueChange={setBancoId} options={bancos.map((b) => ({ value: b.id, label: b.nombre }))} placeholder="Elegí el banco" />
              </FormField>
            ) : (
              <FormField label={pago ? "Sale de la caja" : "Entra a la caja"} hint={saldoCajaSel !== undefined ? `Hay ${moneda === "USD" ? formatUSD(saldoCajaSel) : formatMoney(saldoCajaSel)}` : undefined}>
                <Select aria-label="Caja" value={caja?.id ?? ""} onValueChange={setCajaId} options={cajas.map((c) => ({ value: c.id, label: c.nombre }))} placeholder={`No hay cajas en ${moneda === "USD" ? "dólares" : "pesos"}`} />
              </FormField>
            )}
            <FormField label="Fecha" htmlFor="lm-f" error={futura ? "No puede ser futura" : undefined}>
              <DateInput id="lm-f" value={fecha} max={diaLocal(new Date())} onChange={(e) => setFecha(e.target.value)} />
            </FormField>
          </div>
          {hayCheques && <p className="-mt-2 text-[12px] text-muted">Los cheques se depositan en un banco. Si el cheque es diferido, entra al banco el día de cobro.</p>}
          {cuenta === "USD" && (
            <div className="grid gap-3 rounded-card border border-border bg-subtle p-3 sm:grid-cols-3">
              <FormField label={pago ? "Dólares pagados" : "Dólares recibidos"} htmlFor="lm-usd"><NumberInput id="lm-usd" value={usd} min={0} onValueChange={setUsd} /></FormField>
              <FormField label="Tipo de cambio" htmlFor="lm-tc" hint={tc.valor ? `BNA hoy ${formatMoney(tc.valor)}` : undefined}><NumberInput id="lm-tc" value={tipoCambio} min={0} onValueChange={setTipoCambio} /></FormField>
              <div className="text-[13px]">
                <span className="block text-[12px] text-muted">Equivale a</span>
                <b className="tnum">{formatMoney(pesosUSD)}</b>
                <span className="block text-[11px] text-muted">{pesosUSD > total + 0.009 ? (pago ? "Es más de lo que se debe: bajá los dólares." : `Sobran ${formatMoney(r2(pesosUSD - total))}: quedan a favor del cliente.`) : pesosUSD < total - 0.009 ? `Cancela ${formatMoney(pesosUSD)} de ${formatMoney(total)}; el resto sigue pendiente.` : "Cancela todo lo elegido."}</span>
              </div>
            </div>
          )}

          <div className="overflow-x-auto rounded-card border border-border">
            <table className="w-full text-[13px]">
              <thead className="bg-subtle text-[12px] text-muted">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">{pago ? "Pago" : "Cobro"}</th>
                  <th className="px-3 py-2 text-right font-medium">Pendiente</th>
                  <th className="px-3 py-2 text-right font-medium">{pago ? "Se paga" : "Se cobra"}</th>
                  {conComision && <th className="px-3 py-2 text-right font-medium">Comisión banco</th>}
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => {
                  const fijo = f.tipo === "CHEQUE" || f.tipo === "ECHEQ" || cuenta === "USD";
                  return (
                    <tr key={f.clave} className="border-t border-border">
                      <td className="px-3 py-2">
                        <span className="font-medium">{f.concepto}</span>
                        <span className="block text-[11px] text-muted">{f.tipoLabel} · {f.detalle} · vence {formatDate(f.fecha)}</span>
                      </td>
                      <td className="tnum px-3 py-2 text-right text-muted">{formatMoney(f.importe)}</td>
                      <td className="px-3 py-2 text-right">
                        {fijo ? <span className="tnum">{formatMoney(importes[f.clave])}</span> : <NumberInput aria-label={`Importe ${f.detalle}`} className="ml-auto w-[140px] text-right" value={importes[f.clave] ?? 0} min={0} onValueChange={(v) => setImportes({ ...importes, [f.clave]: v })} />}
                        {(importes[f.clave] ?? 0) > f.importe + 0.009 && <span className="block text-[11px] text-danger">Supera lo pendiente</span>}
                      </td>
                      {conComision && (
                        <td className="px-3 py-2 text-right">
                          <NumberInput aria-label={`Comisión ${f.detalle}`} className="ml-auto w-[120px] text-right" value={comisiones[f.clave] ?? 0} min={0} onValueChange={(v) => setComisiones({ ...comisiones, [f.clave]: v })} />
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="grid gap-2 rounded-card border border-border bg-subtle px-3 py-2.5 text-[13px] sm:grid-cols-2">
            <div>
              <span className="block text-[12px] text-muted">{pago ? "Se cancela de deuda" : "Se cancela de lo que nos deben"}</span>
              <b className="tnum">{formatMoney(cuenta === "USD" ? Math.min(pesosUSD, total) : total)}</b>
            </div>
            <div>
              <span className="block text-[12px] text-muted">{pago ? `Sale de ${nombreCuenta}` : `Entra a ${nombreCuenta}`}</span>
              <b className="tnum">{cuenta === "USD" ? formatUSD(usd) : formatMoney(r2(total - comision))}</b>
              {comision > 0 && <span className="block text-[11px] text-muted">{formatMoney(comision)} quedaron en el banco como comisión / retención</span>}
              {sinFondos && <span className="block text-[11px] text-danger">No alcanza el saldo de la caja</span>}
            </div>
          </div>
          <FormField label="Referencia (opcional)" htmlFor="lm-r" hint={cuenta === "BANCO" ? "Nº de transferencia u operación: ayuda a encontrarlo en el extracto del banco" : undefined}>
            <Input id="lm-r" value={referencia} onChange={(e) => setReferencia(e.target.value)} placeholder={cuenta === "BANCO" ? "Ej. Transf. 4587123" : "Ej. Pagó en mostrador"} />
          </FormField>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── Deshacer ─────────────────────────

function DeshacerDialog({ fila, onClose }: { fila: FilaHecha; onClose: () => void }) {
  const d = fila.deshacer!;
  const [motivo, setMotivo] = React.useState("");
  const [cargando, setCargando] = React.useState(false);
  const pideMotivo = d.tipo === "ORDEN_PAGO" || d.tipo === "RECIBO";
  const texto = {
    ORDEN_PAGO: "Se anula la orden de pago: las facturas vuelven a quedar con saldo y la plata vuelve al banco o la caja.",
    RECIBO: "Se anula el recibo: las facturas vuelven a quedar con saldo y la plata sale del banco o la caja donde había entrado.",
    VENCIMIENTO: "El pago vuelve a pendiente y el egreso del banco o la caja deja de contar.",
    CHEQUE: "El cheque vuelve a la cartera y el depósito sale del banco.",
  }[d.tipo];
  const confirmar = async () => {
    if (pideMotivo && !motivo.trim()) return toast.error("Indicá el motivo.");
    setCargando(true);
    const s = useStore.getState();
    const r =
      d.tipo === "ORDEN_PAGO"
        ? await medir("anularOrdenPago", {}, () => s.anularPagoProveedor(d.id, motivo.trim()))
        : d.tipo === "RECIBO"
          ? await medir("anularRecibo", {}, () => s.anularCobranza(d.id, motivo.trim()))
          : d.tipo === "VENCIMIENTO"
            ? await medir("anularPagoVencimiento", {}, () => s.anularPagoVencimiento(d.id))
            : await medir("cambiarEstadoCheque", {}, () => s.cambiarEstadoCheque(d.id, "EN_CARTERA"));
    setCargando(false);
    if (!r.ok) return toast.error(r.error, { duration: 8000 });
    toast.success(`Listo: ${d.nombre} volvió a pendiente`);
    onClose();
  };
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent size="sm" title={`Deshacer · ${d.nombre}`} description={`${fila.concepto} · ${formatMoney(fila.importe)} · ${formatDate(fila.fecha)}`} footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="danger" loading={cargando} onClick={confirmar}><Undo2 /> Deshacer</Button></>}>
        <p className="text-[13px]">{texto}</p>
        {pideMotivo && (
          <FormField label="Motivo" required htmlFor="ds-m" className="mt-3">
            <Textarea id="ds-m" rows={2} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej.: marcado por error" autoFocus />
          </FormField>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── Páginas ─────────────────────────

export function ListaPagosView() {
  const db = useDb();
  const hoy = useHoy();
  const { pendientes, pagados } = React.useMemo(() => listaPagos(datosListas(db), hoy), [db, hoy]);
  const filas: FilaPendiente[] = pendientes.map((p: PagoPendiente) => ({
    ...p,
    tipoLabel: TIPO_PAGO_LABEL[p.tipo],
    item: p.automatico ? undefined : { tipo: p.tipo, id: p.refId },
  }));
  const hechos: FilaHecha[] = pagados.map((h: PagoHecho) => ({
    ...h,
    tipoLabel: h.tipo === "ORDEN_PAGO" ? "Orden de pago" : TIPO_PAGO_LABEL[h.tipo],
    deshacer: h.deshacer ? { tipo: h.deshacer, id: h.refId, nombre: h.deshacer === "ORDEN_PAGO" ? h.detalle.split(" · ")[0] : h.concepto } : undefined,
  }));
  return <ListaView modo="PAGO" pendientes={filas} hechos={hechos} tipos={(Object.keys(TIPO_PAGO_LABEL) as (keyof typeof TIPO_PAGO_LABEL)[]).map((t) => ({ value: t, label: TIPO_PAGO_LABEL[t] }))} />;
}

export function ListaCobrosView() {
  const db = useDb();
  const hoy = useHoy();
  const { pendientes, cobrados } = React.useMemo(() => listaCobros(datosListas(db), hoy), [db, hoy]);
  const filas: FilaPendiente[] = pendientes.map((c: CobroPendiente) => ({
    ...c,
    tipoLabel: TIPO_COBRO_LABEL[c.tipo],
    automatico: false,
    item: { tipo: c.tipo === "CHEQUE" || c.tipo === "ECHEQ" ? "CHEQUE" : "COMPROBANTE", id: c.refId },
  }));
  const hechos: FilaHecha[] = cobrados.map((h: CobroHecho) => ({
    ...h,
    tipoLabel: h.tipo === "RECIBO" ? "Recibo" : "Depósito de cheque",
    deshacer: h.deshacer ? { tipo: h.deshacer, id: h.refId, nombre: h.deshacer === "RECIBO" ? h.detalle.split(" · ")[0] : h.detalle.split(" · ")[0] } : undefined,
  }));
  return <ListaView modo="COBRO" pendientes={filas} hechos={hechos} tipos={(Object.keys(TIPO_COBRO_LABEL) as (keyof typeof TIPO_COBRO_LABEL)[]).map((t) => ({ value: t, label: TIPO_COBRO_LABEL[t] }))} />;
}

