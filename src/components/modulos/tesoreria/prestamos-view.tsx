"use client";
/**
 * Préstamos bancarios: banco al que imputa, capital, tasa nominal anual, sistema y cuadro de cuotas.
 * La acreditación entra al banco y cada cuota la debita el banco el día que vence: aparece "a debitar"
 * en Tesorería, en el calendario de vencimientos y en la posición financiera.
 */
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Ban, HandCoins, Pencil, Plus } from "lucide-react";
import { useStore } from "@/store";
import { useDb, usePuede } from "@/store/selectors";
import type { CuotaPrestamo, Prestamo, SistemaAmortizacion } from "@/domain/types";
import { SISTEMA_LABEL, estadoPrestamo, generarCuotas, validarCuotas, vencimientoCuota } from "@/domain/prestamos";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, type Column } from "@/components/shared/data-table";
import { KpiCard } from "@/components/shared/kpi-card";
import { EmptyState } from "@/components/shared/empty-state";
import { SelectorRazonSocial, nombreBanco, nombreRazonSocial } from "@/components/shared/multiempresa";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, NumberInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { FormField } from "@/components/ui/form-field";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Impacto, medir } from "@/capacitacion";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { diaLocal } from "@/lib/periodos";
import { cn } from "@/lib/utils";
import { deInput } from "./tesoreria-view";

const r2 = (n: number) => Math.round(n * 100) / 100;

