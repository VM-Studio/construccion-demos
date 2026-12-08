"use client";
/**
 * Sucursales: se entra a una sucursal y adentro está todo lo suyo — sus depósitos (también el de
 * enfrente), el stock de cada uno, lo que entró y salió de mercadería (compras, entregas,
 * transferencias, ajustes), las ventas, la facturación, los cobros y sus cajas. Así no hace falta
 * cargar la otra sucursal como un cliente ni preguntar "¿cuánto tenés?".
 */
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeftRight, ArrowRight, Building2, PackageMinus, PackagePlus, Pencil, Plus, ShoppingCart, Trash2, Warehouse } from "lucide-react";
import { useStore } from "@/store";
import { useDb, usePuede, useSucursalActiva } from "@/store/selectors";
import type { Cobranza, Comprobante, Deposito, NotaPedido } from "@/domain/types";
import { TIPO_COMPROBANTE_LABEL } from "@/domain/estados";
import { saldoCaja } from "@/domain/caja";
import { TIPO_MOV_MERCADERIA_LABEL, depositosDe, movimientosMercaderia, resumenSucursal, stockSucursal, sucursalDeComprobante, type MovMercaderia } from "@/domain/sucursales";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, type Column } from "@/components/shared/data-table";
import { DateRangePicker } from "@/components/shared/filter-bar";
import { KpiCard } from "@/components/shared/kpi-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Segmented, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FormField } from "@/components/ui/form-field";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Impacto, medir } from "@/capacitacion";
import { EliminarDepositoDialog, SucursalDialog } from "./sucursal-dialog";
import { formatDate, formatMoney, formatQty } from "@/lib/format";
import { formatUSD } from "@/lib/tipo-cambio";
import { PRESETS_LISTADO, periodoDesdePreset, type Periodo } from "@/lib/periodos";
import { cn } from "@/lib/utils";

export function SucursalesView() {
  const db = useDb();
  const params = useSearchParams();
  const router = useRouter();
  const activa = useSucursalActiva();
  const sucursales = [...db.sucursales].sort((a, b) => a.puntoVenta.localeCompare(b.puntoVenta));
  const id = params.get("id") ?? (activa && sucursales.some((s) => s.id === activa) ? activa : null);
  const sucursal = sucursales.find((s) => s.id === id);
  const [periodo, setPeriodo] = React.useState<Periodo>(() => periodoDesdePreset("30D"));
  const veDinero = usePuede("ventas.ver");
  const puedeConfig = usePuede("config.ver");
  const [nueva, setNueva] = React.useState(false);

  if (!sucursal)
    return (
      <>
        <PageHeader
          titulo="Sucursales"
          descripcion="Entrá a una sucursal para ver su stock, lo que entró y salió, sus ventas y su facturación."
          acciones={
            <>
              <DateRangePicker value={periodo} onChange={setPeriodo} presets={PRESETS_LISTADO} />
              {puedeConfig && <Button onClick={() => setNueva(true)}><Plus /> Nueva sucursal</Button>}
            </>
          }
        />
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {sucursales.map((s) => {
            const r = resumenSucursal(db, s, periodo.desde, periodo.hasta);
            return (
              <button key={s.id} onClick={() => router.push(`/sucursales?id=${s.id}`)} className="rounded-card border border-border bg-surface p-4 text-left transition-colors hover:border-border-strong">
                <div className="mb-3 flex items-center gap-2">
                  <Building2 className="size-4 text-muted" />
                  <span className="text-[15px] font-semibold">{s.nombre}</span>
                  <span className="ml-auto text-[12px] text-muted">PV {s.puntoVenta}</span>
                </div>
                <p className="mb-3 text-[12px] text-muted">{s.direccion || "Sin dirección"} · {r.depositos} depósito{r.depositos === 1 ? "" : "s"}</p>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
                  {veDinero && <Dato label="Ventas" valor={`${formatMoney(r.ventas, { compact: true })} · ${r.cantidadVentas}`} />}
                  {veDinero && <Dato label="Facturado" valor={formatMoney(r.facturado, { compact: true })} />}
                  {veDinero && <Dato label="Cobrado" valor={formatMoney(r.cobrado, { compact: true })} />}
                  <Dato label="Artículos con stock" valor={String(r.articulosConStock)} />
                  <Dato label="Ingresos de mercadería" valor={String(r.ingresosMercaderia)} />
                  <Dato label="Egresos de mercadería" valor={String(r.egresosMercaderia)} />
                </dl>
                <span className="mt-3 inline-flex items-center gap-1 text-[13px] font-medium">Entrar <ArrowRight className="size-3.5" /></span>
              </button>
            );
          })}
          {puedeConfig && (
            <button onClick={() => setNueva(true)} className="flex min-h-[200px] flex-col items-center justify-center gap-2 rounded-card border border-dashed border-border-strong text-[13px] text-muted hover:bg-subtle">
              <Plus className="size-5" /> Nueva sucursal
              <span className="text-[12px]">Con su depósito y su punto de venta</span>
            </button>
          )}
        </div>
        {nueva && <SucursalDialog onClose={() => setNueva(false)} onGuardada={(sid) => router.push(`/sucursales?id=${sid}`)} />}
      </>
    );
  return <DetalleSucursal sucursalId={sucursal.id} periodo={periodo} setPeriodo={setPeriodo} />;
}