export function PrestamosView() {
  const db = useDb();
  const params = useSearchParams();
  const router = useRouter();
  const puedeAdministrar = usePuede("caja.administrar");
  const [nuevo, setNuevo] = React.useState(false);
  const [verAnulados, setVerAnulados] = React.useState(false);
  const hoy = new Date().toISOString();
  const todos = React.useMemo(() => [...(db.prestamos ?? [])].sort((a, b) => b.fechaOtorgamiento.localeCompare(a.fechaOtorgamiento)), [db.prestamos]);
  const filas = todos.filter((p) => verAnulados || !p.anulado).map((p) => ({ p, e: estadoPrestamo(p, hoy) }));
  const vigentes = filas.filter((f) => f.e.estado === "VIGENTE");
  const mes = hoy.slice(0, 7);
  const cuotasMes = vigentes.flatMap((f) => f.p.cuotas.filter((c) => !c.cancelada && c.vencimiento.slice(0, 7) === mes));
  const proxima = vigentes.map((f) => ({ f, c: f.e.proxima })).filter((x) => x.c).sort((a, b) => a.c!.vencimiento.localeCompare(b.c!.vencimiento))[0];
  const abierto = todos.find((p) => p.id === params.get("id"));
  const bancos = (db.bancos ?? []).filter((b) => b.activo);

  const columnas: Column<(typeof filas)[number]>[] = [
    {
      key: "d",
      header: "Préstamo",
      cell: ({ p }) => (
        <span className="block min-w-[200px]">
          <span className="font-medium">{p.descripcion}</span>
          <span className="block text-[11px] text-muted">{nombreBanco(db, p.bancoId)}{p.razonSocialId ? ` · ${nombreRazonSocial(db, p.razonSocialId)}` : ""} · otorgado {formatDate(p.fechaOtorgamiento)}</span>
        </span>
      ),
      sortable: true,
      sortValue: ({ p }) => p.descripcion,
    },
    { key: "k", header: "Capital", align: "right", cell: ({ p }) => <span className="tnum">{formatMoney(p.capital, { decimals: false })}</span>, sortable: true, sortValue: ({ p }) => p.capital },
    { key: "t", header: "TNA", align: "right", cell: ({ p }) => <span className="tnum">{formatNumber(p.tasaNominalAnual)} %</span>, hideOnMobile: true },
    { key: "s", header: "Sistema", cell: ({ p }) => <span className="text-muted">{SISTEMA_LABEL[p.sistema].split(" ")[0]}</span>, hideOnMobile: true },
    { key: "c", header: "Cuotas", align: "center", cell: ({ p, e }) => <span className="tnum">{e.pagadas} / {p.cuotas.filter((c) => !c.cancelada).length}</span> },
    {
      key: "px",
      header: "Próxima cuota",
      cell: ({ e }) => (e.proxima ? <span className="whitespace-nowrap"><span className="tnum font-medium">{formatMoney(e.proxima.importe)}</span> <span className="text-muted">· {formatDate(e.proxima.vencimiento)}</span></span> : <span className="text-muted">—</span>),
      sortable: true,
      sortValue: ({ e }) => e.proxima?.vencimiento ?? "9999",
    },
    { key: "sd", header: "Falta pagar", align: "right", cell: ({ e }) => <span className="tnum font-semibold">{formatMoney(e.saldoCuotas)}</span>, sortable: true, sortValue: ({ e }) => e.saldoCuotas },
    { key: "e", header: "Estado", cell: ({ e, p }) => <Badge variant={e.estado === "VIGENTE" ? "info" : e.estado === "CANCELADO" ? "success" : "neutral"}>{e.estado === "VIGENTE" ? "Vigente" : e.estado === "CANCELADO" ? (p.canceladoEn ? "Precancelado" : "Cancelado") : "Anulado"}</Badge> },
  ];

  return (
    <>
      <PageHeader
        titulo="Préstamos"
        descripcion="Préstamos bancarios con su banco, tasa y cuotas. Cada cuota la debita el banco el día que vence y figura en el calendario de vencimientos."
        acciones={puedeAdministrar && bancos.length > 0 ? <Button onClick={() => setNuevo(true)}><Plus /> Nuevo préstamo</Button> : undefined}
      />
      {bancos.length === 0 && todos.length === 0 ? (
        <EmptyState icono={HandCoins} titulo="Primero cargá los bancos" descripcion="El préstamo se imputa a un banco: es el que lo acredita y el que debita cada cuota." accion={<Link href="/configuracion?tab=empresas"><Button size="sm"><Plus /> Cargar bancos</Button></Link>} />
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard label="Falta pagar (cuotas)" valor={formatMoney(vigentes.reduce((a, f) => a + f.e.saldoCuotas, 0), { compact: true })} acento subtexto={`${vigentes.length} préstamo${vigentes.length === 1 ? "" : "s"} vigente${vigentes.length === 1 ? "" : "s"}`} />
            <KpiCard label="Capital adeudado" valor={formatMoney(vigentes.reduce((a, f) => a + f.e.saldoCapital, 0), { compact: true })} />
            <KpiCard label="Cuotas de este mes" valor={formatMoney(cuotasMes.reduce((a, c) => a + c.importe, 0), { compact: true })} subtexto={`${cuotasMes.length} cuota${cuotasMes.length === 1 ? "" : "s"}`} />
            <KpiCard label="Próxima cuota" valor={proxima ? formatMoney(proxima.c!.importe, { compact: true }) : "—"} subtexto={proxima ? `${formatDate(proxima.c!.vencimiento)} · ${nombreBanco(db, proxima.f.p.bancoId)}` : "Sin cuotas por vencer"} />
          </div>
          <DataTable
            rows={filas}
            columns={columnas}
            getRowId={({ p }) => p.id}
            onRowClick={({ p }) => router.replace(`/tesoreria/prestamos?id=${p.id}`)}
            rowClassName={({ p }) => (p.anulado ? "opacity-60" : undefined)}
            searchText={({ p }) => `${p.descripcion} ${nombreBanco(db, p.bancoId) ?? ""}`}
            initialSort={{ key: "px", dir: "asc" }}
            empty={{ icono: HandCoins, titulo: "Todavía no hay préstamos", descripcion: "Cargá cada préstamo con su banco, el capital, la tasa y la cantidad de cuotas.", accion: puedeAdministrar ? <Button size="sm" onClick={() => setNuevo(true)}><Plus /> Nuevo préstamo</Button> : undefined }}
            actions={<label className="flex items-center gap-2 text-[13px] text-muted"><Switch checked={verAnulados} onCheckedChange={setVerAnulados} /> Ver anulados</label>}
          />
        </>
      )}
      {nuevo && <PrestamoDialog onClose={() => setNuevo(false)} onCreado={(id) => router.replace(`/tesoreria/prestamos?id=${id}`)} />}
      {abierto && <DetallePrestamo prestamo={abierto} onClose={() => router.replace("/tesoreria/prestamos")} />}
    </>
  );
}

// ───────────────────────── Detalle ─────────────────────────

function DetallePrestamo({ prestamo: p, onClose }: { prestamo: Prestamo; onClose: () => void }) {
  const db = useDb();
  const puedeAdministrar = usePuede("caja.administrar");
  const [dialogo, setDialogo] = React.useState<"editar" | "precancelar" | "anular" | null>(null);
  const hoy = new Date().toISOString();
  const e = estadoPrestamo(p, hoy);
  const acreditacion = p.acreditacionId ? (db.movimientosBanco ?? []).find((m) => m.id === p.acreditacionId && !m.anulado) : undefined;
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        size="lg"
        title={p.descripcion}
        description={`${nombreBanco(db, p.bancoId) ?? ""} · ${SISTEMA_LABEL[p.sistema]} · TNA ${formatNumber(p.tasaNominalAnual)} %${p.razonSocialId ? ` · ${nombreRazonSocial(db, p.razonSocialId)}` : ""}`}
        footer={
          <>
            {puedeAdministrar && !p.anulado && (
              <>
                <Button variant="ghost" onClick={() => setDialogo("anular")}><Ban /> Anular</Button>
                {e.estado === "VIGENTE" && !p.canceladoEn && <Button variant="secondary" onClick={() => setDialogo("precancelar")}>Precancelar</Button>}
                <Button variant="secondary" onClick={() => setDialogo("editar")}><Pencil /> Editar</Button>
              </>
            )}
            <Button onClick={onClose}>Cerrar</Button>
          </>
        }
      >
        {p.anulado && <p className="mb-3 rounded-control border border-border bg-subtle px-3 py-2 text-[13px] text-muted">Anulado{p.motivoAnulacion ? `: ${p.motivoAnulacion}` : ""}. No cuenta en ningún saldo.</p>}
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Dato label="Capital" valor={formatMoney(p.capital)} />
          <Dato label="Intereses totales" valor={formatMoney(e.interesTotal)} />
          <Dato label="Cuotas debitadas" valor={`${e.pagadas} de ${p.cuotas.filter((c) => !c.cancelada).length}`} />
          <Dato label="Falta pagar" valor={formatMoney(e.saldoCuotas)} fuerte />
        </div>
        <p className="mb-3 text-[12px] text-muted">
          Otorgado el {formatDate(p.fechaOtorgamiento)}.{" "}
          {acreditacion ? (
            <>Acreditado en <Link className="underline underline-offset-2" href={`/tesoreria/movimientos?banco=${p.bancoId}`}>{nombreBanco(db, p.bancoId)}</Link> por {formatMoney(acreditacion.importe)}.</>
          ) : (
            "La acreditación no se registró en el banco."
          )}
          {p.canceladoEn ? ` Precancelado el ${formatDate(p.canceladoEn)}.` : ""}
          {p.observaciones ? ` ${p.observaciones}` : ""}
        </p>
        <div className="max-h-[50vh] overflow-auto rounded-control border border-border">
          <table className="w-full text-table">
            <thead className="sticky top-0 bg-surface">
              <tr className="text-[12px] text-muted">
                <th className="h-8 px-3 text-left font-medium">Cuota</th>
                <th className="h-8 px-3 text-left font-medium">Vence</th>
                <th className="h-8 px-3 text-right font-medium">Capital</th>
                <th className="h-8 px-3 text-right font-medium">Interés</th>
                <th className="h-8 px-3 text-right font-medium">Importe</th>
                <th className="h-8 px-3 text-left font-medium">Estado</th>
              </tr>
            </thead>
            <tbody>
              {p.cuotas.map((c) => {
                const debitada = !c.cancelada && c.vencimiento <= hoy;
                return (
                  <tr key={c.numero} className={cn("border-t border-border", debitada && "bg-success-soft/50", c.cancelada && "text-muted line-through")}>
                    <td className="px-3 py-1.5 tnum">{c.numero}</td>
                    <td className="px-3 py-1.5 tnum">{formatDate(c.vencimiento)}</td>
                    <td className="px-3 py-1.5 text-right tnum">{formatMoney(c.capital)}</td>
                    <td className="px-3 py-1.5 text-right tnum text-muted">{formatMoney(c.interes)}</td>
                    <td className="px-3 py-1.5 text-right font-medium tnum">{formatMoney(c.importe)}</td>
                    <td className="px-3 py-1.5">{c.cancelada ? <Badge>Precancelada</Badge> : debitada ? <Badge variant="success">Debitada</Badge> : e.proxima?.numero === c.numero ? <Badge variant="warning">Próxima</Badge> : <span className="text-[12px] text-muted">A debitar</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {dialogo === "editar" && <PrestamoDialog prestamo={p} onClose={() => setDialogo(null)} />}
        {dialogo === "precancelar" && <PrecancelarDialog prestamo={p} onClose={() => setDialogo(null)} />}
        {dialogo === "anular" && <AnularPrestamoDialog prestamo={p} onClose={() => setDialogo(null)} />}
      </DialogContent>
    </Dialog>
  );
}

function Dato({ label, valor, fuerte }: { label: string; valor: React.ReactNode; fuerte?: boolean }) {
  return (
    <div className="rounded-control border border-border px-3 py-2">
      <div className="text-[11px] text-muted">{label}</div>
      <div className={cn("tnum", fuerte ? "text-[15px] font-semibold" : "font-medium")}>{valor}</div>
    </div>
  );
}

// ───────────────────────── Alta / edición ─────────────────────────

function PrestamoDialog({ prestamo, onClose, onCreado }: { prestamo?: Prestamo; onClose: () => void; onCreado?: (id: string) => void }) {
  const db = useDb();
  const bancos = (db.bancos ?? []).filter((b) => b.activo || b.id === prestamo?.bancoId).sort((a, b) => a.orden - b.orden);
  const hoy = diaLocal(new Date());
  const [d, setD] = React.useState(() => ({
    bancoId: prestamo?.bancoId ?? bancos[0]?.id ?? "",
    razonSocialId: prestamo?.razonSocialId,
    descripcion: prestamo?.descripcion ?? "",
    capital: prestamo?.capital ?? 0,
    tna: prestamo?.tasaNominalAnual ?? 0,
    sistema: (prestamo?.sistema ?? "FRANCES") as SistemaAmortizacion,
    cantidad: prestamo?.cantidadCuotas ?? 12,
    otorgado: prestamo ? diaLocal(prestamo.fechaOtorgamiento) : hoy,
    primera: prestamo ? diaLocal(prestamo.fechaPrimeraCuota) : diaLocal(vencimientoCuota(new Date().toISOString(), 2)),
    acreditar: prestamo ? !!prestamo.acreditacionId && !!(db.movimientosBanco ?? []).find((m) => m.id === prestamo.acreditacionId && !m.anulado) : true,
    observaciones: prestamo?.observaciones ?? "",
  }));
  // Cuadro editado a mano (importes con IVA y gastos, o sistema manual). null = el calculado.
  const [cuadro, setCuadro] = React.useState<CuotaPrestamo[] | null>(() => (prestamo ? prestamo.cuotas : null));
  const [cargando, setCargando] = React.useState(false);
  const calculado = React.useMemo(
    () => (d.sistema === "MANUAL" || !(d.capital > 0) || !(d.cantidad >= 1) || !d.primera ? [] : generarCuotas(d.capital, d.tna, Math.min(360, d.cantidad), deInput(d.primera), d.sistema)),
    [d.sistema, d.capital, d.tna, d.cantidad, d.primera],
  );
  const cuotas = cuadro ?? calculado;
  const recalcular = () => setCuadro(null);
  const cambiar = (patch: Partial<typeof d>) => {
    setD({ ...d, ...patch });
    // Cambiar los datos que arman el cuadro lo vuelve a calcular (salvo en el sistema manual).
    if (["capital", "tna", "sistema", "cantidad", "primera"].some((k) => k in patch) && (patch.sistema ?? d.sistema) !== "MANUAL") setCuadro(null);
  };
  const editarCuota = (i: number, patch: Partial<CuotaPrestamo>) => {
    const base = cuotas.map((c) => ({ ...c }));
    const c = { ...base[i], ...patch };
    if ("capital" in patch || "interes" in patch) c.importe = r2(c.capital + c.interes);
    base[i] = c;
    setCuadro(base);
  };
  const agregarCuota = () => {
    const ult = cuotas[cuotas.length - 1];
    setCuadro([...cuotas, { numero: cuotas.length + 1, vencimiento: ult ? vencimientoCuota(ult.vencimiento, 2) : deInput(d.primera), capital: 0, interes: 0, importe: 0 }]);
  };
  const quitarCuota = (i: number) => setCuadro(cuotas.filter((_, k) => k !== i).map((c, k) => ({ ...c, numero: k + 1 })));
  const error = d.capital > 0 && cuotas.length ? validarCuotas(cuotas, r2(d.capital)) : null;
  const totalCuotas = r2(cuotas.reduce((a, c) => a + c.importe, 0));
  const hoyIso = new Date().toISOString();

  const guardar = async () => {
    setCargando(true);
    const r = await medir("guardarPrestamo", {}, () =>
      useStore.getState().guardarPrestamo(
        {
          bancoId: d.bancoId,
          razonSocialId: d.razonSocialId,
          descripcion: d.descripcion,
          capital: d.capital,
          tasaNominalAnual: d.tna,
          sistema: d.sistema,
          cantidadCuotas: d.sistema === "MANUAL" ? Math.max(1, cuotas.length) : d.cantidad,
          fechaOtorgamiento: deInput(d.otorgado),
          fechaPrimeraCuota: cuotas[0]?.vencimiento ?? deInput(d.primera),
          cuotas: cuadro ?? undefined,
          acreditar: d.acreditar,
          observaciones: d.observaciones || undefined,
        },
        prestamo?.id,
      ),
    );
    setCargando(false);
    if (!r.ok) return toast.error(r.error);
    toast.success(prestamo ? "Préstamo actualizado" : "Préstamo registrado: las cuotas ya están en el calendario de vencimientos");
    if (!prestamo && typeof r.data === "string") onCreado?.(r.data);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        size="xl"
        title={prestamo ? "Editar préstamo" : "Nuevo préstamo"}
        description="El banco al que imputa es el que acredita el préstamo y el que debita cada cuota."
        footer={
          <>
            <Impacto accion="guardarPrestamo" />
            <Button variant="secondary" onClick={onClose}>Cancelar</Button>
            <Button loading={cargando} disabled={!d.bancoId || !d.descripcion.trim() || !(d.capital > 0) || !cuotas.length || !!error} onClick={guardar}>Guardar</Button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-4">
          <FormField label="Descripción" required className="sm:col-span-2" htmlFor="pr-d"><Input id="pr-d" value={d.descripcion} placeholder="Ej. Préstamo aguinaldo BAPRO" onChange={(e) => setD({ ...d, descripcion: e.target.value })} /></FormField>
          <FormField label="Banco al que imputa" required><Select aria-label="Banco al que imputa" value={d.bancoId} onValueChange={(v) => setD({ ...d, bancoId: v })} options={bancos.map((b) => ({ value: b.id, label: b.nombre }))} /></FormField>
          <FormField label="Fecha de otorgamiento" htmlFor="pr-o"><Input id="pr-o" type="date" value={d.otorgado} onChange={(e) => setD({ ...d, otorgado: e.target.value })} /></FormField>
          <FormField label="Capital" required htmlFor="pr-k"><NumberInput id="pr-k" value={d.capital} min={0} onValueChange={(v) => cambiar({ capital: v })} /></FormField>
          <FormField label="Tasa nominal anual (%)" htmlFor="pr-t"><NumberInput id="pr-t" value={d.tna} min={0} onValueChange={(v) => cambiar({ tna: v })} /></FormField>
          <FormField label="Sistema"><Select aria-label="Sistema" value={d.sistema} onValueChange={(v) => cambiar({ sistema: v as SistemaAmortizacion })} options={(Object.keys(SISTEMA_LABEL) as SistemaAmortizacion[]).map((k) => ({ value: k, label: SISTEMA_LABEL[k] }))} /></FormField>
          {d.sistema !== "MANUAL" ? (
            <FormField label="Cantidad de cuotas" htmlFor="pr-n"><NumberInput id="pr-n" value={d.cantidad} min={1} onValueChange={(v) => cambiar({ cantidad: Math.round(v) })} /></FormField>
          ) : (
            <div />
          )}
          <FormField label="Vence la primera cuota" htmlFor="pr-p" hint="Las siguientes, el mismo día de cada mes"><Input id="pr-p" type="date" value={d.primera} onChange={(e) => cambiar({ primera: e.target.value })} /></FormField>
          <SelectorRazonSocial className="sm:col-span-2" value={d.razonSocialId} onChange={(v) => setD({ ...d, razonSocialId: v })} label="Empresa que lo tomó" />
          <label className="flex items-center gap-2 self-end pb-2 text-[13px]"><Switch checked={d.acreditar} onCheckedChange={(v) => setD({ ...d, acreditar: v })} /> Registrar la acreditación en el banco</label>
          <FormField label="Observaciones" className="sm:col-span-4" htmlFor="pr-ob"><Input id="pr-ob" value={d.observaciones} onChange={(e) => setD({ ...d, observaciones: e.target.value })} /></FormField>
        </div>

        <div className="mt-4 mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="text-[13px] font-medium">Cuadro de cuotas <span className="font-normal text-muted">· {cuotas.length} cuotas · total {formatMoney(totalCuotas)}</span></div>
          <div className="flex gap-2">
            {d.sistema === "MANUAL" && <Button size="sm" variant="secondary" onClick={agregarCuota}><Plus /> Agregar cuota</Button>}
            {cuadro && d.sistema !== "MANUAL" && <Button size="sm" variant="ghost" onClick={recalcular}>Volver a calcular</Button>}
          </div>
        </div>
        <p className="mb-2 text-[12px] text-muted">Podés corregir el importe de cada cuota para que coincida con lo que debita el banco (IVA sobre intereses, seguros, gastos).</p>
        {error && <p className="mb-2 text-[12px] text-danger">{error}</p>}
        <div className="max-h-[38vh] overflow-auto rounded-control border border-border">
          <table className="w-full text-table">
            <thead className="sticky top-0 bg-surface">
              <tr className="text-[12px] text-muted">
                <th className="h-8 px-2 text-left font-medium">Nº</th>
                <th className="h-8 px-2 text-left font-medium">Vence</th>
                <th className="h-8 px-2 text-right font-medium">Capital</th>
                <th className="h-8 px-2 text-right font-medium">Interés</th>
                <th className="h-8 px-2 text-right font-medium">Importe que debita</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {cuotas.map((c, i) => {
                const fija = !!prestamo && prestamo.cuotas.some((x) => x.numero === c.numero && !x.cancelada && x.vencimiento <= hoyIso);
                return (
                  <tr key={c.numero} className="border-t border-border">
                    <td className="px-2 py-1 tnum">{c.numero}</td>
                    <td className="px-2 py-1"><Input aria-label={`Vencimiento cuota ${c.numero}`} className="h-7 w-[150px]" type="date" disabled={fija} value={diaLocal(c.vencimiento)} onChange={(e) => e.target.value && editarCuota(i, { vencimiento: deInput(e.target.value) })} /></td>
                    <td className="px-2 py-1"><NumberInput aria-label={`Capital cuota ${c.numero}`} className="h-7 text-right" disabled={fija} value={c.capital} onValueChange={(v) => editarCuota(i, { capital: v })} /></td>
                    <td className="px-2 py-1"><NumberInput aria-label={`Interés cuota ${c.numero}`} className="h-7 text-right" disabled={fija} value={c.interes} onValueChange={(v) => editarCuota(i, { interes: v })} /></td>
                    <td className="px-2 py-1"><NumberInput aria-label={`Importe cuota ${c.numero}`} className="h-7 text-right font-medium" disabled={fija} value={c.importe} onValueChange={(v) => editarCuota(i, { importe: v })} /></td>
                    <td className="px-1">{d.sistema === "MANUAL" && !fija && <Button size="sm" variant="ghost" aria-label={`Quitar cuota ${c.numero}`} onClick={() => quitarCuota(i)}>×</Button>}</td>
                  </tr>
                );
              })}
              {!cuotas.length && (
                <tr><td colSpan={6} className="px-3 py-4 text-center text-[13px] text-muted">{d.sistema === "MANUAL" ? "Agregá las cuotas con «Agregar cuota»." : "Completá el capital y la cantidad de cuotas."}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PrecancelarDialog({ prestamo: p, onClose }: { prestamo: Prestamo; onClose: () => void }) {
  const [fecha, setFecha] = React.useState(diaLocal(new Date()));
  const restantes = p.cuotas.filter((c) => !c.cancelada && c.vencimiento > deInput(fecha));
  const [importe, setImporte] = React.useState(() => r2(restantes.reduce((a, c) => a + c.capital, 0)));
  const [cargando, setCargando] = React.useState(false);
  const guardar = async () => {
    setCargando(true);
    const r = await medir("precancelarPrestamo", {}, () => useStore.getState().precancelarPrestamo(p.id, { fecha: deInput(fecha), importe }));
    setCargando(false);
    if (!r.ok) return toast.error(r.error);
    toast.success("Préstamo precancelado");
    onClose();
  };
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent size="sm" title="Precancelar préstamo" description={`Quedan ${restantes.length} cuotas por vencer. El pago sale del banco del préstamo.`} footer={<><Impacto accion="precancelarPrestamo" /><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button loading={cargando} disabled={!(importe > 0) || !restantes.length} onClick={guardar}>Precancelar</Button></>}>
        <div className="grid gap-3">
          <FormField label="Fecha" htmlFor="pc-f"><Input id="pc-f" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} /></FormField>
          <FormField label="Importe que debita el banco" htmlFor="pc-i" hint="Por defecto, el capital que falta devolver"><NumberInput id="pc-i" value={importe} min={0} onValueChange={setImporte} /></FormField>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AnularPrestamoDialog({ prestamo: p, onClose }: { prestamo: Prestamo; onClose: () => void }) {
  const [motivo, setMotivo] = React.useState("");
  const [cargando, setCargando] = React.useState(false);
  const guardar = async () => {
    setCargando(true);
    const r = await medir("anularPrestamo", {}, () => useStore.getState().anularPrestamo(p.id, motivo));
    setCargando(false);
    if (!r.ok) return toast.error(r.error);
    toast.success("Préstamo anulado");
    onClose();
  };
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent size="sm" title="Anular préstamo" description="Para un préstamo cargado por error: dejan de contar la acreditación y todas las cuotas." footer={<><Impacto accion="anularPrestamo" /><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="danger" loading={cargando} onClick={guardar}>Anular</Button></>}>
        <FormField label="Motivo (opcional)" htmlFor="ap-m"><Input id="ap-m" value={motivo} onChange={(e) => setMotivo(e.target.value)} /></FormField>
      </DialogContent>
    </Dialog>
  );
}