function Dato({ label, valor }: { label: string; valor: string }) {
  return (
    <div>
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className="tnum font-medium">{valor}</dd>
    </div>
  );
}

function DetalleSucursal({ sucursalId, periodo, setPeriodo }: { sucursalId: string; periodo: Periodo; setPeriodo: (p: Periodo) => void }) {
  const db = useDb();
  const router = useRouter();
  const veDinero = usePuede("ventas.ver");
  const veCostos = usePuede("margenes.ver");
  const puedeTransferir = usePuede("stock.transferir");
  const puedeAjustar = usePuede("stock.ajustar");
  const puedeConfig = usePuede("config.ver");
  const puedeVender = usePuede("ventas.editar");
  const sucursal = db.sucursales.find((s) => s.id === sucursalId)!;
  const depositos = depositosDe(db, sucursalId);
  const [depFiltro, setDepFiltro] = React.useState("");
  const [depDialogo, setDepDialogo] = React.useState<Deposito | "nuevo" | null>(null);
  const [editarSuc, setEditarSuc] = React.useState(false);
  const [borrarDep, setBorrarDep] = React.useState<Deposito | null>(null);
  const deps = depFiltro ? [depFiltro] : depositos.map((d) => d.id);
  const principal = sucursal.depositoId;
  const r = resumenSucursal(db, sucursal, periodo.desde, periodo.hasta);
  const enPeriodo = (f: string) => f >= periodo.desde && f <= periodo.hasta;
  const nombreDep = (id?: string) => db.depositos.find((d) => d.id === id)?.nombre ?? "";
  const cliente = (id?: string) => db.clientes.find((c) => c.id === id)?.razonSocial ?? "";

  const stock = React.useMemo(() => stockSucursal(db, deps), [db, deps.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const movs = React.useMemo(() => movimientosMercaderia(db, deps).filter((m) => enPeriodo(m.fecha)), [db, deps.join(","), periodo]); // eslint-disable-line react-hooks/exhaustive-deps
  const ventas = db.notasPedido.filter((n) => n.sucursalId === sucursalId && n.estado !== "BORRADOR" && enPeriodo(n.fecha)).sort((a, b) => b.fecha.localeCompare(a.fecha));
  const facturas = db.comprobantes.filter((c) => c.clienteId && c.tipo !== "SALDO_INICIAL" && enPeriodo(c.fecha) && sucursalDeComprobante(c, db) === sucursalId).sort((a, b) => b.fecha.localeCompare(a.fecha));
  const cobros = db.cobranzas.filter((c) => c.sucursalId === sucursalId && enPeriodo(c.fecha)).sort((a, b) => b.fecha.localeCompare(a.fecha));
  const cajas = db.cajas.filter((c) => c.activa && (c.sucursalId === sucursalId || !c.sucursalId));
  const prod = (id: string) => db.productos.find((p) => p.id === id);
  const enStock = stock.filter((s) => s.total !== 0);

  const colStock: Column<(typeof stock)[number]>[] = [
    { key: "c", header: "Código", cell: (s) => <span className="font-mono text-[12px] text-muted">{s.producto.codigo}</span> },
    { key: "d", header: "Artículo", cell: (s) => <Link href={`/productos?id=${s.producto.id}`} className="hover:underline">{s.producto.nombre}</Link> },
    ...(depFiltro || depositos.length < 2 ? [] : depositos.map((d) => ({ key: `dep_${d.id}`, header: d.nombre.replace("Depósito ", ""), align: "right" as const, hideOnMobile: true, cell: (s: (typeof stock)[number]) => <span className={cn("tnum", !s.porDeposito[d.id] && "text-disabled")}>{s.porDeposito[d.id] ? formatQty(s.porDeposito[d.id], s.producto.unidad) : "—"}</span> }))),
    { key: "t", header: "Total", align: "right", sortable: true, sortValue: (s) => s.total, cell: (s) => <span className={cn("font-medium tnum", s.total < 0 && "text-danger")}>{formatQty(s.total, s.producto.unidad)}</span> },
    ...(veCostos ? [{ key: "v", header: "Valor al costo", align: "right" as const, sortable: true, sortValue: (s: (typeof stock)[number]) => s.valor, cell: (s: (typeof stock)[number]) => <span className="tnum text-muted">{formatMoney(s.valor, { decimals: false })}</span> }] : []),
  ];

  const colMovs: Column<MovMercaderia>[] = [
    { key: "f", header: "Fecha", cell: (m) => <span className="whitespace-nowrap text-muted">{formatDate(m.fecha)}</span> },
    { key: "t", header: "Movimiento", cell: (m) => <Badge variant={m.signo === 1 ? "success" : "neutral"}>{TIPO_MOV_MERCADERIA_LABEL[m.tipo]}</Badge> },
    { key: "n", header: "Documento", cell: (m) => <Link href={m.href} className="font-mono text-[12px] hover:underline" onClick={(e) => e.stopPropagation()}>{m.numero}</Link> },
    { key: "d", header: "Detalle", cell: (m) => <span className="block min-w-[180px] text-[13px]">{m.detalle || "—"}{depositos.length > 1 && <span className="block text-[11px] text-muted">{nombreDep(m.depositoId)}</span>}</span> },
    {
      key: "i",
      header: "Artículos",
      cell: (m) => (
        <span className="block max-w-[340px] text-[12px] text-muted">
          {m.items.slice(0, 3).map((i) => { const p = prod(i.productoId); return `${p ? formatQty(i.cantidad, p.unidad) : i.cantidad} ${p?.nombre ?? ""}`; }).join(" · ")}
          {m.items.length > 3 ? ` y ${m.items.length - 3} más` : ""}
        </span>
      ),
    },
    { key: "s", header: "", align: "right", cell: (m) => <span className={cn("text-[12px] font-medium", m.signo === 1 ? "text-success" : "text-muted")}>{m.signo === 1 ? "Entra" : "Sale"}</span> },
  ];

  const colVentas: Column<NotaPedido>[] = [
    { key: "n", header: "Número", cell: (n) => <span className="font-mono text-[12px]">{n.numero}</span> },
    { key: "f", header: "Fecha", cell: (n) => <span className="text-muted">{formatDate(n.fecha)}</span> },
    { key: "c", header: "Cliente", cell: (n) => cliente(n.clienteId) },
    { key: "e", header: "Estado", cell: (n) => <StatusBadge tipo="NP" estado={n.estado} /> },
    ...(veDinero ? [{ key: "t", header: "Total", align: "right" as const, cell: (n: NotaPedido) => <span className="tnum">{formatMoney(n.total)}</span> }] : []),
  ];
  const colFacturas: Column<Comprobante>[] = [
    { key: "n", header: "Número", cell: (c) => <span className="font-mono text-[12px]">{c.numero}</span> },
    { key: "tp", header: "Tipo", cell: (c) => <span className="text-[13px]">{TIPO_COMPROBANTE_LABEL[c.tipo]}</span> },
    { key: "f", header: "Fecha", cell: (c) => <span className="text-muted">{formatDate(c.fecha)}</span> },
    { key: "c", header: "Cliente", cell: (c) => cliente(c.clienteId) },
    { key: "e", header: "Estado", cell: (c) => <StatusBadge tipo="COMPROBANTE" estado={c.estado} /> },
    { key: "t", header: "Total", align: "right", cell: (c) => <span className={cn("tnum", c.estado === "ANULADO" && "text-disabled line-through")}>{formatMoney((c.tipo === "NOTA_CREDITO" ? -1 : 1) * c.total)}</span> },
  ];
  const colCobros: Column<Cobranza>[] = [
    { key: "n", header: "Número", cell: (c) => <span className="font-mono text-[12px]">{c.numero}</span> },
    { key: "f", header: "Fecha", cell: (c) => <span className="text-muted">{formatDate(c.fecha)}</span> },
    { key: "c", header: "Cliente", cell: (c) => cliente(c.clienteId) },
    { key: "t", header: "Total", align: "right", cell: (c) => <span className={cn("tnum", c.anulado && "text-disabled line-through")}>{formatMoney(c.total)}</span> },
  ];

  const depOrigen = depFiltro || principal;
  return (
    <>
      <PageHeader
        titulo={sucursal.nombre}
        descripcion={`${sucursal.direccion || "Sin dirección"} · punto de venta ${sucursal.puntoVenta} · remitos ${sucursal.puntoVentaRemito}`}
        acciones={
          <>
            <Link href="/sucursales"><Button variant="ghost">Todas las sucursales</Button></Link>
            {puedeConfig && <Button variant="secondary" onClick={() => setEditarSuc(true)}><Pencil /> Editar sucursal</Button>}
            {puedeAjustar && <Link href={`/stock/ajustes?nuevo=1&deposito=${depOrigen}`}><Button variant="secondary"><PackagePlus /> Ingreso / egreso</Button></Link>}
            {puedeTransferir && db.depositos.length > 1 && <Link href={`/stock/transferencias?nuevo=1&origen=${depOrigen}`}><Button variant="secondary"><ArrowLeftRight /> Transferir mercadería</Button></Link>}
            {puedeVender && <Link href="/ventas/notas-pedido/nueva"><Button><ShoppingCart /> Nueva venta</Button></Link>}
          </>
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented value={sucursalId} onChange={(v) => router.replace(`/sucursales?id=${v}`)} options={db.sucursales.map((s) => ({ value: s.id, label: s.nombre }))} />
        <DateRangePicker value={periodo} onChange={setPeriodo} presets={PRESETS_LISTADO} />
        {depositos.length > 1 && <div className="w-[220px]"><Select size="sm" aria-label="Depósito" value={depFiltro} onValueChange={setDepFiltro} options={[{ value: "", label: "Todos sus depósitos" }, ...depositos.map((d) => ({ value: d.id, label: d.nombre }))]} /></div>}
      </div>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <KpiCard label="Artículos con stock" valor={String(enStock.filter((s) => s.total > 0).length)} subtexto={veCostos ? `${formatMoney(stock.reduce((a, s) => a + s.valor, 0), { compact: true })} al costo` : `${depositos.length} depósito${depositos.length === 1 ? "" : "s"}`} acento />
        <KpiCard label="Ingresos de mercadería" valor={String(movs.filter((m) => m.signo === 1).length)} subtexto="Compras, transferencias, devoluciones y ajustes" />
        <KpiCard label="Egresos de mercadería" valor={String(movs.filter((m) => m.signo === -1).length)} subtexto="Entregas, transferencias y ajustes" />
        {veDinero && <KpiCard label="Ventas del período" valor={formatMoney(r.ventas, { compact: true })} subtexto={`${r.cantidadVentas} notas de pedido`} />}
        {veDinero && <KpiCard label="Facturado / cobrado" valor={formatMoney(r.facturado, { compact: true })} subtexto={`Cobrado ${formatMoney(r.cobrado, { compact: true })}`} />}
      </div>

      <Tabs defaultValue="stock">
        <TabsList>
          <TabsTrigger value="stock">Stock</TabsTrigger>
          <TabsTrigger value="movimientos">Ingresos y egresos</TabsTrigger>
          {veDinero && <TabsTrigger value="ventas">Ventas</TabsTrigger>}
          {veDinero && <TabsTrigger value="facturacion">Facturación</TabsTrigger>}
          {veDinero && <TabsTrigger value="cobros">Cobros y cajas</TabsTrigger>}
          <TabsTrigger value="depositos">Depósitos</TabsTrigger>
        </TabsList>
        <TabsContent value="stock">
          <DataTable rows={enStock} columns={colStock} getRowId={(s) => s.producto.id} searchText={(s) => `${s.producto.codigo} ${s.producto.nombre}`} initialSort={{ key: "t", dir: "desc" }} empty={{ icono: Warehouse, titulo: "No hay stock en esta sucursal", descripcion: "Cargá el inventario inicial o recibí una transferencia.", accion: puedeAjustar ? <Link href={`/stock/ajustes?nuevo=1&deposito=${depOrigen}&motivo=INVENTARIO_INICIAL`}><Button size="sm"><Plus /> Inventario inicial</Button></Link> : undefined }} />
        </TabsContent>
        <TabsContent value="movimientos">
          <DataTable rows={movs} columns={colMovs} getRowId={(m) => m.clave} onRowClick={(m) => router.push(m.href)} searchText={(m) => `${m.numero} ${m.detalle} ${m.items.map((i) => prod(i.productoId)?.nombre ?? "").join(" ")}`} empty={{ icono: PackageMinus, titulo: "Sin ingresos ni egresos en el período" }} />
        </TabsContent>
        {veDinero && (
          <TabsContent value="ventas">
            <DataTable rows={ventas} columns={colVentas} getRowId={(n) => n.id} onRowClick={(n) => router.push(`/ventas/notas-pedido/${n.id}`)} searchText={(n) => `${n.numero} ${cliente(n.clienteId)}`} empty={{ icono: ShoppingCart, titulo: "Sin ventas en el período", accion: puedeVender ? <Link href="/ventas/notas-pedido/nueva"><Button size="sm"><Plus /> Nueva venta</Button></Link> : undefined }} />
          </TabsContent>
        )}
        {veDinero && (
          <TabsContent value="facturacion">
            <DataTable rows={facturas} columns={colFacturas} getRowId={(c) => c.id} onRowClick={(c) => router.push(`/ventas/comprobantes?id=${c.id}`)} searchText={(c) => `${c.numero} ${cliente(c.clienteId)}`} empty={{ icono: ShoppingCart, titulo: "Sin comprobantes en el período" }} />
          </TabsContent>
        )}
        {veDinero && (
          <TabsContent value="cobros">
            <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
              <DataTable rows={cobros} columns={colCobros} getRowId={(c) => c.id} onRowClick={(c) => router.push(`/ventas/recibos?id=${c.id}`)} searchText={(c) => `${c.numero} ${cliente(c.clienteId)}`} empty={{ icono: ShoppingCart, titulo: "Sin cobros en el período" }} />
              <Card className="h-fit p-3">
                <p className="mb-2 text-[13px] font-semibold">Cajas</p>
                <ul className="divide-y divide-border text-[13px]">
                  {cajas.map((c) => (
                    <li key={c.id} className="flex items-center gap-2 py-1.5">
                      <Link href="/caja" className="flex-1 hover:underline">{c.nombre}{!c.sucursalId && <span className="ml-1 text-[11px] text-muted">(todas)</span>}</Link>
                      <span className="tnum font-medium">{c.moneda === "USD" ? formatUSD(saldoCaja(c.id, "USD", db.movimientosCaja)) : formatMoney(saldoCaja(c.id, "ARS", db.movimientosCaja))}</span>
                    </li>
                  ))}
                  {!cajas.length && <li className="py-2 text-muted">Sin cajas para esta sucursal.</li>}
                </ul>
              </Card>
            </div>
          </TabsContent>
        )}
        <TabsContent value="depositos">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {depositos.map((d) => {
              const st = stockSucursal(db, [d.id]);
              return (
                <Card key={d.id} className="p-4">
                  <div className="mb-1 flex items-center gap-2">
                    <Warehouse className="size-4 text-muted" />
                    <span className="font-semibold">{d.nombre}</span>
                    {d.id === principal && <Badge>Principal</Badge>}
                    {puedeConfig && <Button size="icon-sm" variant="ghost" className="ml-auto" aria-label={`Editar ${d.nombre}`} onClick={() => setDepDialogo(d)}><Pencil className="text-muted" /></Button>}
                    {puedeConfig && d.id !== principal && <Button size="icon-sm" variant="ghost" aria-label={`Eliminar ${d.nombre}`} onClick={() => setBorrarDep(d)}><Trash2 className="text-muted" /></Button>}
                  </div>
                  <p className="text-[12px] text-muted">{d.direccion || "Sin dirección"}</p>
                  <p className="mt-2 text-[13px]">{st.filter((s) => s.total > 0).length} artículos con stock{veCostos ? ` · ${formatMoney(st.reduce((a, s) => a + s.valor, 0), { compact: true })}` : ""}</p>
                  <p className="mt-1 text-[12px] text-muted">Posiciones: {d.posiciones.join(", ") || "—"}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setDepFiltro(d.id)}>Ver su stock</Button>
                    {puedeTransferir && db.depositos.length > 1 && <Link href={`/stock/transferencias?nuevo=1&destino=${d.id}`}><Button size="sm" variant="ghost"><ArrowLeftRight /> Traer mercadería</Button></Link>}
                  </div>
                </Card>
              );
            })}
            {puedeConfig && (
              <button onClick={() => setDepDialogo("nuevo")} className="flex min-h-[150px] flex-col items-center justify-center gap-2 rounded-card border border-dashed border-border-strong text-[13px] text-muted hover:bg-subtle">
                <Plus className="size-5" /> Agregar depósito
                <span className="text-[12px]">Ej. el galpón de enfrente</span>
              </button>
            )}
          </div>
        </TabsContent>
      </Tabs>
      {depDialogo && <DepositoDialog sucursalId={sucursalId} deposito={depDialogo === "nuevo" ? undefined : depDialogo} onClose={() => setDepDialogo(null)} />}
      {editarSuc && <SucursalDialog sucursal={sucursal} onClose={() => setEditarSuc(false)} />}
      {borrarDep && <EliminarDepositoDialog deposito={borrarDep} onClose={() => setBorrarDep(null)} />}
    </>
  );
}

function DepositoDialog({ sucursalId, deposito, onClose }: { sucursalId: string; deposito?: Deposito; onClose: () => void }) {
  const [f, setF] = React.useState({ nombre: deposito?.nombre ?? "", direccion: deposito?.direccion ?? "", posiciones: (deposito?.posiciones ?? ["Playa"]).join(", ") });
  const [cargando, setCargando] = React.useState(false);
  const guardar = async () => {
    setCargando(true);
    const r = await medir("guardarDeposito", {}, () => useStore.getState().guardarDeposito({ sucursalId, nombre: f.nombre, direccion: f.direccion, posiciones: f.posiciones.split(",").map((p) => p.trim()).filter(Boolean) }, deposito?.id));
    setCargando(false);
    if (!r.ok) return toast.error(r.error);
    toast.success(deposito ? "Depósito guardado" : "Depósito creado");
    onClose();
  };
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent size="md" title={deposito ? `Editar ${deposito.nombre}` : "Nuevo depósito"} description="Se puede ingresar, transferir y vender desde este depósito." footer={<><Impacto accion="guardarDeposito" /><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button loading={cargando} disabled={!f.nombre.trim()} onClick={guardar}>Guardar</Button></>}>
        <div className="grid gap-3">
          <FormField label="Nombre" required htmlFor="dep-n"><Input id="dep-n" value={f.nombre} placeholder="Ej. Galpón enfrente" onChange={(e) => setF({ ...f, nombre: e.target.value })} /></FormField>
          <FormField label="Dirección" htmlFor="dep-d"><Input id="dep-d" value={f.direccion} onChange={(e) => setF({ ...f, direccion: e.target.value })} /></FormField>
          <FormField label="Posiciones de carga" htmlFor="dep-p" hint="Separadas por coma: Playa 1, Galpón 2, Mostrador"><Input id="dep-p" value={f.posiciones} onChange={(e) => setF({ ...f, posiciones: e.target.value })} /></FormField>
        </div>
      </DialogContent>
    </Dialog>
  );
}
